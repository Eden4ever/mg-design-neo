import type {
  DirectoryQuery,
  HostSession,
  Identity,
  RuntimeCallInput,
  RuntimeCallResult,
  SessionPolicy,
} from './types.ts';
import { shellError } from './types.ts';
import type {
  ConsumeTicketResult,
  ContextRecheckResult,
  DelegatedTokenResult,
  MetaosClient,
  OidcTokenSet,
} from './identity.ts';
import { assertAllowedProtocol, createRemoteJwksProvider, JwksVerifier, type JwksProvider } from './jwt.ts';

export interface HttpMetaosClientConfig {
  /** MetaOS OIDC Issuer（如 http://metaos.meta-gravity.com），须与 Discovery 完全一致。 */
  issuer: string;
  /** Platform 应用运行时地址（默认与 issuer 一致）。 */
  platformBaseUrl?: string;
  /** APISIX Runtime Bearer 入口地址（如 http://metaos-runtime.meta-gravity.com）。 */
  runtimeBaseUrl: string;
  /** 独立 SERVICE 客户端凭据（用于窗口票据消费、上下文复核、目录代理、委托兑换）。 */
  serviceClientId: string;
  serviceClientSecret: string;
  /** 独立 OIDC 用户客户端凭据（用于独立浏览器登录与用户 Token 刷新）。 */
  oidcClientId?: string;
  oidcClientSecret?: string;
  /** 服务端默认绑定的租户 ID（当请求未显式指定时使用）。 */
  defaultTenantId?: string;
  /** 显式允许开发/测试环境使用 HTTP（生产默认 false，强制 HTTPS）。 */
  allowInsecureHttp?: boolean;
  /** 可选自定义 JWKS 提供器（便于测试或离线密钥注入）。 */
  jwksProvider?: JwksProvider;
  /** 请求超时（毫秒，默认 10000）。 */
  timeoutMs?: number;
}

interface DiscoveryMetadata {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  jwks_uri: string;
  userinfo_endpoint: string;
  end_session_endpoint?: string;
}

interface CachedServiceToken {
  accessToken: string;
  expiresAt: number;
}

const BACKCHANNEL_LOGOUT_EVENT = 'http://schemas.openid.net/event/backchannel-logout';
const SERVICE_TOKEN_REFRESH_BUFFER_MS = 30_000;

/**
 * 严格遵循《MetaOS 应用接入 API 参考》与《跨应用用户委托调用指南》的真实 HTTP 客户端实现。
 * - 自动读取并缓存 OIDC Discovery 与 JWKS
 * - 按 (tenantId, scope) 缓存并复用 client_credentials 服务 Token（提前 30 秒续取）
 * - 服务 Token 401 时失效缓存并重试一次，避免误将操作用户踢下线
 * - 不在异常信息中泄露任何 Token、Secret 或 delegation_grant
 */
export class HttpMetaosClient implements MetaosClient {
  private readonly config: HttpMetaosClientConfig;
  private readonly issuer: string;
  private readonly platformBaseUrl: string;
  private readonly runtimeBaseUrl: string;
  private readonly allowInsecureHttp: boolean;
  private readonly timeoutMs: number;
  private discovery: DiscoveryMetadata | null = null;
  private jwksVerifier: JwksVerifier | null = null;
  private readonly serviceTokenCache = new Map<string, CachedServiceToken>();

  constructor(config: HttpMetaosClientConfig) {
    this.allowInsecureHttp = Boolean(config.allowInsecureHttp);
    this.issuer = assertAllowedProtocol(config.issuer, this.allowInsecureHttp, 'issuer').href.replace(/\/+$/, '');
    this.platformBaseUrl = assertAllowedProtocol(
      config.platformBaseUrl || this.issuer,
      this.allowInsecureHttp,
      'platformBaseUrl',
    ).href.replace(/\/+$/, '');
    this.runtimeBaseUrl = assertAllowedProtocol(
      config.runtimeBaseUrl,
      this.allowInsecureHttp,
      'runtimeBaseUrl',
    ).href.replace(/\/+$/, '');
    this.config = config;
    this.timeoutMs = config.timeoutMs ?? 10_000;
    if (config.jwksProvider) {
      this.jwksVerifier = new JwksVerifier(config.jwksProvider);
    }
  }

  async consumeTicket(input: {
    ticket: string;
    nonce: string;
    parentOrigin: string;
    childOrigin: string;
    tenantId?: string;
  }): Promise<ConsumeTicketResult> {
    const tenantId = input.tenantId || this.config.defaultTenantId || 'default';
    const data = await this.postPlatformWithServiceToken<Record<string, unknown>>(
      '/api/v1/application-runtime/application-launch/consume',
      tenantId,
      'metaos.application-launch.ticket',
      {
        ticket: input.ticket,
        nonce: input.nonce,
        parent_origin: input.parentOrigin,
        child_origin: input.childOrigin,
      },
      'consume_ticket',
    );

    const delegationGrant = String(data.delegation_grant || '');
    const subjectId = String(data.subject_id || '');
    const username = String(data.username || '');
    const metaosSid = String(data.metaos_sid || '');
    if (!subjectId || !username || !metaosSid) {
      throw shellError(502, 'invalid_consume_response', '票据消费响应缺少必要身份字段', {
        stage: 'consume_ticket',
      });
    }

    const tenantObj = (data.tenant || {}) as Record<string, unknown>;
    const tenantName =
      typeof tenantObj.name === 'string' && tenantObj.name.trim()
        ? tenantObj.name.trim()
        : typeof data.tenant_name === 'string' && data.tenant_name.trim()
          ? data.tenant_name.trim()
          : undefined;

    return {
      issuer: this.issuer,
      tenantId: String(data.tenant_id || tenantId),
      tenantName,
      subjectId,
      username,
      displayName: typeof data.display_name === 'string' && data.display_name ? data.display_name : username,
      metaosSid,
      embedded: true,
      applicationRoleCodes: Array.isArray(data.application_role_codes)
        ? data.application_role_codes.map(String)
        : [],
      activeOrganizationId: typeof data.active_organization_id === 'string' ? data.active_organization_id : null,
      delegationGrant,
      hostSession: parseHostSession(data.host_session),
      sessionPolicy: parseSessionPolicy(data.session_policy),
    };
  }

  async context(input: { username: string; metaosSid: string; tenantId: string }): Promise<ContextRecheckResult> {
    const data = await this.postPlatformWithServiceToken<Record<string, unknown>>(
      '/api/v1/application-runtime/application-launch/context',
      input.tenantId,
      'metaos.application-launch.ticket',
      {
        username: input.username,
        metaos_sid: input.metaosSid,
      },
      'context_recheck',
    );

    const hostSession = parseHostSession(data.host_session);
    const active = hostSession ? hostSession.active : data.active !== false;
    const rawRoles = Array.isArray(data.roles) ? (data.roles as Array<Record<string, unknown>>) : [];
    const applicationRoleCodes = rawRoles
      .filter(
        (role) =>
          role.effective === true &&
          (role.role_type === undefined || role.role_type === 'APPLICATION') &&
          typeof role.code === 'string',
      )
      .map((role) => String(role.code));
    const userObj = (data.user || {}) as Record<string, unknown>;
    const displayName =
      typeof userObj.display_name === 'string'
        ? userObj.display_name
        : typeof userObj.name === 'string'
          ? userObj.name
          : undefined;

    const tenantObj = (data.tenant || {}) as Record<string, unknown>;
    const tenantName =
      typeof tenantObj.name === 'string' && tenantObj.name.trim()
        ? tenantObj.name.trim()
        : typeof data.tenant_name === 'string' && data.tenant_name.trim()
          ? data.tenant_name.trim()
          : undefined;

    return {
      active,
      hostSession,
      applicationRoleCodes: rawRoles.length > 0 ? applicationRoleCodes : undefined,
      displayName,
      tenantName,
    };
  }

  async exchangeUserCall(input: {
    delegationGrant: string;
    targetApplication: string;
    method: string;
    path: string;
    tenantId: string;
  }): Promise<DelegatedTokenResult> {
    const data = await this.postPlatformWithServiceToken<Record<string, unknown>>(
      '/api/v1/application-runtime/user-delegation/token',
      input.tenantId,
      'metaos.application-launch.ticket',
      {
        delegation_grant: input.delegationGrant,
        target_application: input.targetApplication,
        method: input.method.toUpperCase(),
        path: input.path,
      },
      'exchange_user_call',
    );

    const accessToken = String(data.access_token || '');
    if (!accessToken) {
      throw shellError(502, 'delegation_token_missing', '委托兑换未返回调用凭据', {
        stage: 'exchange_user_call',
      });
    }

    return {
      accessToken,
      expiresIn: typeof data.expires_in === 'number' ? data.expires_in : 30,
      singleUse: data.single_use !== false,
    };
  }

  async callRuntime<T = unknown>(input: RuntimeCallInput & { accessToken: string }): Promise<RuntimeCallResult<T>> {
    const url = new URL(`/api/v1/runtime/${encodeURIComponent(input.targetApplication)}${input.path}`, this.runtimeBaseUrl);
    if (input.query) {
      for (const [key, value] of Object.entries(input.query)) {
        if (value !== undefined) url.searchParams.set(key, String(value));
      }
    }

    const headers: Record<string, string> = {
      Accept: 'application/json',
      Authorization: `Bearer ${input.accessToken}`,
      ...(input.headers || {}),
    };
    let bodyText: string | undefined;
    if (input.body !== undefined) {
      headers['Content-Type'] = headers['Content-Type'] || 'application/json';
      bodyText = typeof input.body === 'string' ? input.body : JSON.stringify(input.body);
    }

    const response = await this.fetchWithTimeout(url.href, {
      method: input.method.toUpperCase(),
      headers,
      body: bodyText,
    }, 'runtime_call');

    const traceId = response.headers.get('x-trace-id') || response.headers.get('trace-id') || undefined;
    const responseHeaders: Record<string, string> = {};
    response.headers.forEach((value, key) => {
      responseHeaders[key] = value;
    });

    const contentType = response.headers.get('content-type') || '';
    const parsedData = contentType.includes('application/json')
      ? ((await response.json()) as T)
      : ((await response.text()) as unknown as T);

    if (!response.ok) {
      const status = response.status >= 500 ? 503 : response.status;
      throw shellError(status, `runtime_http_${response.status}`, `目标应用调用失败 (HTTP ${response.status})`, {
        stage: 'runtime_call',
        upstreamStatus: response.status,
        traceId,
      });
    }

    return {
      status: response.status,
      headers: responseHeaders,
      data: parsedData,
    };
  }

  async directory(input: {
    embedded: boolean;
    tenantId: string;
    username?: string;
    metaosSid?: string;
    userAccessToken?: string;
    query: DirectoryQuery;
  }): Promise<unknown> {
    const { query } = input;
    if (input.embedded) {
      return this.postPlatformWithServiceToken(
        '/api/v1/application-runtime/application-launch/directory',
        input.tenantId,
        'metaos.application-launch.directory',
        {
          username: input.username,
          metaos_sid: input.metaosSid,
          resource: query.resource,
          ...(query.id ? { id: query.id } : {}),
          ...(query.keyword !== undefined ? { keyword: query.keyword } : {}),
          ...(query.pageNum !== undefined ? { pageNum: query.pageNum } : {}),
          ...(query.pageSize !== undefined ? { pageSize: query.pageSize } : {}),
        },
        'window_directory',
      );
    }

    if (!input.userAccessToken) {
      throw shellError(401, 'oidc_token_missing', '缺少用户 Access Token');
    }
    const basePath = query.id
      ? `/api/v1/integration/directory/${query.resource}/${encodeURIComponent(query.id)}`
      : `/api/v1/integration/directory/${query.resource}`;
    const url = new URL(basePath, this.issuer);
    if (!query.id) {
      if (query.keyword) url.searchParams.set('keyword', query.keyword);
      if (query.pageNum) url.searchParams.set('pageNum', String(query.pageNum));
      if (query.pageSize) url.searchParams.set('pageSize', String(query.pageSize));
    }

    const response = await this.fetchWithTimeout(
      url.href,
      {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          Authorization: `Bearer ${input.userAccessToken}`,
        },
      },
      'oidc_directory',
    );
    if (!response.ok) {
      throw shellError(
        response.status >= 500 ? 503 : response.status,
        'directory_failed',
        `目录查询失败 (HTTP ${response.status})`,
        { stage: 'oidc_directory', upstreamStatus: response.status },
      );
    }
    return response.json();
  }

  async refreshUserToken(refreshToken: string): Promise<{ accessToken: string; expiresIn: number; refreshToken: string }> {
    const { oidcClientId, oidcClientSecret } = this.requireOidcClient();
    const discovery = await this.getDiscovery();
    const body = new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
    });
    const response = await this.fetchWithTimeout(
      discovery.token_endpoint,
      {
        method: 'POST',
        headers: {
          Authorization: basicAuth(oidcClientId, oidcClientSecret),
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json',
        },
        body: body.toString(),
      },
      'refresh_token',
    );
    if (!response.ok) {
      throw shellError(
        response.status >= 500 ? 503 : 401,
        'refresh_token_failed',
        `刷新用户令牌失败 (HTTP ${response.status})`,
        { stage: 'refresh_token', upstreamStatus: response.status },
      );
    }
    const payload = (await response.json()) as Record<string, unknown>;
    return {
      accessToken: String(payload.access_token || ''),
      expiresIn: typeof payload.expires_in === 'number' ? payload.expires_in : 300,
      refreshToken: String(payload.refresh_token || refreshToken),
    };
  }

  async verifyLogoutToken(logoutToken: string): Promise<{ sid: string; jti: string; exp?: number }> {
    const verifier = await this.getJwksVerifier();
    const audience = this.config.oidcClientId || this.config.serviceClientId;
    const { payload } = await verifier.verifyRs256(logoutToken, {
      issuer: this.issuer,
      audience,
    });

    if (payload.nonce !== undefined) {
      throw shellError(400, 'invalid_logout_token', 'Back-Channel Logout Token 不得包含 nonce', {
        stage: 'backchannel_logout',
      });
    }
    if (!payload.events || typeof payload.events !== 'object' || !(BACKCHANNEL_LOGOUT_EVENT in payload.events)) {
      throw shellError(400, 'invalid_logout_token', 'Back-Channel Logout Token 缺少标准 events 声明', {
        stage: 'backchannel_logout',
      });
    }
    if (!payload.sid || !payload.jti) {
      throw shellError(400, 'invalid_logout_token', 'Back-Channel Logout Token 缺少 sid 或 jti', {
        stage: 'backchannel_logout',
      });
    }
    return { sid: String(payload.sid), jti: String(payload.jti), exp: payload.exp };
  }

  async buildAuthorizationUrl(input: {
    state: string;
    nonce: string;
    codeChallenge: string;
    redirectUri: string;
    scope?: string;
  }): Promise<string> {
    const { oidcClientId } = this.requireOidcClient();
    const discovery = await this.getDiscovery();
    const url = new URL(discovery.authorization_endpoint);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('client_id', oidcClientId);
    url.searchParams.set('redirect_uri', input.redirectUri);
    url.searchParams.set('scope', input.scope || 'openid profile');
    url.searchParams.set('state', input.state);
    url.searchParams.set('nonce', input.nonce);
    url.searchParams.set('code_challenge', input.codeChallenge);
    url.searchParams.set('code_challenge_method', 'S256');
    return url.href;
  }

  async exchangeAuthorizationCode(input: {
    code: string;
    redirectUri: string;
    codeVerifier: string;
    expectedNonce: string;
  }): Promise<{ tokens: OidcTokenSet; subjectId: string; sid: string | null }> {
    const { oidcClientId, oidcClientSecret } = this.requireOidcClient();
    const discovery = await this.getDiscovery();
    const body = new URLSearchParams({
      grant_type: 'authorization_code',
      code: input.code,
      redirect_uri: input.redirectUri,
      code_verifier: input.codeVerifier,
    });
    const response = await this.fetchWithTimeout(
      discovery.token_endpoint,
      {
        method: 'POST',
        headers: {
          Authorization: basicAuth(oidcClientId, oidcClientSecret),
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json',
        },
        body: body.toString(),
      },
      'oidc_token_exchange',
    );
    if (!response.ok) {
      throw shellError(
        response.status >= 500 ? 503 : 401,
        'oidc_token_exchange_failed',
        `授权码换取 Token 失败 (HTTP ${response.status})`,
        { stage: 'oidc_token_exchange', upstreamStatus: response.status },
      );
    }

    const data = (await response.json()) as Record<string, unknown>;
    const accessToken = String(data.access_token || '');
    const idToken = typeof data.id_token === 'string' ? data.id_token : null;
    if (!accessToken || !idToken) {
      throw shellError(502, 'oidc_token_incomplete', 'Token 响应缺少 access_token 或 id_token');
    }

    const verifier = await this.getJwksVerifier();
    const { payload } = await verifier.verifyRs256(idToken, {
      issuer: this.issuer,
      audience: oidcClientId,
    });
    if (payload.nonce !== input.expectedNonce) {
      throw shellError(401, 'invalid_oidc_nonce', 'ID Token nonce 与登录事务不匹配');
    }
    if (!payload.sub) {
      throw shellError(401, 'invalid_id_token', 'ID Token 缺少 sub');
    }

    // 规范 3.5：调用 UserInfo 核对 sub 与 ID Token 一致
    const userInfoRes = await this.fetchWithTimeout(
      discovery.userinfo_endpoint,
      {
        method: 'GET',
        headers: { Accept: 'application/json', Authorization: `Bearer ${accessToken}` },
      },
      'oidc_userinfo',
    );
    if (!userInfoRes.ok) {
      throw shellError(
        userInfoRes.status >= 500 ? 503 : 401,
        'userinfo_failed',
        `获取 UserInfo 失败 (HTTP ${userInfoRes.status})`,
      );
    }
    const userInfo = (await userInfoRes.json()) as Record<string, unknown>;
    if (String(userInfo.sub || '') !== String(payload.sub)) {
      throw shellError(401, 'userinfo_sub_mismatch', 'UserInfo sub 与 ID Token 不一致');
    }

    return {
      tokens: {
        accessToken,
        expiresIn: typeof data.expires_in === 'number' ? data.expires_in : 300,
        refreshToken: typeof data.refresh_token === 'string' ? data.refresh_token : null,
        idToken,
      },
      subjectId: String(payload.sub),
      sid: typeof payload.sid === 'string' ? payload.sid : null,
    };
  }

  async fetchIntegrationMe(accessToken: string, expectedSubjectId?: string): Promise<Identity> {
    const url = new URL('/api/v1/integration/me', this.issuer);
    const response = await this.fetchWithTimeout(
      url.href,
      {
        method: 'GET',
        headers: { Accept: 'application/json', Authorization: `Bearer ${accessToken}` },
      },
      'integration_me',
    );
    if (!response.ok) {
      throw shellError(
        response.status >= 500 ? 503 : response.status,
        'integration_me_failed',
        `获取 MetaOS 用户上下文失败 (HTTP ${response.status})`,
        { stage: 'integration_me', upstreamStatus: response.status },
      );
    }

    const data = (await response.json()) as Record<string, unknown>;
    const userObj = (data.user || {}) as Record<string, unknown>;
    const tenantObj = (data.tenant || {}) as Record<string, unknown>;
    const orgObj = (data.active_organization || {}) as Record<string, unknown>;
    const subjectId = String(userObj.id || '');
    if (!subjectId || (expectedSubjectId && subjectId !== expectedSubjectId)) {
      throw shellError(401, 'integration_sub_mismatch', '平台上下文 user.id 与登录身份不一致');
    }
    const tenantId = String(tenantObj.id || '');
    if (!tenantId) {
      throw shellError(403, 'tenant_context_missing', '当前用户缺少有效租户上下文');
    }
    const rawRoles = Array.isArray(data.roles) ? (data.roles as Array<Record<string, unknown>>) : [];
    // 规范 4.1：roles[].effective 必须为 true 才可作为有效分配角色处理
    const roleCodes = rawRoles
      .filter((role) => role.effective === true && typeof role.code === 'string')
      .map((role) => String(role.code));

    const tenantName = typeof tenantObj.name === 'string' && tenantObj.name.trim() ? tenantObj.name.trim() : undefined;

    return {
      issuer: this.issuer,
      tenantId,
      tenantName,
      subjectId,
      username: String(userObj.username || subjectId),
      displayName: String(userObj.display_name || userObj.username || subjectId),
      metaosSid: null,
      embedded: false,
      applicationRoleCodes: roleCodes,
      activeOrganizationId: typeof orgObj.id === 'string' ? orgObj.id : null,
    };
  }

  async buildLogoutUrl(input: {
    idTokenHint?: string;
    postLogoutRedirectUri: string;
    state: string;
  }): Promise<string> {
    const discovery = await this.getDiscovery();
    if (!discovery.end_session_endpoint) {
      throw shellError(501, 'end_session_unsupported', 'Discovery 未发布 end_session_endpoint');
    }
    const url = new URL(discovery.end_session_endpoint);
    if (input.idTokenHint) url.searchParams.set('id_token_hint', input.idTokenHint);
    url.searchParams.set('post_logout_redirect_uri', input.postLogoutRedirectUri);
    url.searchParams.set('state', input.state);
    return url.href;
  }

  /** 按 (tenantId, scope) 缓存并复用 client_credentials 服务 Token，临近过期提前 30 秒续取。 */
  private async getServiceToken(tenantId: string, scope: string, forceRefresh = false): Promise<string> {
    const cacheKey = `${tenantId}\u0000${scope}`;
    const cached = this.serviceTokenCache.get(cacheKey);
    if (!forceRefresh && cached && cached.expiresAt - Date.now() > SERVICE_TOKEN_REFRESH_BUFFER_MS) {
      return cached.accessToken;
    }

    const discovery = await this.getDiscovery();
    const form = new URLSearchParams({
      grant_type: 'client_credentials',
      scope,
      tenant_id: tenantId,
    });
    const response = await this.fetchWithTimeout(
      discovery.token_endpoint,
      {
        method: 'POST',
        headers: {
          Authorization: basicAuth(this.config.serviceClientId, this.config.serviceClientSecret),
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json',
        },
        body: form.toString(),
      },
      'service_token',
    );
    if (!response.ok) {
      // 规范 6.1 / 9.6：服务 Token 获取失败绝不能等同于操作用户已退出
      throw shellError(
        response.status >= 500 ? 503 : 502,
        'service_token_failed',
        `获取应用服务 Token 失败 (HTTP ${response.status})`,
        { stage: 'service_token', upstreamStatus: response.status },
      );
    }

    const payload = (await response.json()) as Record<string, unknown>;
    const accessToken = String(payload.access_token || '');
    const expiresIn = typeof payload.expires_in === 'number' ? payload.expires_in : 300;
    if (!accessToken) {
      throw shellError(502, 'service_token_empty', '服务 Token 响应为空', { stage: 'service_token' });
    }
    this.serviceTokenCache.set(cacheKey, {
      accessToken,
      expiresAt: Date.now() + expiresIn * 1000,
    });
    return accessToken;
  }

  /** 带服务 Token 过期单次重试的 Platform 接口调用（仅在首次 401 时刷新服务 Token 再试一次）。 */
  private async postPlatformWithServiceToken<T>(
    path: string,
    tenantId: string,
    scope: string,
    body: Record<string, unknown>,
    stage: string,
  ): Promise<T> {
    const url = new URL(path, this.platformBaseUrl).href;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const serviceToken = await this.getServiceToken(tenantId, scope, attempt > 0);
      const response = await this.fetchWithTimeout(
        url,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${serviceToken}`,
            'Content-Type': 'application/json',
            Accept: 'application/json',
          },
          body: JSON.stringify(body),
        },
        stage,
      );

      const traceId = response.headers.get('x-trace-id') || response.headers.get('trace-id') || undefined;
      if (response.status === 401 && attempt === 0) {
        // 服务 Token 可能提前失效，清缓存重试一次；若第二次仍 401 则视为宿主或票据无效
        this.serviceTokenCache.delete(`${tenantId}\u0000${scope}`);
        continue;
      }

      if (!response.ok) {
        if (response.status >= 500) {
          throw shellError(503, 'service_unavailable', `MetaOS 服务暂不可用 (HTTP ${response.status})`, {
            stage,
            upstreamStatus: response.status,
            traceId,
          });
        }
        if (stage === 'context_recheck' && (response.status === 401 || response.status === 403)) {
          throw shellError(response.status, 'host_session_inactive', `宿主会话或应用准入已失效 (HTTP ${response.status})`, {
            stage,
            upstreamStatus: response.status,
            traceId,
          });
        }
        throw shellError(response.status, `${stage}_failed`, `MetaOS 请求失败 (HTTP ${response.status})`, {
          stage,
          upstreamStatus: response.status,
          traceId,
        });
      }

      return (await response.json()) as T;
    }

    throw shellError(503, 'service_unavailable', 'MetaOS 服务调用重试耗尽', { stage });
  }

  private async getDiscovery(): Promise<DiscoveryMetadata> {
    if (this.discovery) return this.discovery;
    const discoveryUrl = `${this.issuer}/.well-known/openid-configuration`;
    const response = await this.fetchWithTimeout(
      discoveryUrl,
      { method: 'GET', headers: { Accept: 'application/json' } },
      'oidc_discovery',
    );
    if (!response.ok) {
      throw shellError(503, 'discovery_unavailable', `读取 OIDC Discovery 失败 (HTTP ${response.status})`, {
        stage: 'oidc_discovery',
        upstreamStatus: response.status,
      });
    }
    const metadata = (await response.json()) as DiscoveryMetadata;
    const normalizedDiscoveryIssuer = String(metadata.issuer || '').replace(/\/+$/, '');
    if (normalizedDiscoveryIssuer !== this.issuer) {
      throw shellError(502, 'discovery_issuer_mismatch', 'OIDC Discovery 的 issuer 与配置不一致');
    }
    const issuerOrigin = new URL(this.issuer).origin;
    for (const endpointKey of [
      'authorization_endpoint',
      'token_endpoint',
      'jwks_uri',
      'userinfo_endpoint',
    ] as const) {
      const endpoint = metadata[endpointKey];
      if (!endpoint) {
        throw shellError(502, 'discovery_incomplete', `OIDC Discovery 缺少 ${endpointKey}`);
      }
      const parsed = assertAllowedProtocol(endpoint, this.allowInsecureHttp, endpointKey);
      if (parsed.origin !== issuerOrigin) {
        throw shellError(502, 'discovery_origin_mismatch', `OIDC 端点 ${endpointKey} 必须与 issuer 同源`);
      }
    }
    this.discovery = metadata;
    return metadata;
  }

  private async getJwksVerifier(): Promise<JwksVerifier> {
    if (this.jwksVerifier) return this.jwksVerifier;
    const discovery = await this.getDiscovery();
    this.jwksVerifier = new JwksVerifier(createRemoteJwksProvider(discovery.jwks_uri, this.allowInsecureHttp));
    return this.jwksVerifier;
  }

  private requireOidcClient(): { oidcClientId: string; oidcClientSecret: string } {
    if (!this.config.oidcClientId || !this.config.oidcClientSecret) {
      throw shellError(501, 'oidc_client_missing', '未配置 OIDC 用户客户端凭据');
    }
    return { oidcClientId: this.config.oidcClientId, oidcClientSecret: this.config.oidcClientSecret };
  }

  private async fetchWithTimeout(url: string, init: RequestInit, stage: string): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      return await fetch(url, { ...init, signal: controller.signal });
    } catch (error) {
      throw shellError(503, 'service_unavailable', `MetaOS 上游请求超时或不可达: ${(error as Error).message}`, {
        stage,
      });
    } finally {
      clearTimeout(timer);
    }
  }
}

function basicAuth(clientId: string, clientSecret: string): string {
  return `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`;
}

function parseHostSession(raw: unknown): HostSession | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.expires_at !== 'number' || typeof obj.absolute_deadline !== 'number') return undefined;
  return {
    active: obj.active !== false,
    createdAt: typeof obj.created_at === 'number' ? obj.created_at : Date.now(),
    lastActivity: typeof obj.last_activity === 'number' ? obj.last_activity : Date.now(),
    expiresAt: obj.expires_at,
    absoluteDeadline: obj.absolute_deadline,
  };
}

function parseSessionPolicy(raw: unknown): SessionPolicy | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.idle_minutes !== 'number' || typeof obj.max_hours !== 'number') return undefined;
  return { idleMinutes: obj.idle_minutes, maxHours: obj.max_hours };
}
