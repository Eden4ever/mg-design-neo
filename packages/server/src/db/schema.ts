import {
  bigint,
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import type { HostSession, SessionPolicy } from '../types.ts';

/** 租户本地账户表：按 (issuer, tenant_id, subject_id) 唯一绑定 MetaOS 主体。 */
export const shellUsers = pgTable(
  'shell_users',
  {
    id: text('id').primaryKey(),
    issuer: text('issuer').notNull(),
    tenantId: text('tenant_id').notNull(),
    subjectId: text('subject_id').notNull(),
    businessUserId: text('business_user_id').notNull(),
    username: text('username').notNull(),
    displayName: text('display_name').notNull(),
    status: text('status').$type<'ACTIVE' | 'DISABLED'>().notNull().default('ACTIVE'),
    tenantAdmin: boolean('tenant_admin').notNull().default(false),
    roleCodes: jsonb('role_codes').$type<string[]>().notNull().default([]),
    createdAt: bigint('created_at', { mode: 'number' }).notNull(),
    updatedAt: bigint('updated_at', { mode: 'number' }).notNull(),
  },
  (table) => [
    uniqueIndex('shell_users_identity_uidx').on(table.issuer, table.tenantId, table.subjectId),
    index('shell_users_tenant_idx').on(table.tenantId),
  ],
);

/** 租户角色表：内置 tenant-admin / member 及租户管理员自定义角色。 */
export const shellRoles = pgTable(
  'shell_roles',
  {
    tenantId: text('tenant_id').notNull(),
    code: text('code').notNull(),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    builtIn: boolean('built_in').notNull().default(false),
    permissionCodes: jsonb('permission_codes').$type<string[]>().notNull().default([]),
    createdAt: bigint('created_at', { mode: 'number' }).notNull(),
    updatedAt: bigint('updated_at', { mode: 'number' }).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.tenantId, table.code] }),
    index('shell_roles_tenant_idx').on(table.tenantId),
  ],
);

/** 数据字典类型表（按租户隔离）。 */
export const shellDictTypes = pgTable(
  'shell_dict_types',
  {
    id: text('id').primaryKey(),
    tenantId: text('tenant_id').notNull(),
    code: text('code').notNull(),
    name: text('name').notNull(),
    status: text('status').$type<'ACTIVE' | 'DISABLED'>().notNull().default('ACTIVE'),
    remark: text('remark').notNull().default(''),
    createdAt: bigint('created_at', { mode: 'number' }).notNull(),
    updatedAt: bigint('updated_at', { mode: 'number' }).notNull(),
  },
  (table) => [
    uniqueIndex('shell_dict_types_tenant_code_uidx').on(table.tenantId, table.code),
    index('shell_dict_types_tenant_idx').on(table.tenantId),
  ],
);

/** 数据字典项表（按租户与 dict_code 隔离）。 */
export const shellDictItems = pgTable(
  'shell_dict_items',
  {
    id: text('id').primaryKey(),
    tenantId: text('tenant_id').notNull(),
    dictCode: text('dict_code').notNull(),
    label: text('label').notNull(),
    value: text('value').notNull(),
    sort: integer('sort').notNull().default(0),
    tagColor: text('tag_color').notNull().default('default'),
    status: text('status').$type<'ACTIVE' | 'DISABLED'>().notNull().default('ACTIVE'),
    remark: text('remark').notNull().default(''),
    createdAt: bigint('created_at', { mode: 'number' }).notNull(),
    updatedAt: bigint('updated_at', { mode: 'number' }).notNull(),
  },
  (table) => [
    uniqueIndex('shell_dict_items_tenant_dict_val_uidx').on(table.tenantId, table.dictCode, table.value),
    index('shell_dict_items_tenant_dict_idx').on(table.tenantId, table.dictCode),
  ],
);

/** 操作审计日志表（按租户隔离）。 */
export const shellAudits = pgTable(
  'shell_audits',
  {
    id: text('id').primaryKey(),
    tenantId: text('tenant_id').notNull(),
    operator: text('operator').notNull(),
    operatorName: text('operator_name').notNull().default(''),
    action: text('action').notNull(),
    target: text('target').notNull(),
    detail: text('detail').notNull().default(''),
    at: bigint('at', { mode: 'number' }).notNull(),
  },
  (table) => [index('shell_audits_tenant_at_idx').on(table.tenantId, table.at)],
);

/** 服务端会话表：保存宿主 SID、delegation_grant 及 OIDC 令牌，永不下发浏览器。 */
export const shellSessions = pgTable(
  'shell_sessions',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').notNull(),
    tenantId: text('tenant_id').notNull(),
    embedded: boolean('embedded').notNull().default(false),
    metaosSid: text('metaos_sid'),
    delegationGrant: text('delegation_grant'),
    userAccessToken: text('user_access_token'),
    userAccessTokenExpiresAt: bigint('user_access_token_expires_at', { mode: 'number' }),
    refreshToken: text('refresh_token'),
    idToken: text('id_token'),
    hostSession: jsonb('host_session').$type<HostSession | null>(),
    sessionPolicy: jsonb('session_policy').$type<SessionPolicy | null>(),
    lastRecheckedAt: bigint('last_rechecked_at', { mode: 'number' }),
    createdAt: bigint('created_at', { mode: 'number' }).notNull(),
    revokedAt: bigint('revoked_at', { mode: 'number' }),
  },
  (table) => [
    index('shell_sessions_user_idx').on(table.userId),
    index('shell_sessions_metaos_sid_idx').on(table.metaosSid),
  ],
);

/** Back-Channel Logout 与 Runtime X-MetaOS-Identity 的原子 jti 防重放表。 */
export const shellJtiRecords = pgTable(
  'shell_jti_records',
  {
    kind: text('kind').$type<'logout' | 'runtime'>().notNull(),
    jti: text('jti').notNull(),
    expiresAt: bigint('expires_at', { mode: 'number' }).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.kind, table.jti] }),
    index('shell_jti_records_exp_idx').on(table.expiresAt),
  ],
);

/** 一次性 OIDC 登录事务与退出 state 存储表。 */
export const shellEphemeralStates = pgTable(
  'shell_ephemeral_states',
  {
    kind: text('kind').$type<'oidc_tx' | 'logout_state'>().notNull(),
    state: text('state').notNull(),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull().default({}),
    expiresAt: bigint('expires_at', { mode: 'number' }).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.kind, table.state] }),
    index('shell_ephemeral_states_exp_idx').on(table.expiresAt),
  ],
);

/** 租户级菜单配置表：覆盖或扩展应用声明菜单（标签、图标、排序、显隐、自定义菜单）。 */
export const shellTenantMenus = pgTable(
  'shell_tenant_menus',
  {
    tenantId: text('tenant_id').notNull(),
    key: text('key').notNull(),
    label: text('label').notNull(),
    permission: text('permission').notNull(),
    parentKey: text('parent_key'),
    icon: text('icon').notNull().default(''),
    path: text('path').notNull().default(''),
    sort: integer('sort').notNull().default(0),
    visible: boolean('visible').notNull().default(true),
    builtIn: boolean('built_in').notNull().default(false),
    updatedAt: bigint('updated_at', { mode: 'number' }).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.tenantId, table.key] }),
    index('shell_tenant_menus_tenant_idx').on(table.tenantId),
  ],
);

/** 租户级系统配置表：品牌名称、图标、水印、公告、版权及默认主题/导航。 */
export const shellTenantSettings = pgTable('shell_tenant_settings', {
  tenantId: text('tenant_id').primaryKey(),
  systemName: text('system_name').notNull(),
  systemSubtitle: text('system_subtitle').notNull().default(''),
  logoType: text('logo_type').$type<'text' | 'preset' | 'url'>().notNull().default('text'),
  logoValue: text('logo_value').notNull().default(''),
  copyright: text('copyright').notNull().default(''),
  watermarkEnabled: boolean('watermark_enabled').notNull().default(false),
  announcement: text('announcement').notNull().default(''),
  announcementType: text('announcement_type').$type<'info' | 'warning' | 'success'>().notNull().default('info'),
  defaultPrimaryColor: text('default_primary_color').notNull().default('#0052d9'),
  defaultThemeMode: text('default_theme_mode').$type<'light' | 'dark'>().notNull().default('light'),
  defaultNavMode: text('default_nav_mode').$type<'top' | 'side' | 'mix'>().notNull().default('top'),
  updatedAt: bigint('updated_at', { mode: 'number' }).notNull(),
});

export const shellSchema = {
  shellUsers,
  shellRoles,
  shellTenantMenus,
  shellTenantSettings,
  shellDictTypes,
  shellDictItems,
  shellAudits,
  shellSessions,
  shellJtiRecords,
  shellEphemeralStates,
};
