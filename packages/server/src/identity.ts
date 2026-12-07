import { createHash, randomBytes } from 'node:crypto';
import type {
  DirectoryQuery,
  HostSession,
  Identity,
  RuntimeCallInput,
  RuntimeCallResult,
  Session,
  SessionPolicy,
  User,
} from './types.ts';
import { shellError, type ShellError } from './types.ts';
import type { ShellStore } from './store.ts';
import { AccessService } from './access.ts';
import { MemoryDistributedLock, type DistributedLock } from './db/redis.ts';

export interface ConsumeTicketResult extends Identity {
  delegationGrant: string;
  hostSession?: HostSession;
  sessionPolicy?: SessionPolicy;
}

export interface ContextRecheckResult {
  active: boolean;
  hostSession?: HostSession;
  applicationRoleCodes?: string[];
  displayName?: string;
  tenantName?: string;
}

export interface DelegatedTokenResult {
  accessToken: string;
  expiresIn: number;
  singleUse: boolean;
}

export interface OidcTokenSet {
  accessToken: string;
  expiresIn: number;
  refreshToken: string | null;
  idToken: string | null;
}

export interface MetaosClient {
  consumeTicket(input: {
    ticket: string;
    nonce: string;
    parentOrigin: string;
    childOrigin: string;
    tenantId?: string;
  }): Promise<ConsumeTicketResult>;

  context(input: { username: string; metaosSid: string; tenantId: string }): Promise<ContextRecheckResult>;

  exchangeUserCall(input: {
    delegationGrant: string;
    targetApplication: string;
    method: string;
    path: string;
    tenantId: string;
  }): Promise<DelegatedTokenResult>;

  callRuntime<T = unknown>(input: RuntimeCallInput & { accessToken: string }): Promise<RuntimeCallResult<T>>;

  directory?(input: {
    embedded: boolean;
    tenantId: string;
    username?: string;
    metaosSid?: string;
    userAccessToken?: string;
    query: DirectoryQuery;
  }): Promise<unknown>;

  refreshUserToken(refreshToken: string): Promise<{ accessToken: string; expiresIn: number; refreshToken: string }>;

  verifyLogoutToken(logoutToken: string): Promise<{ sid: string; jti: string; exp?: number }>;

  buildAuthorizationUrl?(input: {
    state: string;
    nonce: string;
    codeChallenge: string;
    redirectUri: string;
    scope?: string;
  }): Promise<string>;

  exchangeAuthorizationCode?(input: {
    code: string;
    redirectUri: string;
    codeVerifier: string;
    expectedNonce: string;
  }): Promise<{ tokens: OidcTokenSet; subjectId: string; sid: string | null }>;

  fetchIntegrationMe?(accessToken: string, expectedSubjectId?: string): Promise<Identity>;

  buildLogoutUrl?(input: { idTokenHint?: string; postLogoutRedirectUri: string; state: string }): Promise<string>;
}

export interface IdentityServiceOptions {
  parentOrigin?: string;
  childOrigin?: string;
  /** 可选额外允许的宿主 Origin 白名单（用于跨协议或多域名受控部署，禁止 '*'）。 */
  allowedParentOrigins?: string[];
  /** 可选额外允许的应用子窗口 Origin 白名单（禁止 '*'）。 */
  allowedChildOrigins?: string[];
  /** 是否在壳层默认对标准端口（80/443）域名同时兼容 http 与 https 双协议（默认 true）。 */
  allowDualProtocol?: boolean;
  recheckTtlMs?: number;
  tokenRefreshSkewMs?: number;
  oidcRedirectUri?: string;
  oidcScope?: string;
  oidcPostLogoutRedirectUri?: string;
  /** 可选分布式锁（集群部署传入 new RedisDistributedLock(redis) 串行刷新轮换 Refresh Token）。 */
  distributedLock?: DistributedLock;
}

/**
 * 窗口票据、独立 OIDC、宿主复核、Back-Channel Logout、目录代理和跨应用用户委托。
 * 一切 MetaOS Token 与 delegation_grant 仅保留在服务端持久化会话，不暴露给浏览器。
 */
export class IdentityService {
  private readonly store: ShellStore;
  private readonly access: AccessService;
  private readonly metaos: MetaosClient;
  private readonly options: Required<
    Pick<
      IdentityServiceOptions,
      'parentOrigin' | 'childOrigin' | 'allowDualProtocol' | 'recheckTtlMs' | 'tokenRefreshSkewMs'
    >
  > &
    Omit<
      IdentityServiceOptions,
      'parentOrigin' | 'childOrigin' | 'allowDualProtocol' | 'recheckTtlMs' | 'tokenRefreshSkewMs'
    >;
  private readonly allowedParentOriginList: string[];
  private readonly allowedChildOriginList: string[];
  private readonly distributedLock: DistributedLock;
  private readonly tenantNameCache = new Map<string, string>();
  private readonly tenantNameAttemptedAt = new Map<string, number>();

  constructor(store: ShellStore, access: AccessService, metaos: MetaosClient, options: IdentityServiceOptions = {}) {
    this.store = store;
    this.access = access;
    this.metaos = metaos;
    this.distributedLock = options.distributedLock ?? new MemoryDistributedLock();
    const allowDualProtocol = options.allowDualProtocol ?? true;
    const parentOrigin = normalizeOrigin(options.parentOrigin || 'http://metaos.meta-gravity.com');
    const childOrigin = normalizeOrigin(options.childOrigin || 'http://127.0.0.1:5174');
    this.options = {
      ...options,
      parentOrigin,
      childOrigin,
      allowDualProtocol,
      recheckTtlMs: Math.min(options.recheckTtlMs ?? 30_000, 30_000),
      tokenRefreshSkewMs: options.tokenRefreshSkewMs ?? 30_000,
    };
    this.allowedParentOriginList = expandOriginAllowlist(
      parentOrigin,
      options.allowedParentOrigins,
      allowDualProtocol,
    );
    this.allowedChildOriginList = expandOriginAllowlist(
      childOrigin,
      options.allowedChildOrigins,
      allowDualProtocol,
    );
  }

  get parentOrigin(): string {
    return this.options.parentOrigin;
  }

  get childOrigin(): string {
    return this.options.childOrigin;
  }

  get allowedParentOrigins(): string[] {
    return [...this.allowedParentOriginList];
  }

  get allowedChildOrigins(): string[] {
    return [...this.allowedChildOriginList];
  }

  isAllowedParentOrigin(origin?: string | null): boolean {
    const normalized = tryNormalizeOrigin(origin);
    return Boolean(normalized && this.allowedParentOriginList.includes(normalized));
  }

  isAllowedChildOrigin(origin?: string | null): boolean {
    const normalized = tryNormalizeOrigin(origin);
    return Boolean(normalized && this.allowedChildOriginList.includes(normalized));
  }

  resolveParentOrigin(requested?: string | null): string {
    const normalized = tryNormalizeOrigin(requested);
    if (normalized && this.allowedParentOriginList.includes(normalized)) {
      return normalized;
    }
    return this.options.parentOrigin;
  }

  resolveChildOrigin(requested?: string | null): string {
    const normalized = tryNormalizeOrigin(requested);
    if (normalized && this.allowedChildOriginList.includes(normalized)) {
      return normalized;
    }
    return this.options.childOrigin;
  }

  async exchangeLaunchTicket(
    ticket: string,
    nonce: string,
    context?: { parentOrigin?: string | null; childOrigin?: string | null },
  ): Promise<{ session: Session; user: User; firstAdmin: boolean }> {
    if (!ticket || !nonce) {
      throw shellError(400, 'invalid_ticket', '缺少启动票据或 nonce', { stage: 'consume_ticket' });
    }
    const requestedParent = this.resolveParentOrigin(context?.parentOrigin);
    const primaryChild = this.resolveChildOrigin(context?.childOrigin);

    // 优先使用服务端配置的 parentOrigin（与 MetaOS 平台端 METAOS_ISSUER 保持一致，避免单次票据在首次校验时因协议不匹配被提前作废）
    const candidatePairs: Array<{ parentOrigin: string; childOrigin: string }> = [
      { parentOrigin: this.options.parentOrigin, childOrigin: primaryChild },
    ];
    if (this.options.allowDualProtocol) {
      const addPair = (parentOrigin: string, childOrigin: string) => {
        if (!candidatePairs.some((p) => p.parentOrigin === parentOrigin && p.childOrigin === childOrigin)) {
          candidatePairs.push({ parentOrigin, childOrigin });
        }
      };
      addPair(requestedParent, primaryChild);
      for (const altParent of this.allowedParentOriginList) {
        addPair(altParent, primaryChild);
      }
      addPair(this.options.parentOrigin, this.options.childOrigin);
    }

    let consumed: ConsumeTicketResult | null = null;
    let lastError: unknown;
    for (let i = 0; i < candidatePairs.length; i += 1) {
      const pair = candidatePairs[i]!;
      try {
        consumed = await this.metaos.consumeTicket({
          ticket,
          nonce,
          parentOrigin: pair.parentOrigin,
          childOrigin: pair.childOrigin,
        });
        break;
      } catch (err) {
        lastError = err;
        const shellErr = err as Partial<ShellError>;
        const status = typeof shellErr?.status === 'number' ? shellErr.status : 0;
        const isOriginMismatchRetryable =
          status === 400 || status === 401 || status === 403;
        if (!isOriginMismatchRetryable || shellErr?.code === 'expired_ticket' || i + 1 >= candidatePairs.length) {
          throw err;
        }
      }
    }
    if (!consumed) {
      throw lastError ?? shellError(401, 'invalid_ticket', '启动票据校验失败', { stage: 'consume_ticket' });
    }
    this.rememberTenantName(consumed.tenantId, consumed.tenantName);

    const before = (await this.access.usersIn(consumed.tenantId)).length;
    const user = await this.access.admit({ ...consumed, embedded: true });
    const session = await this.createSession(user, {
      embedded: true,
      metaosSid: consumed.metaosSid,
      delegationGrant: consumed.delegationGrant,
      userAccessToken: null,
      userAccessTokenExpiresAt: null,
      refreshToken: null,
      idToken: null,
      hostSession: consumed.hostSession ?? null,
      sessionPolicy: consumed.sessionPolicy ?? null,
      lastRecheckedAt: Date.now(),
    });
    return { session, user, firstAdmin: before === 0 };
  }

  async loginWithOidc(
    identity: Identity,
    tokens: { accessToken: string; refreshToken?: string | null; expiresIn?: number; idToken?: string | null },
  ): Promise<{ session: Session; user: User }> {
    const user = await this.access.admit({ ...identity, embedded: false, metaosSid: identity.metaosSid ?? null });
    this.rememberTenantName(identity.tenantId, identity.tenantName);
    const expiresAt = typeof tokens.expiresIn === 'number' ? Date.now() + tokens.expiresIn * 1000 : null;
    const session = await this.createSession(user, {
      embedded: false,
      metaosSid: identity.metaosSid ?? null,
      delegationGrant: null,
      userAccessToken: tokens.accessToken,
      userAccessTokenExpiresAt: expiresAt,
      refreshToken: tokens.refreshToken ?? null,
      idToken: tokens.idToken ?? null,
      hostSession: null,
      sessionPolicy: null,
      lastRecheckedAt: null,
    });
    return { session, user };
  }

  async beginOidcLogin(redirectUri?: string): Promise<{ authorizationUrl: string; state: string }> {
    if (!this.metaos.buildAuthorizationUrl) {
      throw shellError(501, 'oidc_not_configured', '当前客户端未配置独立 OIDC 登录');
    }
    const targetRedirect = redirectUri || this.options.oidcRedirectUri;
    if (!targetRedirect) {
      throw shellError(500, 'oidc_redirect_missing', '缺少已注册的 OIDC redirect_uri');
    }
    const state = randomBytes(24).toString('base64url');
    const nonce = randomBytes(24).toString('base64url');
    const codeVerifier = randomBytes(32).toString('base64url');
    const codeChallenge = createHash('sha256').update(codeVerifier).digest('base64url');

    await this.store.repo.saveOidcTransaction({
      state,
      nonce,
      codeVerifier,
      redirectUri: targetRedirect,
      expiresAt: Date.now() + 5 * 60 * 1000,
    });

    const authorizationUrl = await this.metaos.buildAuthorizationUrl({
      state,
      nonce,
      codeChallenge,
      redirectUri: targetRedirect,
      scope: this.options.oidcScope,
    });
    return { authorizationUrl, state };
  }

  async completeOidcCallback(input: {
    code?: string;
    state?: string;
    error?: string;
  }): Promise<{ session: Session; user: User }> {
    if (input.error) {
      throw shellError(401, 'oidc_authorization_denied', `MetaOS 授权被拒绝: ${input.error}`, {
        stage: 'oidc_callback',
      });
    }
    if (!input.code || !input.state) {
      throw shellError(400, 'oidc_callback_invalid', '回调缺少 code 或 state', { stage: 'oidc_callback' });
    }
    if (!this.metaos.exchangeAuthorizationCode || !this.metaos.fetchIntegrationMe) {
      throw shellError(501, 'oidc_not_configured', '当前客户端未配置独立 OIDC 登录');
    }

    const tx = await this.store.repo.consumeOidcTransaction(input.state);
    if (!tx) {
      throw shellError(400, 'oidc_state_invalid', '登录事务不存在、已使用或已过期', { stage: 'oidc_callback' });
    }

    const exchanged = await this.metaos.exchangeAuthorizationCode({
      code: input.code,
      redirectUri: tx.redirectUri,
      codeVerifier: tx.codeVerifier,
      expectedNonce: tx.nonce,
    });

    const identity = await this.metaos.fetchIntegrationMe(exchanged.tokens.accessToken, exchanged.subjectId);
    return this.loginWithOidc(
      { ...identity, metaosSid: exchanged.sid, embedded: false },
      {
        accessToken: exchanged.tokens.accessToken,
        refreshToken: exchanged.tokens.refreshToken,
        expiresIn: exchanged.tokens.expiresIn,
        idToken: exchanged.tokens.idToken,
      },
    );
  }

  async beginOidcLogout(sessionId: string): Promise<{ logoutUrl: string }> {
    if (!this.metaos.buildLogoutUrl || !this.options.oidcPostLogoutRedirectUri) {
      throw shellError(501, 'oidc_logout_not_configured', '未配置 OIDC 联动退出');
    }
    const existing = await this.store.repo.findSessionById(sessionId);
    const idTokenHint = existing?.idToken ?? undefined;
    await this.logout(sessionId);

    const state = randomBytes(24).toString('base64url');
    await this.store.repo.saveLogoutState(state, Date.now() + 5 * 60 * 1000);
    const logoutUrl = await this.metaos.buildLogoutUrl({
      idTokenHint,
      postLogoutRedirectUri: this.options.oidcPostLogoutRedirectUri,
      state,
    });
    return { logoutUrl };
  }

  async consumeOidcLogoutState(state: string): Promise<boolean> {
    return this.store.repo.consumeLogoutState(state);
  }

  async getSession(sessionId: string): Promise<{ session: Session; user: User }> {
    if (!sessionId) throw shellError(401, 'session_expired', '会话已失效');
    const session = await this.store.repo.findSessionById(sessionId);
    if (!session || session.revokedAt) throw shellError(401, 'session_expired', '会话已失效');
    if (session.embedded && session.hostSession) {
      const now = Date.now();
      if (!session.hostSession.active || session.hostSession.absoluteDeadline <= now) {
        session.revokedAt = now;
        await this.store.repo.saveSession(session);
        throw shellError(401, 'host_session_expired', '宿主会话已到期');
      }
    }
    const user = await this.store.repo.findUserById(session.userId);
    if (!user || user.status !== 'ACTIVE') throw shellError(403, 'account_disabled', '账户已停用');
    return { session, user };
  }

  async recheck(sessionId: string, options?: { force?: boolean }): Promise<boolean> {
    const { session, user } = await this.getSession(sessionId);
    if (!session.embedded || !session.metaosSid) return true;

    const now = Date.now();
    if (
      !options?.force &&
      session.lastRecheckedAt !== null &&
      now - session.lastRecheckedAt < this.options.recheckTtlMs
    ) {
      return true;
    }

    try {
      const result = await this.metaos.context({
        username: user.username,
        metaosSid: session.metaosSid,
        tenantId: session.tenantId,
      });
      if (!result.active) {
        session.revokedAt = Date.now();
        session.delegationGrant = null;
        await this.store.repo.saveSession(session);
        return false;
      }
      const entryRole = this.store.manifest.entryRole;
      if (
        entryRole &&
        entryRole !== '*' &&
        result.applicationRoleCodes &&
        !result.applicationRoleCodes.includes(entryRole)
      ) {
        session.revokedAt = Date.now();
        session.delegationGrant = null;
        await this.store.repo.saveSession(session);
        return false;
      }
      if (result.hostSession) session.hostSession = result.hostSession;
      this.rememberTenantName(session.tenantId, result.tenantName);
      if (result.displayName && result.displayName !== user.displayName) {
        user.displayName = result.displayName;
        user.updatedAt = Date.now();
        await this.store.repo.saveUser(user);
      }
      session.lastRecheckedAt = Date.now();
      await this.store.repo.saveSession(session);
      return true;
    } catch (error) {
      const known = error as ShellError;
      if (known.code === 'host_session_inactive' || known.code === 'admission_denied') {
        session.revokedAt = Date.now();
        session.delegationGrant = null;
        await this.store.repo.saveSession(session);
        return false;
      }
      if (known.status === 503 || known.code === 'service_unavailable' || known.code === 'jwks_unavailable') {
        throw shellError(503, 'service_unavailable', known.message || 'MetaOS 会话校验暂不可用', {
          stage: 'recheck',
          upstreamStatus: known.upstreamStatus,
          traceId: known.traceId,
        });
      }
      throw shellError(503, 'service_unavailable', `MetaOS 会话复核暂时失败: ${known.message}`, {
        stage: 'recheck',
        upstreamStatus: known.upstreamStatus,
        traceId: known.traceId,
      });
    }
  }

  rememberTenantName(tenantId: string, tenantName?: string | null): void {
    const trimmed = typeof tenantName === 'string' ? tenantName.trim() : '';
    if (tenantId && trimmed) {
      this.tenantNameCache.set(tenantId, trimmed);
    }
  }

  getTenantName(tenantId: string): string | undefined {
    return this.tenantNameCache.get(tenantId);
  }

  async resolveTenantName(session: Session, user: User): Promise<string | undefined> {
    const cached = this.tenantNameCache.get(user.tenantId);
    if (cached) return cached;
    if (!session.embedded || !session.metaosSid) return undefined;
    const now = Date.now();
    const lastAttempt = this.tenantNameAttemptedAt.get(user.tenantId) ?? 0;
    if (now - lastAttempt < 5 * 60_000) return undefined;
    this.tenantNameAttemptedAt.set(user.tenantId, now);
    try {
      const result = await this.metaos.context({
        username: user.username,
        metaosSid: session.metaosSid,
        tenantId: session.tenantId,
      });
      this.rememberTenantName(user.tenantId, result.tenantName);
      return this.tenantNameCache.get(user.tenantId);
    } catch {
      return undefined;
    }
  }

  async acquireUserCallToken(
    sessionId: string,
    targetApplication: string,
    method: string,
    path: string,
  ): Promise<{ accessToken: string; singleUse: boolean }> {
    const { session } = await this.getSession(sessionId);
    const normalizedMethod = method.toUpperCase();
    validateBusinessPath(path);

    if (session.embedded) {
      if (!session.delegationGrant) {
        throw shellError(409, 'grant_missing', '当前窗口会话缺少委托凭据，请重新打开应用', {
          stage: 'delegation_exchange',
        });
      }
      const exchanged = await this.metaos.exchangeUserCall({
        delegationGrant: session.delegationGrant,
        targetApplication,
        method: normalizedMethod,
        path,
        tenantId: session.tenantId,
      });
      return { accessToken: exchanged.accessToken, singleUse: exchanged.singleUse };
    }

    const token = await this.ensureFreshOidcAccessToken(session);
    return { accessToken: token, singleUse: false };
  }

  async callRuntimeAsUser<T = unknown>(sessionId: string, input: RuntimeCallInput): Promise<RuntimeCallResult<T>> {
    const { accessToken } = await this.acquireUserCallToken(
      sessionId,
      input.targetApplication,
      input.method,
      input.path,
    );
    return this.metaos.callRuntime<T>({
      ...input,
      method: input.method.toUpperCase(),
      accessToken,
    });
  }

  async queryDirectory(sessionId: string, query: DirectoryQuery): Promise<unknown> {
    if (!this.metaos.directory) {
      throw shellError(501, 'directory_not_configured', '当前客户端未实现目录接口');
    }
    const { session, user } = await this.getSession(sessionId);
    const normalized = validateDirectoryQuery(query);

    if (session.embedded) {
      if (!session.metaosSid) {
        throw shellError(401, 'host_session_missing', '窗口会话缺少宿主 SID');
      }
      return this.metaos.directory({
        embedded: true,
        tenantId: session.tenantId,
        username: user.username,
        metaosSid: session.metaosSid,
        query: normalized,
      });
    }

    const userAccessToken = await this.ensureFreshOidcAccessToken(session);
    return this.metaos.directory({
      embedded: false,
      tenantId: session.tenantId,
      userAccessToken,
      query: normalized,
    });
  }

  async logout(sessionId: string): Promise<void> {
    if (!sessionId) return;
    const session = await this.store.repo.findSessionById(sessionId);
    if (session && !session.revokedAt) {
      session.revokedAt = Date.now();
      session.delegationGrant = null;
      session.userAccessToken = null;
      session.refreshToken = null;
      await this.store.repo.saveSession(session);
    }
  }

  async backChannelLogout(logoutToken: string): Promise<void> {
    if (!logoutToken) {
      throw shellError(400, 'invalid_logout_token', '缺少 logout_token', { stage: 'backchannel_logout' });
    }
    const verified = await this.metaos.verifyLogoutToken(logoutToken);
    if (await this.store.repo.hasLogoutJti(verified.jti)) return;
    const ttlMs = verified.exp ? Math.max(verified.exp * 1000, Date.now() + 10 * 60 * 1000) : Date.now() + 24 * 3600_000;
    await this.store.repo.recordLogoutJti(verified.jti, ttlMs);
    await this.store.repo.revokeSessionsByMetaosSid(verified.sid, Date.now());
  }

  private async ensureFreshOidcAccessToken(session: Session): Promise<string> {
    if (!session.userAccessToken) {
      throw shellError(409, 'oidc_token_missing', '缺少用户调用凭据');
    }
    const needsRefresh =
      session.userAccessTokenExpiresAt !== null &&
      session.userAccessTokenExpiresAt - Date.now() <= this.options.tokenRefreshSkewMs;

    if (!needsRefresh) return session.userAccessToken;

    return this.distributedLock.withLock(`refresh:${session.id}`, 15_000, async () => {
      // 加锁后重读最新会话，若其他并发请求/副本已完成轮换刷新则直接复用新 Token
      const latest = (await this.store.repo.findSessionById(session.id)) ?? session;
      if (latest.revokedAt) {
        throw shellError(401, 'session_expired', '会话已失效');
      }
      if (
        latest.userAccessToken &&
        latest.userAccessTokenExpiresAt !== null &&
        latest.userAccessTokenExpiresAt - Date.now() > this.options.tokenRefreshSkewMs
      ) {
        return latest.userAccessToken;
      }
      if (!latest.refreshToken) {
        latest.revokedAt = Date.now();
        await this.store.repo.saveSession(latest);
        throw shellError(401, 'session_expired', '用户令牌已过期且无 Refresh Token，请重新登录');
      }

      try {
        const refreshed = await this.metaos.refreshUserToken(latest.refreshToken);
        latest.userAccessToken = refreshed.accessToken;
        latest.userAccessTokenExpiresAt = Date.now() + refreshed.expiresIn * 1000;
        latest.refreshToken = refreshed.refreshToken;
        await this.store.repo.saveSession(latest);
        return refreshed.accessToken;
      } catch (error) {
        const known = error as ShellError;
        if (known.status === 503 || known.code === 'service_unavailable') {
          throw shellError(503, 'service_unavailable', '令牌刷新服务暂不可用', {
            stage: 'refresh_token',
            upstreamStatus: known.upstreamStatus,
            traceId: known.traceId,
          });
        }
        latest.revokedAt = Date.now();
        latest.userAccessToken = null;
        latest.refreshToken = null;
        await this.store.repo.saveSession(latest);
        throw shellError(401, 'refresh_token_invalid', '用户登录态已过期，请重新完成 OIDC 登录', {
          stage: 'refresh_token',
          upstreamStatus: known.upstreamStatus,
          traceId: known.traceId,
        });
      }
    });
  }

  private async createSession(
    user: User,
    fields: Omit<Session, 'id' | 'userId' | 'tenantId' | 'createdAt' | 'revokedAt'>,
  ): Promise<Session> {
    const session: Session = {
      id: this.store.nextSessionId(),
      userId: user.id,
      tenantId: user.tenantId,
      createdAt: Date.now(),
      revokedAt: null,
      ...fields,
    };
    await this.store.repo.saveSession(session);
    return session;
  }
}

function normalizeOrigin(origin: string): string {
  return new URL(origin).origin;
}

function tryNormalizeOrigin(origin?: string | null): string | null {
  if (!origin || typeof origin !== 'string') return null;
  const trimmed = origin.trim();
  if (!trimmed || trimmed === '*') return null;
  try {
    return new URL(trimmed).origin;
  } catch {
    return null;
  }
}

function expandOriginAllowlist(primary: string, extra?: string[], allowDualProtocol = true): string[] {
  const out: string[] = [];
  const add = (raw: string) => {
    const parsed = new URL(raw);
    if (!out.includes(parsed.origin)) out.push(parsed.origin);
    if (allowDualProtocol && !parsed.port && (parsed.protocol === 'http:' || parsed.protocol === 'https:')) {
      const alt = `${parsed.protocol === 'https:' ? 'http:' : 'https:'}//${parsed.hostname}`;
      if (!out.includes(alt)) out.push(alt);
    }
  };
  add(primary);
  for (const item of extra ?? []) {
    const normalized = tryNormalizeOrigin(item);
    if (normalized) add(normalized);
  }
  return out;
}

function validateBusinessPath(path: string): void {
  if (!path || !path.startsWith('/') || path.includes('?') || path.includes('://')) {
    throw shellError(400, 'invalid_target_path', '目标 path 必须是以 / 开头的纯业务路径，不得含域名或查询参数');
  }
}

function validateDirectoryQuery(query: DirectoryQuery): DirectoryQuery {
  if (!['users', 'organizations', 'contacts'].includes(query.resource)) {
    throw shellError(400, 'invalid_directory_resource', '不支持的目录资源类型');
  }
  if (query.resource === 'contacts' && !query.id) {
    throw shellError(400, 'contact_id_required', '查询联系方式必须指定用户 ID');
  }
  const keyword = query.keyword ?? '';
  if (keyword.length > 100) {
    throw shellError(400, 'keyword_too_long', '搜索词长度不能超过 100 字符');
  }
  const pageNum = query.pageNum ?? 1;
  const pageSize = query.pageSize ?? 20;
  if (!Number.isInteger(pageNum) || pageNum < 1 || pageNum > 100_000) {
    throw shellError(400, 'invalid_page_num', 'pageNum 必须在 1 到 100000 之间');
  }
  if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > 100) {
    throw shellError(400, 'invalid_page_size', 'pageSize 必须在 1 到 100 之间');
  }
  return {
    resource: query.resource,
    id: query.id,
    keyword,
    pageNum,
    pageSize,
  };
}
