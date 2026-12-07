import { and, asc, desc, eq, ilike, isNull, lte, or, sql } from 'drizzle-orm';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { Pool } from 'pg';
import type {
  AuditRecord,
  DictItem,
  DictType,
  Menu,
  OidcLoginTransaction,
  PageResult,
  Role,
  Session,
  TenantSettings,
  User,
} from '../types.ts';
import {
  shellAudits,
  shellDictItems,
  shellDictTypes,
  shellEphemeralStates,
  shellJtiRecords,
  shellRoles,
  shellSchema,
  shellSessions,
  shellTenantMenus,
  shellTenantSettings,
  shellUsers,
} from './schema.ts';

/** 统一异步存储契约：支持零配置内存模式与 Drizzle PostgreSQL 生产模式无缝切换。 */
export interface ShellRepository {
  // Users
  findUserById(userId: string): Promise<User | undefined>;
  findUserByIdentity(issuer: string, tenantId: string, subjectId: string): Promise<User | undefined>;
  listUsers(tenantId: string, filter?: { keyword?: string; status?: User['status'] }): Promise<User[]>;
  saveUser(user: User): Promise<void>;

  // Roles
  findRole(tenantId: string, code: string): Promise<Role | undefined>;
  listRoles(tenantId: string): Promise<Role[]>;
  saveRole(role: Role): Promise<void>;
  deleteRole(tenantId: string, code: string): Promise<boolean>;

  // Tenant Menus
  listTenantMenus(tenantId: string): Promise<Menu[]>;
  saveTenantMenu(tenantId: string, menu: Menu): Promise<void>;
  deleteTenantMenu(tenantId: string, key: string): Promise<boolean>;
  clearTenantMenus(tenantId: string): Promise<void>;

  // Tenant Settings
  getTenantSettings(tenantId: string): Promise<TenantSettings | undefined>;
  saveTenantSettings(settings: TenantSettings): Promise<void>;
  deleteTenantSettings(tenantId: string): Promise<void>;

  // Dict Types
  findDictType(tenantId: string, code: string): Promise<DictType | undefined>;
  listDictTypes(tenantId: string, keyword?: string): Promise<DictType[]>;
  saveDictType(dictType: DictType): Promise<void>;
  deleteDictType(tenantId: string, code: string): Promise<boolean>;

  // Dict Items
  findDictItemById(tenantId: string, id: string): Promise<DictItem | undefined>;
  listDictItems(tenantId: string, dictCode: string, activeOnly?: boolean): Promise<DictItem[]>;
  saveDictItem(item: DictItem): Promise<void>;
  deleteDictItem(tenantId: string, id: string): Promise<boolean>;
  deleteDictItemsByCode(tenantId: string, dictCode: string): Promise<void>;

  // Audits
  appendAudit(record: AuditRecord): Promise<void>;
  listAudits(
    tenantId: string,
    query?: { keyword?: string; action?: string; pageNum?: number; pageSize?: number },
  ): Promise<PageResult<AuditRecord>>;

  // Sessions
  findSessionById(sessionId: string): Promise<Session | undefined>;
  saveSession(session: Session): Promise<void>;
  listActiveSessions(tenantId: string): Promise<Session[]>;
  revokeSessionById(sessionId: string, revokedAt: number): Promise<boolean>;
  revokeSessionsByUser(userId: string, revokedAt: number): Promise<string[]>;
  revokeSessionsByMetaosSid(metaosSid: string, revokedAt: number): Promise<string[]>;

  // JTI replay guards
  hasLogoutJti(jti: string, now?: number): Promise<boolean>;
  recordLogoutJti(jti: string, expiresAtMs: number): Promise<void>;
  claimRuntimeJti(jti: string, expiresAtMs: number, now?: number): Promise<boolean>;

  // OIDC one-time transactions & logout states
  saveOidcTransaction(tx: OidcLoginTransaction): Promise<void>;
  consumeOidcTransaction(state: string, now?: number): Promise<OidcLoginTransaction | null>;
  saveLogoutState(state: string, expiresAtMs: number): Promise<void>;
  consumeLogoutState(state: string, now?: number): Promise<boolean>;
}

/** 零依赖内存仓储实现：用于本地快速开发与单元测试。 */
export class MemoryShellRepository implements ShellRepository {
  readonly users = new Map<string, User>();
  readonly roles = new Map<string, Role>();
  readonly tenantMenus = new Map<string, Map<string, Menu>>();
  readonly tenantSettings = new Map<string, TenantSettings>();
  readonly dictTypes = new Map<string, DictType>();
  readonly dictItems = new Map<string, DictItem>();
  readonly audits: AuditRecord[] = [];
  readonly sessions = new Map<string, Session>();
  private readonly logoutJtis = new Map<string, number>();
  private readonly runtimeJtis = new Map<string, number>();
  private readonly oidcTxs = new Map<string, OidcLoginTransaction>();
  private readonly logoutStates = new Map<string, number>();

  private key2(a: string, b: string): string {
    return `${a}\u0000${b}`;
  }

  async findUserById(userId: string): Promise<User | undefined> {
    const user = this.users.get(userId);
    return user ? { ...user, roleCodes: [...user.roleCodes] } : undefined;
  }

  async findUserByIdentity(issuer: string, tenantId: string, subjectId: string): Promise<User | undefined> {
    for (const user of this.users.values()) {
      if (user.issuer === issuer && user.tenantId === tenantId && user.subjectId === subjectId) {
        return { ...user, roleCodes: [...user.roleCodes] };
      }
    }
    return undefined;
  }

  async listUsers(tenantId: string, filter?: { keyword?: string; status?: User['status'] }): Promise<User[]> {
    const kw = (filter?.keyword || '').trim().toLowerCase();
    return [...this.users.values()]
      .filter((u) => u.tenantId === tenantId)
      .filter((u) => (!filter?.status ? true : u.status === filter.status))
      .filter((u) => (!kw ? true : u.username.toLowerCase().includes(kw) || u.displayName.toLowerCase().includes(kw)))
      .map((u) => ({ ...u, roleCodes: [...u.roleCodes] }));
  }

  async saveUser(user: User): Promise<void> {
    this.users.set(user.id, { ...user, roleCodes: [...user.roleCodes] });
  }

  async findRole(tenantId: string, code: string): Promise<Role | undefined> {
    const role = this.roles.get(this.key2(tenantId, code));
    return role ? { ...role, permissionCodes: [...role.permissionCodes] } : undefined;
  }

  async listRoles(tenantId: string): Promise<Role[]> {
    return [...this.roles.values()]
      .filter((r) => r.tenantId === tenantId)
      .map((r) => ({ ...r, permissionCodes: [...r.permissionCodes] }));
  }

  async saveRole(role: Role): Promise<void> {
    this.roles.set(this.key2(role.tenantId, role.code), {
      ...role,
      permissionCodes: [...role.permissionCodes],
    });
  }

  async deleteRole(tenantId: string, code: string): Promise<boolean> {
    return this.roles.delete(this.key2(tenantId, code));
  }

  async listTenantMenus(tenantId: string): Promise<Menu[]> {
    const map = this.tenantMenus.get(tenantId);
    if (!map) return [];
    return [...map.values()]
      .sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0))
      .map((m) => ({ ...m }));
  }

  async saveTenantMenu(tenantId: string, menu: Menu): Promise<void> {
    let map = this.tenantMenus.get(tenantId);
    if (!map) {
      map = new Map<string, Menu>();
      this.tenantMenus.set(tenantId, map);
    }
    map.set(menu.key, { ...menu });
  }

  async deleteTenantMenu(tenantId: string, key: string): Promise<boolean> {
    return this.tenantMenus.get(tenantId)?.delete(key) ?? false;
  }

  async clearTenantMenus(tenantId: string): Promise<void> {
    this.tenantMenus.delete(tenantId);
  }

  async getTenantSettings(tenantId: string): Promise<TenantSettings | undefined> {
    const found = this.tenantSettings.get(tenantId);
    return found ? { ...found } : undefined;
  }

  async saveTenantSettings(settings: TenantSettings): Promise<void> {
    this.tenantSettings.set(settings.tenantId, { ...settings });
  }

  async deleteTenantSettings(tenantId: string): Promise<void> {
    this.tenantSettings.delete(tenantId);
  }

  async findDictType(tenantId: string, code: string): Promise<DictType | undefined> {
    const found = this.dictTypes.get(this.key2(tenantId, code));
    return found ? { ...found } : undefined;
  }

  async listDictTypes(tenantId: string, keyword?: string): Promise<DictType[]> {
    const kw = (keyword || '').trim().toLowerCase();
    return [...this.dictTypes.values()]
      .filter((d) => d.tenantId === tenantId)
      .filter((d) => (!kw ? true : d.code.toLowerCase().includes(kw) || d.name.toLowerCase().includes(kw)))
      .sort((a, b) => a.createdAt - b.createdAt)
      .map((d) => ({ ...d }));
  }

  async saveDictType(dictType: DictType): Promise<void> {
    this.dictTypes.set(this.key2(dictType.tenantId, dictType.code), { ...dictType });
  }

  async deleteDictType(tenantId: string, code: string): Promise<boolean> {
    return this.dictTypes.delete(this.key2(tenantId, code));
  }

  async findDictItemById(tenantId: string, id: string): Promise<DictItem | undefined> {
    const item = this.dictItems.get(id);
    if (!item || item.tenantId !== tenantId) return undefined;
    return { ...item };
  }

  async listDictItems(tenantId: string, dictCode: string, activeOnly = false): Promise<DictItem[]> {
    return [...this.dictItems.values()]
      .filter((item) => item.tenantId === tenantId && item.dictCode === dictCode)
      .filter((item) => (!activeOnly ? true : item.status === 'ACTIVE'))
      .sort((a, b) => a.sort - b.sort || a.createdAt - b.createdAt)
      .map((item) => ({ ...item }));
  }

  async saveDictItem(item: DictItem): Promise<void> {
    this.dictItems.set(item.id, { ...item });
  }

  async deleteDictItem(tenantId: string, id: string): Promise<boolean> {
    const item = this.dictItems.get(id);
    if (!item || item.tenantId !== tenantId) return false;
    return this.dictItems.delete(id);
  }

  async deleteDictItemsByCode(tenantId: string, dictCode: string): Promise<void> {
    for (const [id, item] of this.dictItems.entries()) {
      if (item.tenantId === tenantId && item.dictCode === dictCode) {
        this.dictItems.delete(id);
      }
    }
  }

  async appendAudit(record: AuditRecord): Promise<void> {
    this.audits.push({ ...record });
  }

  async listAudits(
    tenantId: string,
    query?: { keyword?: string; action?: string; pageNum?: number; pageSize?: number },
  ): Promise<PageResult<AuditRecord>> {
    const kw = (query?.keyword || '').trim().toLowerCase();
    const action = (query?.action || '').trim();
    const pageNum = Math.max(1, query?.pageNum ?? 1);
    const pageSize = Math.min(100, Math.max(1, query?.pageSize ?? 20));

    const filtered = this.audits
      .filter((r) => r.tenantId === tenantId)
      .filter((r) => (!action ? true : r.action === action))
      .filter((r) =>
        !kw
          ? true
          : r.action.toLowerCase().includes(kw) ||
            r.target.toLowerCase().includes(kw) ||
            r.operatorName.toLowerCase().includes(kw) ||
            r.detail.toLowerCase().includes(kw),
      )
      .sort((a, b) => b.at - a.at);

    const start = (pageNum - 1) * pageSize;
    return {
      items: filtered.slice(start, start + pageSize).map((r) => ({ ...r })),
      total: filtered.length,
      pageNum,
      pageSize,
    };
  }

  async findSessionById(sessionId: string): Promise<Session | undefined> {
    const session = this.sessions.get(sessionId);
    return session ? { ...session } : undefined;
  }

  async saveSession(session: Session): Promise<void> {
    this.sessions.set(session.id, { ...session });
  }

  async listActiveSessions(tenantId: string): Promise<Session[]> {
    return [...this.sessions.values()]
      .filter((s) => s.tenantId === tenantId && !s.revokedAt)
      .sort((a, b) => b.createdAt - a.createdAt)
      .map((s) => ({ ...s }));
  }

  async revokeSessionById(sessionId: string, revokedAt: number): Promise<boolean> {
    const session = this.sessions.get(sessionId);
    if (!session || session.revokedAt) return false;
    session.revokedAt = revokedAt;
    session.delegationGrant = null;
    session.userAccessToken = null;
    session.refreshToken = null;
    return true;
  }

  async revokeSessionsByUser(userId: string, revokedAt: number): Promise<string[]> {
    const ids: string[] = [];
    for (const session of this.sessions.values()) {
      if (session.userId === userId && !session.revokedAt) {
        session.revokedAt = revokedAt;
        session.delegationGrant = null;
        session.userAccessToken = null;
        session.refreshToken = null;
        ids.push(session.id);
      }
    }
    return ids;
  }

  async revokeSessionsByMetaosSid(metaosSid: string, revokedAt: number): Promise<string[]> {
    const ids: string[] = [];
    for (const session of this.sessions.values()) {
      if (session.metaosSid === metaosSid && !session.revokedAt) {
        session.revokedAt = revokedAt;
        session.delegationGrant = null;
        session.userAccessToken = null;
        session.refreshToken = null;
        ids.push(session.id);
      }
    }
    return ids;
  }

  async hasLogoutJti(jti: string, now = Date.now()): Promise<boolean> {
    this.pruneMap(this.logoutJtis, now);
    return this.logoutJtis.has(jti);
  }

  async recordLogoutJti(jti: string, expiresAtMs: number): Promise<void> {
    this.logoutJtis.set(jti, expiresAtMs);
  }

  async claimRuntimeJti(jti: string, expiresAtMs: number, now = Date.now()): Promise<boolean> {
    this.pruneMap(this.runtimeJtis, now);
    if (this.runtimeJtis.has(jti)) return false;
    this.runtimeJtis.set(jti, Math.max(expiresAtMs, now + 60_000));
    return true;
  }

  async saveOidcTransaction(tx: OidcLoginTransaction): Promise<void> {
    this.oidcTxs.set(tx.state, { ...tx });
  }

  async consumeOidcTransaction(state: string, now = Date.now()): Promise<OidcLoginTransaction | null> {
    const tx = this.oidcTxs.get(state);
    this.oidcTxs.delete(state);
    if (!tx || tx.expiresAt <= now) return null;
    return { ...tx };
  }

  async saveLogoutState(state: string, expiresAtMs: number): Promise<void> {
    this.logoutStates.set(state, expiresAtMs);
  }

  async consumeLogoutState(state: string, now = Date.now()): Promise<boolean> {
    const exp = this.logoutStates.get(state);
    this.logoutStates.delete(state);
    return typeof exp === 'number' && exp > now;
  }

  private pruneMap(map: Map<string, number>, now: number): void {
    for (const [k, exp] of map.entries()) {
      if (exp <= now) map.delete(k);
    }
  }
}

export type DrizzleShellDb = NodePgDatabase<typeof shellSchema>;

/**
 * Drizzle ORM + PostgreSQL 生产仓储实现。
 * 所有业务查询强制带 tenant_id 条件，jti 防重放通过 ON CONFLICT DO NOTHING 保证多实例原子性。
 */
export class DrizzleShellRepository implements ShellRepository {
  readonly db: DrizzleShellDb;

  constructor(db: DrizzleShellDb) {
    this.db = db;
  }

  async findUserById(userId: string): Promise<User | undefined> {
    const rows = await this.db.select().from(shellUsers).where(eq(shellUsers.id, userId)).limit(1);
    return rows[0];
  }

  async findUserByIdentity(issuer: string, tenantId: string, subjectId: string): Promise<User | undefined> {
    const rows = await this.db
      .select()
      .from(shellUsers)
      .where(
        and(eq(shellUsers.issuer, issuer), eq(shellUsers.tenantId, tenantId), eq(shellUsers.subjectId, subjectId)),
      )
      .limit(1);
    return rows[0];
  }

  async listUsers(tenantId: string, filter?: { keyword?: string; status?: User['status'] }): Promise<User[]> {
    const conditions = [eq(shellUsers.tenantId, tenantId)];
    if (filter?.status) conditions.push(eq(shellUsers.status, filter.status));
    const kw = (filter?.keyword || '').trim();
    if (kw) {
      const pattern = `%${kw}%`;
      conditions.push(or(ilike(shellUsers.username, pattern), ilike(shellUsers.displayName, pattern))!);
    }
    return this.db
      .select()
      .from(shellUsers)
      .where(and(...conditions))
      .orderBy(asc(shellUsers.createdAt));
  }

  async saveUser(user: User): Promise<void> {
    const now = Date.now();
    await this.db
      .insert(shellUsers)
      .values({
        id: user.id,
        issuer: user.issuer,
        tenantId: user.tenantId,
        subjectId: user.subjectId,
        businessUserId: user.businessUserId,
        username: user.username,
        displayName: user.displayName,
        status: user.status,
        tenantAdmin: user.tenantAdmin,
        roleCodes: user.roleCodes,
        createdAt: user.createdAt ?? now,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: shellUsers.id,
        set: {
          username: user.username,
          displayName: user.displayName,
          status: user.status,
          tenantAdmin: user.tenantAdmin,
          roleCodes: user.roleCodes,
          updatedAt: now,
        },
      });
  }

  async findRole(tenantId: string, code: string): Promise<Role | undefined> {
    const rows = await this.db
      .select()
      .from(shellRoles)
      .where(and(eq(shellRoles.tenantId, tenantId), eq(shellRoles.code, code)))
      .limit(1);
    return rows[0];
  }

  async listRoles(tenantId: string): Promise<Role[]> {
    return this.db
      .select()
      .from(shellRoles)
      .where(eq(shellRoles.tenantId, tenantId))
      .orderBy(desc(shellRoles.builtIn), asc(shellRoles.createdAt));
  }

  async saveRole(role: Role): Promise<void> {
    const now = Date.now();
    await this.db
      .insert(shellRoles)
      .values({
        tenantId: role.tenantId,
        code: role.code,
        name: role.name,
        description: role.description,
        builtIn: role.builtIn,
        permissionCodes: role.permissionCodes,
        createdAt: role.createdAt ?? now,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [shellRoles.tenantId, shellRoles.code],
        set: {
          name: role.name,
          description: role.description,
          permissionCodes: role.permissionCodes,
          updatedAt: now,
        },
      });
  }

  async deleteRole(tenantId: string, code: string): Promise<boolean> {
    const deleted = await this.db
      .delete(shellRoles)
      .where(and(eq(shellRoles.tenantId, tenantId), eq(shellRoles.code, code)))
      .returning({ code: shellRoles.code });
    return deleted.length > 0;
  }

  async listTenantMenus(tenantId: string): Promise<Menu[]> {
    const rows = await this.db
      .select()
      .from(shellTenantMenus)
      .where(eq(shellTenantMenus.tenantId, tenantId))
      .orderBy(asc(shellTenantMenus.sort));
    return rows.map((row) => ({
      key: row.key,
      label: row.label,
      permission: row.permission,
      parentKey: row.parentKey || undefined,
      icon: row.icon || undefined,
      path: row.path || undefined,
      sort: row.sort,
      visible: row.visible,
      builtIn: row.builtIn,
    }));
  }

  async saveTenantMenu(tenantId: string, menu: Menu): Promise<void> {
    const now = Date.now();
    await this.db
      .insert(shellTenantMenus)
      .values({
        tenantId,
        key: menu.key,
        label: menu.label,
        permission: menu.permission,
        parentKey: menu.parentKey ?? null,
        icon: menu.icon ?? '',
        path: menu.path ?? '',
        sort: menu.sort ?? 0,
        visible: menu.visible !== false,
        builtIn: Boolean(menu.builtIn),
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [shellTenantMenus.tenantId, shellTenantMenus.key],
        set: {
          label: menu.label,
          permission: menu.permission,
          parentKey: menu.parentKey ?? null,
          icon: menu.icon ?? '',
          path: menu.path ?? '',
          sort: menu.sort ?? 0,
          visible: menu.visible !== false,
          updatedAt: now,
        },
      });
  }

  async deleteTenantMenu(tenantId: string, key: string): Promise<boolean> {
    const deleted = await this.db
      .delete(shellTenantMenus)
      .where(and(eq(shellTenantMenus.tenantId, tenantId), eq(shellTenantMenus.key, key)))
      .returning({ key: shellTenantMenus.key });
    return deleted.length > 0;
  }

  async clearTenantMenus(tenantId: string): Promise<void> {
    await this.db.delete(shellTenantMenus).where(eq(shellTenantMenus.tenantId, tenantId));
  }

  async getTenantSettings(tenantId: string): Promise<TenantSettings | undefined> {
    const rows = await this.db
      .select()
      .from(shellTenantSettings)
      .where(eq(shellTenantSettings.tenantId, tenantId))
      .limit(1);
    return rows[0];
  }

  async saveTenantSettings(settings: TenantSettings): Promise<void> {
    await this.db
      .insert(shellTenantSettings)
      .values(settings)
      .onConflictDoUpdate({
        target: shellTenantSettings.tenantId,
        set: {
          systemName: settings.systemName,
          systemSubtitle: settings.systemSubtitle,
          logoType: settings.logoType,
          logoValue: settings.logoValue,
          copyright: settings.copyright,
          watermarkEnabled: settings.watermarkEnabled,
          announcement: settings.announcement,
          announcementType: settings.announcementType,
          defaultPrimaryColor: settings.defaultPrimaryColor,
          defaultThemeMode: settings.defaultThemeMode,
          defaultNavMode: settings.defaultNavMode,
          updatedAt: settings.updatedAt,
        },
      });
  }

  async deleteTenantSettings(tenantId: string): Promise<void> {
    await this.db.delete(shellTenantSettings).where(eq(shellTenantSettings.tenantId, tenantId));
  }

  async findDictType(tenantId: string, code: string): Promise<DictType | undefined> {
    const rows = await this.db
      .select()
      .from(shellDictTypes)
      .where(and(eq(shellDictTypes.tenantId, tenantId), eq(shellDictTypes.code, code)))
      .limit(1);
    return rows[0];
  }

  async listDictTypes(tenantId: string, keyword?: string): Promise<DictType[]> {
    const conditions = [eq(shellDictTypes.tenantId, tenantId)];
    const kw = (keyword || '').trim();
    if (kw) {
      const pattern = `%${kw}%`;
      conditions.push(or(ilike(shellDictTypes.code, pattern), ilike(shellDictTypes.name, pattern))!);
    }
    return this.db
      .select()
      .from(shellDictTypes)
      .where(and(...conditions))
      .orderBy(asc(shellDictTypes.createdAt));
  }

  async saveDictType(dictType: DictType): Promise<void> {
    await this.db
      .insert(shellDictTypes)
      .values(dictType)
      .onConflictDoUpdate({
        target: [shellDictTypes.tenantId, shellDictTypes.code],
        set: {
          name: dictType.name,
          status: dictType.status,
          remark: dictType.remark,
          updatedAt: dictType.updatedAt,
        },
      });
  }

  async deleteDictType(tenantId: string, code: string): Promise<boolean> {
    const deleted = await this.db
      .delete(shellDictTypes)
      .where(and(eq(shellDictTypes.tenantId, tenantId), eq(shellDictTypes.code, code)))
      .returning({ id: shellDictTypes.id });
    return deleted.length > 0;
  }

  async findDictItemById(tenantId: string, id: string): Promise<DictItem | undefined> {
    const rows = await this.db
      .select()
      .from(shellDictItems)
      .where(and(eq(shellDictItems.tenantId, tenantId), eq(shellDictItems.id, id)))
      .limit(1);
    return rows[0];
  }

  async listDictItems(tenantId: string, dictCode: string, activeOnly = false): Promise<DictItem[]> {
    const conditions = [eq(shellDictItems.tenantId, tenantId), eq(shellDictItems.dictCode, dictCode)];
    if (activeOnly) conditions.push(eq(shellDictItems.status, 'ACTIVE'));
    return this.db
      .select()
      .from(shellDictItems)
      .where(and(...conditions))
      .orderBy(asc(shellDictItems.sort), asc(shellDictItems.createdAt));
  }

  async saveDictItem(item: DictItem): Promise<void> {
    await this.db
      .insert(shellDictItems)
      .values(item)
      .onConflictDoUpdate({
        target: shellDictItems.id,
        set: {
          label: item.label,
          value: item.value,
          sort: item.sort,
          tagColor: item.tagColor,
          status: item.status,
          remark: item.remark,
          updatedAt: item.updatedAt,
        },
      });
  }

  async deleteDictItem(tenantId: string, id: string): Promise<boolean> {
    const deleted = await this.db
      .delete(shellDictItems)
      .where(and(eq(shellDictItems.tenantId, tenantId), eq(shellDictItems.id, id)))
      .returning({ id: shellDictItems.id });
    return deleted.length > 0;
  }

  async deleteDictItemsByCode(tenantId: string, dictCode: string): Promise<void> {
    await this.db
      .delete(shellDictItems)
      .where(and(eq(shellDictItems.tenantId, tenantId), eq(shellDictItems.dictCode, dictCode)));
  }

  async appendAudit(record: AuditRecord): Promise<void> {
    await this.db.insert(shellAudits).values(record);
  }

  async listAudits(
    tenantId: string,
    query?: { keyword?: string; action?: string; pageNum?: number; pageSize?: number },
  ): Promise<PageResult<AuditRecord>> {
    const pageNum = Math.max(1, query?.pageNum ?? 1);
    const pageSize = Math.min(100, Math.max(1, query?.pageSize ?? 20));
    const conditions = [eq(shellAudits.tenantId, tenantId)];
    if (query?.action?.trim()) conditions.push(eq(shellAudits.action, query.action.trim()));
    const kw = (query?.keyword || '').trim();
    if (kw) {
      const pattern = `%${kw}%`;
      conditions.push(
        or(
          ilike(shellAudits.action, pattern),
          ilike(shellAudits.target, pattern),
          ilike(shellAudits.operatorName, pattern),
          ilike(shellAudits.detail, pattern),
        )!,
      );
    }

    const whereExpr = and(...conditions);
    const [countRow] = await this.db
      .select({ count: sql<number>`count(*)::int` })
      .from(shellAudits)
      .where(whereExpr);
    const items = await this.db
      .select()
      .from(shellAudits)
      .where(whereExpr)
      .orderBy(desc(shellAudits.at))
      .limit(pageSize)
      .offset((pageNum - 1) * pageSize);

    return {
      items,
      total: countRow?.count ?? 0,
      pageNum,
      pageSize,
    };
  }

  async findSessionById(sessionId: string): Promise<Session | undefined> {
    const rows = await this.db.select().from(shellSessions).where(eq(shellSessions.id, sessionId)).limit(1);
    return rows[0];
  }

  async saveSession(session: Session): Promise<void> {
    await this.db
      .insert(shellSessions)
      .values(session)
      .onConflictDoUpdate({
        target: shellSessions.id,
        set: {
          delegationGrant: session.delegationGrant,
          userAccessToken: session.userAccessToken,
          userAccessTokenExpiresAt: session.userAccessTokenExpiresAt,
          refreshToken: session.refreshToken,
          idToken: session.idToken,
          hostSession: session.hostSession,
          sessionPolicy: session.sessionPolicy,
          lastRecheckedAt: session.lastRecheckedAt,
          revokedAt: session.revokedAt,
        },
      });
  }

  async listActiveSessions(tenantId: string): Promise<Session[]> {
    return this.db
      .select()
      .from(shellSessions)
      .where(and(eq(shellSessions.tenantId, tenantId), isNull(shellSessions.revokedAt)))
      .orderBy(desc(shellSessions.createdAt));
  }

  async revokeSessionById(sessionId: string, revokedAt: number): Promise<boolean> {
    const updated = await this.db
      .update(shellSessions)
      .set({ revokedAt, delegationGrant: null, userAccessToken: null, refreshToken: null })
      .where(and(eq(shellSessions.id, sessionId), isNull(shellSessions.revokedAt)))
      .returning({ id: shellSessions.id });
    return updated.length > 0;
  }

  async revokeSessionsByUser(userId: string, revokedAt: number): Promise<string[]> {
    const rows = await this.db
      .update(shellSessions)
      .set({ revokedAt, delegationGrant: null, userAccessToken: null, refreshToken: null })
      .where(and(eq(shellSessions.userId, userId), isNull(shellSessions.revokedAt)))
      .returning({ id: shellSessions.id });
    return rows.map((r) => r.id);
  }

  async revokeSessionsByMetaosSid(metaosSid: string, revokedAt: number): Promise<string[]> {
    const rows = await this.db
      .update(shellSessions)
      .set({ revokedAt, delegationGrant: null, userAccessToken: null, refreshToken: null })
      .where(and(eq(shellSessions.metaosSid, metaosSid), isNull(shellSessions.revokedAt)))
      .returning({ id: shellSessions.id });
    return rows.map((r) => r.id);
  }

  async hasLogoutJti(jti: string, now = Date.now()): Promise<boolean> {
    await this.db
      .delete(shellJtiRecords)
      .where(and(eq(shellJtiRecords.kind, 'logout'), lte(shellJtiRecords.expiresAt, now)));
    const rows = await this.db
      .select({ jti: shellJtiRecords.jti })
      .from(shellJtiRecords)
      .where(and(eq(shellJtiRecords.kind, 'logout'), eq(shellJtiRecords.jti, jti)))
      .limit(1);
    return rows.length > 0;
  }

  async recordLogoutJti(jti: string, expiresAtMs: number): Promise<void> {
    await this.db
      .insert(shellJtiRecords)
      .values({ kind: 'logout', jti, expiresAt: expiresAtMs })
      .onConflictDoNothing();
  }

  async claimRuntimeJti(jti: string, expiresAtMs: number, now = Date.now()): Promise<boolean> {
    await this.db
      .delete(shellJtiRecords)
      .where(and(eq(shellJtiRecords.kind, 'runtime'), lte(shellJtiRecords.expiresAt, now)));
    const inserted = await this.db
      .insert(shellJtiRecords)
      .values({ kind: 'runtime', jti, expiresAt: Math.max(expiresAtMs, now + 60_000) })
      .onConflictDoNothing()
      .returning({ jti: shellJtiRecords.jti });
    return inserted.length > 0;
  }

  async saveOidcTransaction(tx: OidcLoginTransaction): Promise<void> {
    await this.db
      .insert(shellEphemeralStates)
      .values({
        kind: 'oidc_tx',
        state: tx.state,
        payload: tx as unknown as Record<string, unknown>,
        expiresAt: tx.expiresAt,
      })
      .onConflictDoUpdate({
        target: [shellEphemeralStates.kind, shellEphemeralStates.state],
        set: { payload: tx as unknown as Record<string, unknown>, expiresAt: tx.expiresAt },
      });
  }

  async consumeOidcTransaction(state: string, now = Date.now()): Promise<OidcLoginTransaction | null> {
    const deleted = await this.db
      .delete(shellEphemeralStates)
      .where(and(eq(shellEphemeralStates.kind, 'oidc_tx'), eq(shellEphemeralStates.state, state)))
      .returning();
    const row = deleted[0];
    if (!row || row.expiresAt <= now) return null;
    return row.payload as unknown as OidcLoginTransaction;
  }

  async saveLogoutState(state: string, expiresAtMs: number): Promise<void> {
    await this.db
      .insert(shellEphemeralStates)
      .values({ kind: 'logout_state', state, payload: {}, expiresAt: expiresAtMs })
      .onConflictDoUpdate({
        target: [shellEphemeralStates.kind, shellEphemeralStates.state],
        set: { expiresAt: expiresAtMs },
      });
  }

  async consumeLogoutState(state: string, now = Date.now()): Promise<boolean> {
    const deleted = await this.db
      .delete(shellEphemeralStates)
      .where(and(eq(shellEphemeralStates.kind, 'logout_state'), eq(shellEphemeralStates.state, state)))
      .returning({ expiresAt: shellEphemeralStates.expiresAt });
    const row = deleted[0];
    return Boolean(row && row.expiresAt > now);
  }
}

/** 从 pg Pool 快速创建 DrizzleShellRepository（用于接入 PostgreSQL）。 */
export function createDrizzleRepository(pool: Pool): DrizzleShellRepository {
  return new DrizzleShellRepository(drizzle(pool, { schema: shellSchema }));
}
