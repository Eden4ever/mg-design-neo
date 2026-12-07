import type { IncomingMessage, ServerResponse } from 'node:http';
import { createServer, type Server } from 'node:http';
import type {
  AppManifest,
  DirectoryQuery,
  DirectoryResource,
  RuntimeCallInput,
  RuntimeCallResult,
  RuntimeIdentityClaims,
  Session,
  User,
} from './types.ts';
import { shellError, type ShellError } from './types.ts';
import type { ShellRepository } from './db/repository.ts';
import { ShellStore } from './store.ts';
import { AccessService } from './access.ts';
import { DictService, type SeedDictDefinition } from './dict.ts';
import { MenuService } from './menu.ts';
import { SettingsService } from './settings.ts';
import { IdentityService, type IdentityServiceOptions, type MetaosClient } from './identity.ts';
import { RuntimeIdentityVerifier, type RuntimeIdentityVerifierConfig } from './runtime-verifier.ts';
import { extractOrCreateTraceId, noopLogger, type ShellLogger } from './logger.ts';
import {
  clientKeyFromRequest,
  generateCsrfToken,
  MemoryRateLimiter,
  verifyCsrfToken,
  type RateLimiterOptions,
} from './security.ts';

export interface ShellOptions {
  /** 可选持久化仓储（默认内存仓储；生产环境传入 createDrizzleRepository(pool) 或 createHybridRepository(pgRepo, redis)）。 */
  repository?: ShellRepository;
  identity?: IdentityServiceOptions;
  runtimeVerifier?: Omit<RuntimeIdentityVerifierConfig, 'applicationCode'>;
  /** 可选：租户首次有用户入驻时自动初始化的业务默认字典。 */
  defaultDicts?: SeedDictDefinition[];
  /** 可选结构化脱敏日志器（默认静默，生产推荐传入 createJsonLogger()）。 */
  logger?: ShellLogger;
  /** 是否开启登录/票据交换入口限流（默认开启：每分钟 60 次；传 false 关闭）。 */
  rateLimit?: Partial<RateLimiterOptions> | false;
  /** 是否强制校验 Double-Submit CSRF（X-CSRF-TOKEN 与 mg_csrf Cookie 匹配）。 */
  enforceCsrf?: boolean;
  /** Cookie 安全策略：'auto'（默认）按请求协议自适应（HTTPS 写 SameSite=None; Secure 兼容跨协议 iframe，HTTP 写 SameSite=Lax）；也可显式传 true/false。 */
  cookieSecure?: boolean | 'auto';
  cookieSameSite?: 'Lax' | 'None' | 'Strict';
  maxBodyBytes?: number;
  enforceOriginCheck?: boolean;
  postLoginRedirectPath?: string;
  postLogoutRedirectPath?: string;
}

export interface ShellApp {
  manifest: AppManifest;
  store: ShellStore;
  access: AccessService;
  menu: MenuService;
  dict: DictService;
  settings: SettingsService;
  identity: IdentityService;
  runtimeVerifier: RuntimeIdentityVerifier | null;
  authenticate(req: IncomingMessage, options?: { recheck?: boolean }): Promise<{ session: Session; user: User }>;
  callRuntime<T = unknown>(sessionId: string, input: RuntimeCallInput): Promise<RuntimeCallResult<T>>;
  queryDirectory(sessionId: string, query: DirectoryQuery): Promise<unknown>;
  verifyRuntimeRequest(req: IncomingMessage, businessPath?: string): Promise<RuntimeIdentityClaims>;
  handleRequest(req: IncomingMessage, res: ServerResponse): Promise<boolean>;
  listenHandlers(req: IncomingMessage, res: ServerResponse): void;
  listen(port: number): Server;
}

const DEFAULT_MAX_BODY_BYTES = 1024 * 1024;

/** 壳的认证与系统管理（用户/角色/权限树/字典/审计日志）接口。 */
export function createShell(manifest: AppManifest, metaos: MetaosClient, options: ShellOptions = {}): ShellApp {
  const store = new ShellStore(manifest, options.repository);
  const access = new AccessService(store);
  const menu = new MenuService(store, access);
  const dict = new DictService(store, access);
  const settings = new SettingsService(store, access);
  const identity = new IdentityService(store, access, metaos, options.identity);
  const runtimeVerifier = options.runtimeVerifier
    ? new RuntimeIdentityVerifier(store, {
        ...options.runtimeVerifier,
        applicationCode: manifest.appId,
      })
    : null;

  const normalizedBasePath = normalizeBasePath(manifest.basePath);
  const maxBodyBytes = options.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES;
  const configuredSameSite = options.cookieSameSite;
  const configuredCookieSecure = options.cookieSecure ?? 'auto';
  const postLoginRedirectPath = options.postLoginRedirectPath || normalizedBasePath || '/';
  const postLogoutRedirectPath = options.postLogoutRedirectPath || normalizedBasePath || '/';
  const logger = options.logger ?? noopLogger;
  const authRateLimiter =
    options.rateLimit === false
      ? null
      : new MemoryRateLimiter({ windowMs: 60_000, maxRequests: 60, ...options.rateLimit });

  function isHttpsRequest(req?: IncomingMessage): boolean {
    if (!req) return false;
    const forwardedProtoRaw = req.headers['x-forwarded-proto'];
    const forwardedProto = (Array.isArray(forwardedProtoRaw) ? forwardedProtoRaw[0] : forwardedProtoRaw || '')
      .split(',')[0]
      ?.trim()
      .toLowerCase();
    if (forwardedProto === 'https') return true;
    if (forwardedProto === 'http') return false;
    const originHeader = typeof req.headers.origin === 'string' ? req.headers.origin.trim().toLowerCase() : '';
    if (originHeader.startsWith('https://')) return true;
    const socket = req.socket as { encrypted?: boolean } | undefined;
    return Boolean(socket?.encrypted);
  }

  function extractRequestOrigin(req: IncomingMessage): string | null {
    if (typeof req.headers.origin === 'string' && req.headers.origin.trim()) {
      return req.headers.origin.trim();
    }
    const hostRaw = req.headers['x-forwarded-host'] || req.headers.host;
    const host = (Array.isArray(hostRaw) ? hostRaw[0] : hostRaw || '').split(',')[0]?.trim();
    if (!host) return null;
    const proto = isHttpsRequest(req) ? 'https' : 'http';
    return `${proto}://${host}`;
  }

  function resolveCookieAttributes(req?: IncomingMessage): { secure: boolean; sameSite: 'Lax' | 'None' | 'Strict' } {
    if (configuredCookieSecure === true) {
      return { secure: true, sameSite: configuredSameSite ?? 'None' };
    }
    if (configuredCookieSecure === false) {
      return { secure: false, sameSite: configuredSameSite === 'None' ? 'Lax' : (configuredSameSite ?? 'Lax') };
    }
    // 'auto'：HTTPS 请求自动下发 SameSite=None; Secure（同时兼容 HTTPS 宿主与 HTTP 宿主内嵌 HTTPS iframe）；HTTP 请求下发 SameSite=Lax
    const https = isHttpsRequest(req);
    if (https) {
      return { secure: true, sameSite: configuredSameSite === 'Strict' ? 'Strict' : 'None' };
    }
    return { secure: false, sameSite: configuredSameSite === 'Strict' ? 'Strict' : 'Lax' };
  }

  function applySecurityHeaders(res: ServerResponse, traceId?: string): void {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Security-Policy', `frame-ancestors 'self' ${identity.allowedParentOrigins.join(' ')}`);
    if (traceId) res.setHeader('X-Trace-Id', traceId);
  }

  function writeSessionCookie(res: ServerResponse, sessionId: string, req?: IncomingMessage): string {
    const { secure, sameSite } = resolveCookieAttributes(req);
    const csrfToken = generateCsrfToken();
    const sessionCookie = [
      `mg_session=${encodeURIComponent(sessionId)}`,
      'HttpOnly',
      'Path=/',
      `SameSite=${sameSite}`,
      ...(secure ? ['Secure'] : []),
    ].join('; ');
    const csrfCookie = [
      `mg_csrf=${encodeURIComponent(csrfToken)}`,
      'Path=/',
      `SameSite=${sameSite}`,
      ...(secure ? ['Secure'] : []),
    ].join('; ');
    res.setHeader('Set-Cookie', [sessionCookie, csrfCookie]);
    return csrfToken;
  }

  function clearSessionCookie(res: ServerResponse, req?: IncomingMessage): void {
    const { secure, sameSite } = resolveCookieAttributes(req);
    const clearSess = [
      'mg_session=',
      'HttpOnly',
      'Path=/',
      'Max-Age=0',
      `SameSite=${sameSite}`,
      ...(secure ? ['Secure'] : []),
    ].join('; ');
    const clearCsrf = [
      'mg_csrf=',
      'Path=/',
      'Max-Age=0',
      `SameSite=${sameSite}`,
      ...(secure ? ['Secure'] : []),
    ].join('; ');
    res.setHeader('Set-Cookie', [clearSess, clearCsrf]);
  }

  function assertAllowedBrowserOrigin(req: IncomingMessage, requireCsrf = true): void {
    if (options.enforceOriginCheck) {
      const origin = req.headers.origin;
      if (origin && !identity.isAllowedChildOrigin(origin)) {
        throw shellError(403, 'origin_forbidden', '不允许的请求来源 Origin');
      }
    }
    if (options.enforceCsrf && requireCsrf) {
      const cookieCsrf = cookieValue(req.headers.cookie, 'mg_csrf');
      const headerRaw = req.headers['x-csrf-token'];
      const headerCsrf = Array.isArray(headerRaw) ? headerRaw[0] || '' : headerRaw || '';
      if (!verifyCsrfToken(cookieCsrf, headerCsrf)) {
        throw shellError(403, 'csrf_invalid', 'CSRF 令牌缺失或校验失败');
      }
    }
  }

  function assertWithinRateLimit(req: IncomingMessage, bucket: string): void {
    if (!authRateLimiter) return;
    const result = authRateLimiter.check(`${bucket}:${clientKeyFromRequest(req)}`);
    if (!result.allowed) {
      throw shellError(429, 'rate_limited', `请求过于频繁，请在 ${result.retryAfterSec} 秒后重试`, {
        stage: bucket,
      });
    }
  }

  async function authenticate(
    req: IncomingMessage,
    authOptions?: { recheck?: boolean },
  ): Promise<{ session: Session; user: User }> {
    const sessionId = cookieValue(req.headers.cookie, 'mg_session');
    const auth = await identity.getSession(sessionId);
    if (authOptions?.recheck !== false && auth.session.embedded) {
      const active = await identity.recheck(sessionId);
      if (!active) {
        throw shellError(401, 'host_session_inactive', '宿主会话已失效，请重新打开应用');
      }
    }
    return auth;
  }

  async function handleRequest(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
    const startedAt = Date.now();
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    const pathname = stripBasePath(url.pathname, normalizedBasePath);

    if (!isShellPath(pathname)) {
      return false;
    }

    const traceId = extractOrCreateTraceId(req);
    applySecurityHeaders(res, traceId);

    try {
      const method = (req.method || 'GET').toUpperCase();
      const sessionId = cookieValue(req.headers.cookie, 'mg_session');

      // 1. 窗口票据交换（受限流保护，建立会话时签发 mg_session + mg_csrf，自动兼容 HTTP/HTTPS 双协议）
      if (method === 'POST' && (pathname === '/shell/sso/exchange' || pathname === '/sso/embedded/exchange')) {
        assertWithinRateLimit(req, 'sso_exchange');
        assertAllowedBrowserOrigin(req, false);
        const body = await readJson(req, maxBodyBytes);
        const reqOrigin = extractRequestOrigin(req);
        const bodyParentOrigin = typeof body.parentOrigin === 'string' ? body.parentOrigin : null;
        const result = await identity.exchangeLaunchTicket(String(body.ticket || ''), String(body.nonce || ''), {
          parentOrigin: bodyParentOrigin || reqOrigin,
          childOrigin: reqOrigin,
        });
        if (options.defaultDicts?.length) {
          await dict.seedDefaults(result.user.tenantId, options.defaultDicts);
        }
        const csrfToken = writeSessionCookie(res, result.session.id, req);
        logger.info({
          event: 'sso.exchange.ok',
          traceId,
          method,
          path: pathname,
          status: 200,
          durationMs: Date.now() - startedAt,
          meta: { tenantId: result.user.tenantId, firstAdmin: result.firstAdmin },
        });
        sendJson(res, 200, {
          authenticated: true,
          embedded: true,
          csrfToken,
          tenantAdmin: result.user.tenantAdmin,
          firstAdmin: result.firstAdmin,
        });
        return true;
      }

      // 2. 会话探测与运行期宿主复核
      if (method === 'GET' && (pathname === '/shell/session' || pathname === '/sso/session')) {
        const forceRecheck = url.searchParams.get('recheck') === '1';
        const { session, user } = await identity.getSession(sessionId);
        if (session.embedded) {
          const active = await identity.recheck(sessionId, { force: forceRecheck });
          if (!active) {
            clearSessionCookie(res, req);
            sendJson(res, 401, { error: 'host_session_inactive', message: '宿主会话已失效，请重新打开应用' });
            return true;
          }
        }
        const [menus, permissions, tenantSettings, tenantName] = await Promise.all([
          menu.visibleForUser(user),
          access.permissionsOf(user),
          settings.getForTenant(user.tenantId),
          identity.resolveTenantName(session, user),
        ]);
        const csrfToken = cookieValue(req.headers.cookie, 'mg_csrf') || undefined;
        sendJson(res, 200, {
          authenticated: true,
          embedded: session.embedded,
          csrfToken,
          hostSession: session.hostSession,
          ...(tenantName ? { tenantName } : {}),
          user: tenantName ? { ...user, tenantName } : user,
          menus,
          permissions,
          settings: tenantSettings,
        });
        return true;
      }

      // 3. 应用本地退出
      if (method === 'POST' && pathname === '/shell/logout') {
        assertAllowedBrowserOrigin(req);
        await identity.logout(sessionId);
        clearSessionCookie(res, req);
        sendJson(res, 200, { ok: true });
        return true;
      }

      // 4. Back-Channel Logout
      if (
        method === 'POST' &&
        (pathname === '/shell/oidc/backchannel-logout' || pathname === '/oidc/backchannel-logout')
      ) {
        const logoutToken = await readLogoutToken(req, maxBodyBytes);
        await identity.backChannelLogout(logoutToken);
        sendJson(res, 200, { ok: true });
        return true;
      }

      // 5. 独立 OIDC 登录、回调与退出
      if (method === 'GET' && pathname === '/shell/oidc/login') {
        assertWithinRateLimit(req, 'oidc_login');
        const { authorizationUrl } = await identity.beginOidcLogin();
        redirect(res, authorizationUrl);
        return true;
      }

      if (method === 'GET' && pathname === '/shell/oidc/callback') {
        assertWithinRateLimit(req, 'oidc_callback');
        const result = await identity.completeOidcCallback({
          code: url.searchParams.get('code') ?? undefined,
          state: url.searchParams.get('state') ?? undefined,
          error: url.searchParams.get('error') ?? undefined,
        });
        if (options.defaultDicts?.length) {
          await dict.seedDefaults(result.user.tenantId, options.defaultDicts);
        }
        writeSessionCookie(res, result.session.id, req);
        redirect(res, postLoginRedirectPath);
        return true;
      }

      if (method === 'GET' && pathname === '/shell/oidc/logout') {
        const { logoutUrl } = await identity.beginOidcLogout(sessionId);
        clearSessionCookie(res, req);
        redirect(res, logoutUrl);
        return true;
      }

      if (method === 'GET' && pathname === '/shell/oidc/signed-out') {
        const state = url.searchParams.get('state') || '';
        if (!state || !(await identity.consumeOidcLogoutState(state))) {
          throw shellError(400, 'invalid_logout_state', '退出状态无效或已过期');
        }
        redirect(res, postLogoutRedirectPath);
        return true;
      }

      // 以下接口均需已登录且有效的本地会话
      const { user } = await authenticate(req, { recheck: false });

      // 6. 业务字典读取（租户内所有登录用户可读，供前端 useDict 使用）
      if (method === 'GET' && pathname.startsWith('/shell/dicts/')) {
        const code = decodeURIComponent(pathname.slice('/shell/dicts/'.length));
        sendJson(res, 200, await dict.listItems(user.tenantId, code, true));
        return true;
      }

      // 7. MetaOS 目录查询代理
      if (method === 'GET' && pathname.startsWith('/shell/directory/')) {
        const segments = pathname.slice('/shell/directory/'.length).split('/').filter(Boolean);
        const resource = segments[0] as DirectoryResource;
        const id = segments[1] ? decodeURIComponent(segments[1]) : undefined;
        const pageNumRaw = url.searchParams.get('pageNum');
        const pageSizeRaw = url.searchParams.get('pageSize');
        const data = await identity.queryDirectory(sessionId, {
          resource,
          id,
          keyword: url.searchParams.get('keyword') ?? undefined,
          pageNum: pageNumRaw ? Number(pageNumRaw) : undefined,
          pageSize: pageSizeRaw ? Number(pageSizeRaw) : undefined,
        });
        sendJson(res, 200, data);
        return true;
      }

      // 8. 系统管理：权限目录与用户管理
      if (method === 'GET' && pathname === '/shell/admin/permissions') {
        access.requireTenantAdmin(user);
        sendJson(res, 200, access.permissionsCatalog());
        return true;
      }

      if (method === 'GET' && pathname === '/shell/admin/users') {
        access.requireTenantAdmin(user);
        const statusParam = url.searchParams.get('status');
        const status = statusParam === 'ACTIVE' || statusParam === 'DISABLED' ? statusParam : undefined;
        sendJson(
          res,
          200,
          await access.usersIn(user.tenantId, {
            keyword: url.searchParams.get('keyword') ?? undefined,
            status,
          }),
        );
        return true;
      }

      if (method === 'POST' && pathname === '/shell/admin/tenant-admin') {
        assertAllowedBrowserOrigin(req);
        const body = await readJson(req, maxBodyBytes);
        sendJson(res, 200, await access.setTenantAdmin(user, String(body.userId || ''), Boolean(body.enabled)));
        return true;
      }

      if (method === 'POST' && pathname === '/shell/admin/user-status') {
        assertAllowedBrowserOrigin(req);
        const body = await readJson(req, maxBodyBytes);
        sendJson(
          res,
          200,
          await access.setUserStatus(user, String(body.userId || ''), body.status === 'DISABLED' ? 'DISABLED' : 'ACTIVE'),
        );
        return true;
      }

      if (method === 'POST' && pathname === '/shell/admin/user-roles') {
        assertAllowedBrowserOrigin(req);
        const body = await readJson(req, maxBodyBytes);
        const roleCodes = Array.isArray(body.roleCodes) ? body.roleCodes.map(String) : [];
        sendJson(res, 200, await access.setUserRoles(user, String(body.userId || ''), roleCodes));
        return true;
      }

      if (method === 'POST' && pathname === '/shell/admin/assign-role') {
        assertAllowedBrowserOrigin(req);
        const body = await readJson(req, maxBodyBytes);
        sendJson(res, 200, await access.assignRole(user, String(body.userId || ''), String(body.roleCode || '')));
        return true;
      }

      if (method === 'POST' && pathname === '/shell/admin/remove-role') {
        assertAllowedBrowserOrigin(req);
        const body = await readJson(req, maxBodyBytes);
        sendJson(res, 200, await access.removeRole(user, String(body.userId || ''), String(body.roleCode || '')));
        return true;
      }

      if (pathname.startsWith('/shell/admin/users/')) {
        const rest = pathname.slice('/shell/admin/users/'.length);
        const [rawId, subAction] = rest.split('/');
        const targetId = decodeURIComponent(rawId || '');
        if (method === 'PUT' && !subAction) {
          assertAllowedBrowserOrigin(req);
          const body = await readJson(req, maxBodyBytes);
          sendJson(res, 200, await access.updateUser(user, targetId, { displayName: String(body.displayName || '') }));
          return true;
        }
        if (method === 'POST' && subAction === 'kick') {
          assertAllowedBrowserOrigin(req);
          await access.forceLogoutUser(user, targetId);
          sendJson(res, 200, { ok: true });
          return true;
        }
        if (method === 'GET' && subAction === 'detail') {
          sendJson(res, 200, await access.userDetail(user, targetId));
          return true;
        }
      }

      // 8.5 系统管理：菜单管理 CRUD + 重置默认
      if (method === 'GET' && pathname === '/shell/admin/menus') {
        access.requireTenantAdmin(user);
        sendJson(res, 200, await menu.listAll(user.tenantId));
        return true;
      }

      if (method === 'POST' && pathname === '/shell/admin/menus/reset') {
        assertAllowedBrowserOrigin(req);
        sendJson(res, 200, await menu.reset(user));
        return true;
      }

      if (method === 'POST' && pathname === '/shell/admin/menus') {
        assertAllowedBrowserOrigin(req);
        const body = await readJson(req, maxBodyBytes);
        sendJson(
          res,
          201,
          await menu.create(user, {
            key: String(body.key || ''),
            label: String(body.label || ''),
            permission: String(body.permission || ''),
            parentKey: typeof body.parentKey === 'string' ? body.parentKey : undefined,
            icon: typeof body.icon === 'string' ? body.icon : undefined,
            path: typeof body.path === 'string' ? body.path : undefined,
            sort: body.sort !== undefined ? Number(body.sort) : undefined,
            visible: body.visible !== undefined ? Boolean(body.visible) : true,
          }),
        );
        return true;
      }

      if (pathname.startsWith('/shell/admin/menus/')) {
        const key = decodeURIComponent(pathname.slice('/shell/admin/menus/'.length));
        if (method === 'PUT') {
          assertAllowedBrowserOrigin(req);
          const body = await readJson(req, maxBodyBytes);
          sendJson(
            res,
            200,
            await menu.update(user, key, {
              label: typeof body.label === 'string' ? body.label : undefined,
              permission: typeof body.permission === 'string' ? body.permission : undefined,
              parentKey: body.parentKey === null ? null : typeof body.parentKey === 'string' ? body.parentKey : undefined,
              icon: typeof body.icon === 'string' ? body.icon : undefined,
              path: typeof body.path === 'string' ? body.path : undefined,
              sort: body.sort !== undefined ? Number(body.sort) : undefined,
              visible: body.visible !== undefined ? Boolean(body.visible) : undefined,
            }),
          );
          return true;
        }
        if (method === 'DELETE') {
          assertAllowedBrowserOrigin(req);
          await menu.remove(user, key);
          sendJson(res, 200, { ok: true });
          return true;
        }
      }

      // 8.6 系统管理：系统配置（品牌名称/图标/水印/公告/默认外观）
      if (method === 'GET' && pathname === '/shell/admin/settings') {
        access.requireTenantAdmin(user);
        sendJson(res, 200, await settings.getForTenant(user.tenantId));
        return true;
      }

      if (method === 'PUT' && pathname === '/shell/admin/settings') {
        assertAllowedBrowserOrigin(req);
        const body = await readJson(req, maxBodyBytes);
        sendJson(
          res,
          200,
          await settings.update(user, {
            systemName: typeof body.systemName === 'string' ? body.systemName : undefined,
            systemSubtitle: typeof body.systemSubtitle === 'string' ? body.systemSubtitle : undefined,
            logoType:
              body.logoType === 'text' || body.logoType === 'preset' || body.logoType === 'url'
                ? body.logoType
                : undefined,
            logoValue: typeof body.logoValue === 'string' ? body.logoValue : undefined,
            copyright: typeof body.copyright === 'string' ? body.copyright : undefined,
            watermarkEnabled: typeof body.watermarkEnabled === 'boolean' ? body.watermarkEnabled : undefined,
            announcement: typeof body.announcement === 'string' ? body.announcement : undefined,
            announcementType:
              body.announcementType === 'info' ||
              body.announcementType === 'warning' ||
              body.announcementType === 'success'
                ? body.announcementType
                : undefined,
            defaultPrimaryColor:
              typeof body.defaultPrimaryColor === 'string' ? body.defaultPrimaryColor : undefined,
            defaultThemeMode:
              body.defaultThemeMode === 'light' || body.defaultThemeMode === 'dark'
                ? body.defaultThemeMode
                : undefined,
            defaultNavMode:
              body.defaultNavMode === 'top' || body.defaultNavMode === 'side' || body.defaultNavMode === 'mix'
                ? body.defaultNavMode
                : undefined,
          }),
        );
        return true;
      }

      if (method === 'POST' && pathname === '/shell/admin/settings/reset') {
        assertAllowedBrowserOrigin(req);
        sendJson(res, 200, await settings.reset(user));
        return true;
      }

      // 9. 系统管理：角色 CRUD
      if (method === 'GET' && pathname === '/shell/admin/roles') {
        access.requireTenantAdmin(user);
        sendJson(res, 200, await access.rolesIn(user.tenantId));
        return true;
      }

      if (method === 'POST' && pathname === '/shell/admin/roles') {
        assertAllowedBrowserOrigin(req);
        const body = await readJson(req, maxBodyBytes);
        const permissionCodes = Array.isArray(body.permissionCodes) ? body.permissionCodes.map(String) : [];
        sendJson(
          res,
          201,
          await access.createRole(user, {
            code: String(body.code || ''),
            name: String(body.name || ''),
            description: typeof body.description === 'string' ? body.description : '',
            permissionCodes,
          }),
        );
        return true;
      }

      if (pathname.startsWith('/shell/admin/roles/')) {
        const code = decodeURIComponent(pathname.slice('/shell/admin/roles/'.length));
        if (method === 'PUT') {
          assertAllowedBrowserOrigin(req);
          const body = await readJson(req, maxBodyBytes);
          sendJson(
            res,
            200,
            await access.updateRole(user, code, {
              name: typeof body.name === 'string' ? body.name : undefined,
              description: typeof body.description === 'string' ? body.description : undefined,
              permissionCodes: Array.isArray(body.permissionCodes) ? body.permissionCodes.map(String) : undefined,
            }),
          );
          return true;
        }
        if (method === 'DELETE') {
          assertAllowedBrowserOrigin(req);
          await access.deleteRole(user, code);
          sendJson(res, 200, { ok: true });
          return true;
        }
      }

      // 10. 系统管理：数据字典类型与字典项 CRUD
      if (method === 'GET' && pathname === '/shell/admin/dict-types') {
        access.requireTenantAdmin(user);
        sendJson(res, 200, await dict.listTypes(user.tenantId, url.searchParams.get('keyword') ?? undefined));
        return true;
      }

      if (method === 'POST' && pathname === '/shell/admin/dict-types') {
        assertAllowedBrowserOrigin(req);
        const body = await readJson(req, maxBodyBytes);
        sendJson(
          res,
          201,
          await dict.createType(user, {
            code: String(body.code || ''),
            name: String(body.name || ''),
            status: body.status === 'DISABLED' ? 'DISABLED' : 'ACTIVE',
            remark: typeof body.remark === 'string' ? body.remark : '',
          }),
        );
        return true;
      }

      if (pathname.startsWith('/shell/admin/dict-types/')) {
        const code = decodeURIComponent(pathname.slice('/shell/admin/dict-types/'.length));
        if (method === 'PUT') {
          assertAllowedBrowserOrigin(req);
          const body = await readJson(req, maxBodyBytes);
          sendJson(
            res,
            200,
            await dict.updateType(user, code, {
              name: typeof body.name === 'string' ? body.name : undefined,
              status: body.status === 'DISABLED' ? 'DISABLED' : body.status === 'ACTIVE' ? 'ACTIVE' : undefined,
              remark: typeof body.remark === 'string' ? body.remark : undefined,
            }),
          );
          return true;
        }
        if (method === 'DELETE') {
          assertAllowedBrowserOrigin(req);
          await dict.deleteType(user, code);
          sendJson(res, 200, { ok: true });
          return true;
        }
      }

      if (method === 'GET' && pathname === '/shell/admin/dict-items') {
        access.requireTenantAdmin(user);
        const dictCode = url.searchParams.get('dictCode') || '';
        sendJson(res, 200, dictCode ? await dict.listItems(user.tenantId, dictCode, false) : []);
        return true;
      }

      if (method === 'POST' && pathname === '/shell/admin/dict-items') {
        assertAllowedBrowserOrigin(req);
        const body = await readJson(req, maxBodyBytes);
        sendJson(
          res,
          201,
          await dict.createItem(user, {
            dictCode: String(body.dictCode || ''),
            label: String(body.label || ''),
            value: String(body.value || ''),
            sort: body.sort !== undefined ? Number(body.sort) : undefined,
            tagColor: typeof body.tagColor === 'string' ? body.tagColor : 'default',
            status: body.status === 'DISABLED' ? 'DISABLED' : 'ACTIVE',
            remark: typeof body.remark === 'string' ? body.remark : '',
          }),
        );
        return true;
      }

      if (pathname.startsWith('/shell/admin/dict-items/')) {
        const id = decodeURIComponent(pathname.slice('/shell/admin/dict-items/'.length));
        if (method === 'PUT') {
          assertAllowedBrowserOrigin(req);
          const body = await readJson(req, maxBodyBytes);
          sendJson(
            res,
            200,
            await dict.updateItem(user, id, {
              label: typeof body.label === 'string' ? body.label : undefined,
              value: typeof body.value === 'string' ? body.value : undefined,
              sort: body.sort !== undefined ? Number(body.sort) : undefined,
              tagColor: typeof body.tagColor === 'string' ? body.tagColor : undefined,
              status: body.status === 'DISABLED' ? 'DISABLED' : body.status === 'ACTIVE' ? 'ACTIVE' : undefined,
              remark: typeof body.remark === 'string' ? body.remark : undefined,
            }),
          );
          return true;
        }
        if (method === 'DELETE') {
          assertAllowedBrowserOrigin(req);
          await dict.deleteItem(user, id);
          sendJson(res, 200, { ok: true });
          return true;
        }
      }

      // 11. 系统管理：在线会话监控与单条踢出
      if (method === 'GET' && pathname === '/shell/admin/sessions') {
        sendJson(res, 200, await access.listOnlineSessions(user, sessionId));
        return true;
      }

      if (method === 'DELETE' && pathname.startsWith('/shell/admin/sessions/')) {
        assertAllowedBrowserOrigin(req);
        const targetSid = decodeURIComponent(pathname.slice('/shell/admin/sessions/'.length));
        await access.kickSession(user, targetSid);
        sendJson(res, 200, { ok: true });
        return true;
      }

      // 12. 系统管理：分页操作审计日志
      if (method === 'GET' && pathname === '/shell/admin/audits') {
        access.requireTenantAdmin(user);
        const pageNum = url.searchParams.get('pageNum') ? Number(url.searchParams.get('pageNum')) : 1;
        const pageSize = url.searchParams.get('pageSize') ? Number(url.searchParams.get('pageSize')) : 20;
        sendJson(
          res,
          200,
          await access.auditsIn(user.tenantId, {
            keyword: url.searchParams.get('keyword') ?? undefined,
            action: url.searchParams.get('action') ?? undefined,
            pageNum,
            pageSize,
          }),
        );
        return true;
      }

      sendJson(res, 404, { error: 'not_found', message: '接口不存在' });
      return true;
    } catch (error) {
      const known = error as ShellError;
      const status = typeof known.status === 'number' && known.status >= 400 ? known.status : 500;
      const effectiveTraceId = known.traceId || traceId;
      logger.warn({
        event: 'shell.request.error',
        traceId: effectiveTraceId,
        stage: known.stage,
        method: req.method,
        path: pathname,
        status,
        code: known.code || 'internal_error',
        upstreamStatus: known.upstreamStatus,
        durationMs: Date.now() - startedAt,
      });
      sendJson(res, status, {
        error: known.code || 'internal_error',
        message: status >= 500 && status !== 503 ? '服务内部错误' : known.message,
        traceId: effectiveTraceId,
      });
      return true;
    }
  }

  return {
    manifest,
    store,
    access,
    menu,
    dict,
    settings,
    identity,
    runtimeVerifier,
    authenticate,
    callRuntime(sessionId, input) {
      return identity.callRuntimeAsUser(sessionId, input);
    },
    queryDirectory(sessionId, query) {
      return identity.queryDirectory(sessionId, query);
    },
    async verifyRuntimeRequest(req, businessPath) {
      if (!runtimeVerifier) {
        throw shellError(501, 'runtime_verifier_not_configured', '当前应用未启用 Runtime 平台身份验签');
      }
      return runtimeVerifier.verifyRequest(req, businessPath);
    },
    handleRequest,
    listenHandlers(req, res) {
      void handleRequest(req, res).then((handled) => {
        if (!handled) {
          applySecurityHeaders(res);
          sendJson(res, 404, { error: 'not_found', message: '接口不存在' });
        }
      });
    },
    listen(port: number) {
      return createServer((req, res) => {
        void handleRequest(req, res).then((handled) => {
          if (!handled) {
            applySecurityHeaders(res);
            sendJson(res, 404, { error: 'not_found', message: '接口不存在' });
          }
        });
      }).listen(port, '127.0.0.1');
    },
  };
}

export function sendJson(res: ServerResponse, status: number, data: unknown): void {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(data));
}

function redirect(res: ServerResponse, location: string): void {
  res.writeHead(302, { Location: location, 'Cache-Control': 'no-store' });
  res.end();
}

function normalizeBasePath(basePath: string): string {
  const trimmed = basePath.trim().replace(/\/+$/, '');
  if (!trimmed || trimmed === '/') return '';
  return trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
}

function stripBasePath(pathname: string, basePath: string): string {
  if (basePath && (pathname === basePath || pathname.startsWith(`${basePath}/`))) {
    return pathname.slice(basePath.length) || '/';
  }
  return pathname;
}

function isShellPath(pathname: string): boolean {
  return (
    pathname.startsWith('/shell/') ||
    pathname === '/sso/embedded/exchange' ||
    pathname === '/sso/session' ||
    pathname === '/oidc/backchannel-logout'
  );
}

function cookieValue(header: string | undefined, name: string): string {
  const found = (header || '')
    .split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${name}=`));
  if (!found) return '';
  try {
    return decodeURIComponent(found.slice(name.length + 1));
  } catch {
    return '';
  }
}

async function readRawBody(req: IncomingMessage, maxBytes: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.from(chunk);
    total += buf.length;
    if (total > maxBytes) {
      throw shellError(413, 'payload_too_large', '请求体超过允许大小');
    }
    chunks.push(buf);
  }
  return Buffer.concat(chunks);
}

async function readJson(req: IncomingMessage, maxBytes: number): Promise<Record<string, unknown>> {
  const raw = await readRawBody(req, maxBytes);
  if (raw.length === 0) return {};
  try {
    const parsed = JSON.parse(raw.toString('utf8')) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('JSON 根必须是对象');
    }
    return parsed as Record<string, unknown>;
  } catch {
    throw shellError(400, 'invalid_json', '请求体必须是合法 JSON 对象');
  }
}

async function readLogoutToken(req: IncomingMessage, maxBytes: number): Promise<string> {
  const raw = await readRawBody(req, maxBytes);
  if (raw.length === 0) return '';
  const text = raw.toString('utf8').trim();
  const contentType = String(req.headers['content-type'] || '').toLowerCase();
  if (contentType.includes('application/x-www-form-urlencoded') || text.startsWith('logout_token=')) {
    const params = new URLSearchParams(text);
    return params.get('logout_token') || '';
  }
  try {
    const parsed = JSON.parse(text) as Record<string, unknown>;
    return typeof parsed.logout_token === 'string' ? parsed.logout_token : '';
  } catch {
    throw shellError(
      400,
      'invalid_logout_request',
      'Back-Channel Logout 须使用 application/x-www-form-urlencoded 提交 logout_token',
    );
  }
}
