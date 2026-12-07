import { createHash } from 'node:crypto';

/** 一个应用的声明。MetaOS 应用角色只作为入口，菜单和权限由壳执行。 */
export interface AppManifest {
  appId: string;
  title: string;
  basePath: string;
  entryRole: string;
  permissions: Array<{ code: string; name: string; group?: string }>;
  menus: Array<{ key: string; label: string; permission: string; parentKey?: string }>;
  /** 是否自动注入壳内置“系统管理”权限与菜单（用户、角色、字典、审计日志），默认 true。 */
  includeSystemMenus?: boolean;
  /** 可选：内置「普通成员 (member)」角色默认拥有的业务权限码；未传时默认授予全部非 system: 权限。 */
  defaultMemberPermissions?: string[];
}

export interface PermissionDefinition {
  code: string;
  name: string;
  group: string;
}

/** 窗口启动消费与运行期复核返回的宿主会话时间窗口（毫秒时间戳）。 */
export interface HostSession {
  active: boolean;
  createdAt: number;
  lastActivity: number;
  expiresAt: number;
  absoluteDeadline: number;
}

export interface SessionPolicy {
  idleMinutes: number;
  maxHours: number;
}

export interface Identity {
  issuer: string;
  tenantId: string;
  tenantName?: string;
  subjectId: string;
  username: string;
  displayName?: string;
  metaosSid: string | null;
  embedded: boolean;
  applicationRoleCodes: string[];
  activeOrganizationId?: string | null;
}

export interface User {
  id: string;
  issuer: string;
  tenantId: string;
  subjectId: string;
  businessUserId: string;
  username: string;
  displayName: string;
  status: 'ACTIVE' | 'DISABLED';
  tenantAdmin: boolean;
  roleCodes: string[];
  createdAt?: number;
  updatedAt?: number;
}

export interface Role {
  tenantId: string;
  code: string;
  name: string;
  description: string;
  builtIn: boolean;
  permissionCodes: string[];
  createdAt?: number;
  updatedAt?: number;
}

export interface Menu {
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

/** 租户级系统配置（系统名称、图标、水印、公告、版权及新成员默认外观）。 */
export interface TenantSettings {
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

export interface DictType {
  id: string;
  tenantId: string;
  code: string;
  name: string;
  status: 'ACTIVE' | 'DISABLED';
  remark: string;
  createdAt: number;
  updatedAt: number;
}

export interface DictItem {
  id: string;
  tenantId: string;
  dictCode: string;
  label: string;
  value: string;
  sort: number;
  tagColor: string;
  status: 'ACTIVE' | 'DISABLED';
  remark: string;
  createdAt: number;
  updatedAt: number;
}

/** 服务端会话。一切 MetaOS Token 与 delegationGrant 仅保留在服务端。 */
export interface Session {
  id: string;
  userId: string;
  tenantId: string;
  embedded: boolean;
  metaosSid: string | null;
  delegationGrant: string | null;
  userAccessToken: string | null;
  userAccessTokenExpiresAt: number | null;
  refreshToken: string | null;
  idToken: string | null;
  hostSession: HostSession | null;
  sessionPolicy: SessionPolicy | null;
  lastRecheckedAt: number | null;
  createdAt: number;
  revokedAt: number | null;
}

export interface OidcLoginTransaction {
  state: string;
  nonce: string;
  codeVerifier: string;
  redirectUri: string;
  expiresAt: number;
}

export interface AuditRecord {
  id: string;
  tenantId: string;
  operator: string;
  operatorName: string;
  action: string;
  target: string;
  detail: string;
  at: number;
}

export interface PageResult<T> {
  items: T[];
  total: number;
  pageNum: number;
  pageSize: number;
}

/** 面向租户管理员展示的在线会话脱敏视图（绝不包含任何 Token 或 delegationGrant）。 */
export interface OnlineSessionView {
  id: string;
  userId: string;
  username: string;
  displayName: string;
  tenantId: string;
  embedded: boolean;
  createdAt: number;
  lastRecheckedAt: number | null;
  hostSessionExpiresAt: number | null;
  isCurrent: boolean;
}

export type DirectoryResource = 'users' | 'organizations' | 'contacts';

export interface DirectoryQuery {
  resource: DirectoryResource;
  id?: string;
  keyword?: string;
  pageNum?: number;
  pageSize?: number;
}

export interface DirectoryUser {
  id: string;
  username: string;
  name: string;
  org_id?: string;
  active_org_id?: string;
  enabled: boolean;
}

export interface DirectoryOrganization {
  id: string;
  parent_id?: string;
  code?: string;
  name?: string;
  display_name?: string;
}

export interface DirectoryContact {
  id: string;
  name: string;
  email?: string;
}

export interface DirectoryPage<T> {
  items: T[];
  total: number;
  pageNum: number;
  pageSize: number;
}

export interface RuntimeCallInput {
  targetApplication: string;
  method: string;
  path: string;
  query?: Record<string, string | number | boolean | undefined>;
  body?: unknown;
  headers?: Record<string, string>;
}

export interface RuntimeCallResult<T = unknown> {
  status: number;
  headers: Record<string, string>;
  data: T;
}

/** 目标应用（/integration/metaos/**）验签 X-MetaOS-Identity 后建立的请求级用户身份。 */
export interface RuntimeIdentityClaims {
  issuer: string;
  oidcIssuer: string;
  tenantId: string;
  subjectId: string;
  businessUserId: string;
  username: string;
  displayName: string;
  actorType: 'USER';
  applicationRoleCodes: string[];
  jti: string;
  method: string;
  path: string;
}

export interface ShellError extends Error {
  status: number;
  code: string;
  stage?: string;
  upstreamStatus?: number;
  traceId?: string;
}

export function shellError(
  status: number,
  code: string,
  message: string,
  extra?: { stage?: string; upstreamStatus?: number; traceId?: string },
): ShellError {
  const error = new Error(message) as ShellError;
  error.status = status;
  error.code = code;
  if (extra?.stage) error.stage = extra.stage;
  if (extra?.upstreamStatus !== undefined) error.upstreamStatus = extra.upstreamStatus;
  if (extra?.traceId) error.traceId = extra.traceId;
  return error;
}

/**
 * MetaOS 统一复合业务用户标识：SHA256(MetaOS OIDC issuer):tenantId:subjectId。
 * 注意：必须使用 OIDC issuer，不可用 Runtime 断言 issuer（metaos-runtime）替代。
 */
export function computeBusinessUserId(oidcIssuer: string, tenantId: string, subjectId: string): string {
  const normalizedIssuer = oidcIssuer.replace(/\/+$/, '');
  const hash = createHash('sha256').update(normalizedIssuer).digest('hex');
  return `${hash}:${tenantId}:${subjectId}`;
}
