export interface ShellMenu {
  key: string;
  label: string;
  permission: string;
  parentKey?: string;
  icon?: string;
  path?: string;
  sort?: number;
  visible?: boolean;
  builtIn?: boolean;
}

export interface ShellUser {
  id: string;
  tenantId: string;
  tenantName?: string;
  businessUserId: string;
  username: string;
  displayName: string;
  status: 'ACTIVE' | 'DISABLED';
  tenantAdmin: boolean;
  roleCodes: string[];
}

export interface ShellHostSession {
  active: boolean;
  createdAt: number;
  lastActivity: number;
  expiresAt: number;
  absoluteDeadline: number;
}

export interface ShellTenantSettings {
  tenantId: string;
  systemName: string;
  systemSubtitle: string;
  logoType: 'text' | 'preset' | 'url';
  logoValue: string;
  copyright: string;
  watermarkEnabled: boolean;
  announcement: string;
  announcementType: 'info' | 'warning' | 'success';
  defaultPrimaryColor: string;
  defaultThemeMode: 'light' | 'dark';
  defaultNavMode: 'top' | 'side' | 'mix';
  updatedAt: number;
}

export interface ShellSession {
  authenticated: boolean;
  embedded: boolean;
  csrfToken?: string;
  hostSession: ShellHostSession | null;
  tenantName?: string;
  user: ShellUser;
  menus: ShellMenu[];
  permissions: string[];
  settings?: ShellTenantSettings;
}

/** 从浏览器 Cookie 读取 Double-Submit CSRF 令牌（供写请求自动附带 X-CSRF-TOKEN）。 */
export function readCsrfCookie(): string {
  if (typeof document === 'undefined') return '';
  const found = (document.cookie || '')
    .split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith('mg_csrf='));
  if (!found) return '';
  try {
    return decodeURIComponent(found.slice('mg_csrf='.length));
  } catch {
    return '';
  }
}

export class ShellSessionError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/** 壳的前端只访问壳会话接口。业务接口与跨应用调用均由应用后端代理封装。 */
export async function loadShellSession(
  basePath: string,
  options?: { recheck?: boolean },
): Promise<ShellSession> {
  const normalizedBase = basePath.replace(/\/+$/, '');
  const query = options?.recheck ? '?recheck=1' : '';
  const response = await fetch(`${normalizedBase}/shell/session${query}`, {
    credentials: 'include',
    cache: 'no-store',
  });
  if (response.ok) {
    return response.json() as Promise<ShellSession>;
  }
  const payload = (await response.json().catch(() => ({}))) as { error?: string; message?: string };
  if (response.status === 401) {
    throw new ShellSessionError(401, payload.error || 'session_expired', payload.message || '会话已失效，请重新打开应用');
  }
  if (response.status === 403) {
    throw new ShellSessionError(403, payload.error || 'forbidden', payload.message || '当前账户无权访问此应用');
  }
  if (response.status === 503) {
    throw new ShellSessionError(
      503,
      payload.error || 'service_unavailable',
      payload.message || 'MetaOS 身份校验服务暂不可用，请稍后重试',
    );
  }
  throw new ShellSessionError(response.status, payload.error || 'session_load_failed', payload.message || '加载会话失败');
}

/** 应用本地退出：只撤销本应用会话，不结束 MetaOS 宿主会话。 */
export async function logoutShell(basePath: string): Promise<void> {
  const normalizedBase = basePath.replace(/\/+$/, '');
  const csrf = readCsrfCookie();
  await fetch(`${normalizedBase}/shell/logout`, {
    method: 'POST',
    credentials: 'include',
    cache: 'no-store',
    headers: csrf ? { 'X-CSRF-TOKEN': csrf } : undefined,
  });
}
