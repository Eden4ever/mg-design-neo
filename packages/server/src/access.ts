import type {
  AuditRecord,
  Identity,
  Menu,
  OnlineSessionView,
  PageResult,
  PermissionDefinition,
  Role,
  Session,
  User,
} from './types.ts';
import { computeBusinessUserId, shellError } from './types.ts';
import { ShellStore } from './store.ts';

const TENANT_ADMIN = 'tenant-admin';
const MEMBER = 'member';

/** 租户、角色、菜单、权限与审计服务。所有读写严格按 tenantId 隔离，底层基于异步 ShellRepository。 */
export class AccessService {
  private readonly store: ShellStore;

  constructor(store: ShellStore) {
    this.store = store;
  }

  /** 入口角色校验通过后建立本地账户（按 issuer + tenantId + subjectId 识别）。租户首位用户自动成为管理员。 */
  async admit(identity: Identity): Promise<User> {
    const entryRole = this.store.manifest.entryRole;
    const allowed = !entryRole || entryRole === '*' || identity.applicationRoleCodes.includes(entryRole);
    if (!allowed) throw shellError(403, 'entry_denied', '没有本应用入口角色');

    const existing = await this.store.repo.findUserByIdentity(identity.issuer, identity.tenantId, identity.subjectId);
    if (existing) {
      if (existing.status !== 'ACTIVE') throw shellError(403, 'account_disabled', '账户已停用');
      existing.username = identity.username;
      if (identity.displayName) existing.displayName = identity.displayName;
      existing.updatedAt = Date.now();
      await this.store.repo.saveUser(existing);
      return existing;
    }

    const tenantUsers = await this.store.repo.listUsers(identity.tenantId);
    const tenantAdmin = tenantUsers.length === 0;
    const now = Date.now();
    const user: User = {
      id: this.store.nextId('user'),
      issuer: identity.issuer,
      tenantId: identity.tenantId,
      subjectId: identity.subjectId,
      businessUserId: computeBusinessUserId(identity.issuer, identity.tenantId, identity.subjectId),
      username: identity.username,
      displayName: identity.displayName || identity.username,
      status: 'ACTIVE',
      tenantAdmin,
      roleCodes: tenantAdmin ? [TENANT_ADMIN] : [MEMBER],
      createdAt: now,
      updatedAt: now,
    };
    await this.store.repo.saveUser(user);
    await this.ensureBuiltInRoles(identity.tenantId);
    await this.writeAudit(
      identity.tenantId,
      user.id,
      user.displayName,
      tenantAdmin ? 'bootstrap-tenant-admin' : 'admit-user',
      user.id,
      tenantAdmin ? '首位入驻用户自动初始化为租户管理员' : '新用户通过入口角色准入',
    );
    return user;
  }

  async usersIn(tenantId: string, filter?: { keyword?: string; status?: User['status'] }): Promise<User[]> {
    return this.store.repo.listUsers(tenantId, filter);
  }

  async rolesIn(tenantId: string): Promise<Role[]> {
    await this.ensureBuiltInRoles(tenantId);
    return this.store.repo.listRoles(tenantId);
  }

  /** 返回当前应用声明的全部权限定义（含壳内置系统管理权限），供前端角色权限树渲染。 */
  permissionsCatalog(): PermissionDefinition[] {
    return this.store.permissions.map((p) => ({ ...p }));
  }

  async auditsIn(
    tenantId: string,
    query?: { keyword?: string; action?: string; pageNum?: number; pageSize?: number },
  ): Promise<PageResult<AuditRecord>> {
    return this.store.repo.listAudits(tenantId, query);
  }

  async permissionsOf(user: User): Promise<string[]> {
    if (user.tenantAdmin) return [...this.store.permissionCodes];
    await this.ensureBuiltInRoles(user.tenantId);
    const codes = new Set<string>();
    for (const roleCode of user.roleCodes) {
      const role = await this.store.repo.findRole(user.tenantId, roleCode);
      role?.permissionCodes.forEach((code) => codes.add(code));
    }
    return [...codes];
  }

  async menusOf(user: User): Promise<Menu[]> {
    const [allowedList, overrides] = await Promise.all([
      this.permissionsOf(user),
      this.store.repo.listTenantMenus(user.tenantId),
    ]);
    const allowed = new Set(allowedList);
    const merged = new Map<string, Menu>();
    for (const base of this.store.menus) merged.set(base.key, { ...base, builtIn: true });
    for (const item of overrides) {
      const base = merged.get(item.key);
      merged.set(item.key, { ...(base || {}), ...item, builtIn: base ? true : Boolean(item.builtIn) });
    }
    const all = [...merged.values()].sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0));
    const permitted = all.filter((menu) => menu.visible !== false && allowed.has(menu.permission));
    const hasChildInAll = new Set(all.filter((m) => m.parentKey).map((m) => m.parentKey!));
    const hasVisibleChild = new Set(permitted.filter((m) => m.parentKey).map((m) => m.parentKey!));
    return permitted.filter((menu) => (!menu.parentKey && hasChildInAll.has(menu.key) ? hasVisibleChild.has(menu.key) : true));
  }

  /** 编辑租户内用户展示名称（不改动 MetaOS 不可变主体标识）。 */
  async updateUser(actor: User, targetUserId: string, input: { displayName: string }): Promise<User> {
    this.requireTenantAdmin(actor);
    const displayName = input.displayName.trim();
    if (!displayName || displayName.length > 60) {
      throw shellError(400, 'invalid_display_name', '展示名称不能为空且不超过 60 字符');
    }
    const target = await this.userInTenant(actor.tenantId, targetUserId);
    target.displayName = displayName;
    target.updatedAt = Date.now();
    await this.store.repo.saveUser(target);
    await this.recordAudit(actor, 'update-user', target.username, `更新显示名称为 ${displayName}`);
    return target;
  }

  /** 强制下线：吊销该用户所有活跃本地会话（不停用账户）。 */
  async forceLogoutUser(actor: User, targetUserId: string): Promise<void> {
    this.requireTenantAdmin(actor);
    const target = await this.userInTenant(actor.tenantId, targetUserId);
    await this.store.repo.revokeSessionsByUser(target.id, Date.now());
    await this.recordAudit(actor, 'force-logout', target.username, '管理员强制下线并吊销所有活跃会话');
  }

  /** 查看租户内用户完整权限与可见菜单详情。 */
  async userDetail(actor: User, targetUserId: string): Promise<{ user: User; permissions: string[]; menus: Menu[] }> {
    this.requireTenantAdmin(actor);
    const target = await this.userInTenant(actor.tenantId, targetUserId);
    const [permissions, menus] = await Promise.all([this.permissionsOf(target), this.menusOf(target)]);
    return { user: target, permissions, menus };
  }

  /** 查看当前租户所有活跃在线会话（脱敏，绝不返回凭据）。 */
  async listOnlineSessions(actor: User, currentSessionId: string): Promise<OnlineSessionView[]> {
    this.requireTenantAdmin(actor);
    const [sessions, users] = await Promise.all([
      this.store.repo.listActiveSessions(actor.tenantId),
      this.store.repo.listUsers(actor.tenantId),
    ]);
    const userMap = new Map(users.map((u) => [u.id, u]));
    return sessions.map((s) => {
      const owner = userMap.get(s.userId);
      return {
        id: s.id,
        userId: s.userId,
        username: owner?.username || s.userId,
        displayName: owner?.displayName || owner?.username || s.userId,
        tenantId: s.tenantId,
        embedded: s.embedded,
        createdAt: s.createdAt,
        lastRecheckedAt: s.lastRecheckedAt,
        hostSessionExpiresAt: s.hostSession?.expiresAt ?? null,
        isCurrent: s.id === currentSessionId,
      };
    });
  }

  /** 按会话 ID 单独踢出本租户内的一条在线会话。 */
  async kickSession(actor: User, targetSessionId: string): Promise<void> {
    this.requireTenantAdmin(actor);
    const session = await this.store.repo.findSessionById(targetSessionId);
    if (!session || session.tenantId !== actor.tenantId || session.revokedAt) {
      throw shellError(404, 'session_not_found', '在线会话不存在或已失效');
    }
    await this.store.repo.revokeSessionById(targetSessionId, Date.now());
    await this.recordAudit(actor, 'kick-session', targetSessionId.slice(0, 12), `踢出用户会话 (${session.userId})`);
  }

  async requirePermission(session: Session, user: User, permission: string): Promise<void> {
    this.assertSameTenant(session, user);
    const perms = await this.permissionsOf(user);
    if (!perms.includes(permission)) {
      throw shellError(403, 'permission_denied', `缺少权限 ${permission}`);
    }
  }

  requireTenantAdmin(actor: User): void {
    if (!actor.tenantAdmin) throw shellError(403, 'tenant_admin_required', '需要租户管理员');
  }

  /** 租户管理员在本租户内转授或收回管理员身份，确保至少保留一名活跃租户管理员。 */
  async setTenantAdmin(actor: User, targetUserId: string, enabled: boolean): Promise<User> {
    this.requireTenantAdmin(actor);
    const target = await this.userInTenant(actor.tenantId, targetUserId);
    if (!enabled && target.tenantAdmin) {
      await this.assertHasAnotherActiveAdmin(actor.tenantId, target.id);
    }
    target.tenantAdmin = enabled;
    target.roleCodes = enabled
      ? [...new Set([...target.roleCodes, TENANT_ADMIN])]
      : target.roleCodes.filter((code) => code !== TENANT_ADMIN);
    if (!enabled && target.roleCodes.length === 0) target.roleCodes = [MEMBER];
    target.updatedAt = Date.now();
    await this.store.repo.saveUser(target);
    await this.recordAudit(
      actor,
      enabled ? 'grant-tenant-admin' : 'revoke-tenant-admin',
      target.username,
      `${enabled ? '授予' : '收回'}租户管理员 (${target.id})`,
    );
    return target;
  }

  /** 启用或停用本租户账户；不允许停用租户内最后一名活跃管理员。 */
  async setUserStatus(actor: User, targetUserId: string, status: User['status']): Promise<User> {
    this.requireTenantAdmin(actor);
    const target = await this.userInTenant(actor.tenantId, targetUserId);
    if (status !== 'ACTIVE' && target.tenantAdmin) {
      await this.assertHasAnotherActiveAdmin(actor.tenantId, target.id);
    }
    target.status = status;
    target.updatedAt = Date.now();
    await this.store.repo.saveUser(target);
    if (status !== 'ACTIVE') {
      await this.store.repo.revokeSessionsByUser(target.id, Date.now());
    }
    await this.recordAudit(actor, `set-status:${status}`, target.username, `调整账户状态为 ${status}`);
    return target;
  }

  /** 批量设置用户业务角色（保留 tenant-admin 身份由专用接口管理）。 */
  async setUserRoles(actor: User, targetUserId: string, roleCodes: string[]): Promise<User> {
    this.requireTenantAdmin(actor);
    await this.ensureBuiltInRoles(actor.tenantId);
    const target = await this.userInTenant(actor.tenantId, targetUserId);

    const cleaned: string[] = [];
    for (const raw of roleCodes) {
      const code = raw.trim();
      if (!code || code === TENANT_ADMIN) continue;
      const role = await this.store.repo.findRole(actor.tenantId, code);
      if (!role) throw shellError(404, 'role_not_found', `角色不存在: ${code}`);
      cleaned.push(code);
    }

    const next = new Set(cleaned);
    if (target.tenantAdmin) next.add(TENANT_ADMIN);
    if (next.size === 0) next.add(MEMBER);

    target.roleCodes = [...next];
    target.updatedAt = Date.now();
    await this.store.repo.saveUser(target);
    await this.recordAudit(actor, 'set-user-roles', target.username, `角色更新为 [${target.roleCodes.join(', ')}]`);
    return target;
  }

  async createRole(
    actor: User,
    input: { code: string; name: string; description?: string; permissionCodes: string[] },
  ): Promise<Role> {
    this.requireTenantAdmin(actor);
    await this.ensureBuiltInRoles(actor.tenantId);
    const code = input.code.trim();
    const name = input.name.trim();
    if (!code || !name) throw shellError(400, 'invalid_role', '角色编码与名称不能为空');
    if (code === TENANT_ADMIN || code === MEMBER) throw shellError(409, 'reserved_role', '不能覆盖内置角色');
    const validatedPerms = this.validateAssignablePermissions(input.permissionCodes);

    const existing = await this.store.repo.findRole(actor.tenantId, code);
    if (existing) throw shellError(409, 'role_exists', '角色编码已存在');

    const now = Date.now();
    const role: Role = {
      tenantId: actor.tenantId,
      code,
      name,
      description: (input.description || '').trim(),
      builtIn: false,
      permissionCodes: validatedPerms,
      createdAt: now,
      updatedAt: now,
    };
    await this.store.repo.saveRole(role);
    await this.recordAudit(actor, 'create-role', code, `创建角色 ${name}（${validatedPerms.length} 项权限）`);
    return role;
  }

  async updateRole(
    actor: User,
    code: string,
    input: { name?: string; description?: string; permissionCodes?: string[] },
  ): Promise<Role> {
    this.requireTenantAdmin(actor);
    await this.ensureBuiltInRoles(actor.tenantId);
    if (code === TENANT_ADMIN) {
      throw shellError(400, 'builtin_admin_immutable', '内置租户管理员角色权限不可修改');
    }
    const existing = await this.store.repo.findRole(actor.tenantId, code);
    if (!existing) throw shellError(404, 'role_not_found', '角色不存在');

    if (input.name !== undefined) {
      const nextName = input.name.trim();
      if (!nextName) throw shellError(400, 'invalid_role', '角色名称不能为空');
      existing.name = nextName;
    }
    if (input.description !== undefined) {
      existing.description = input.description.trim();
    }
    if (input.permissionCodes !== undefined) {
      existing.permissionCodes = this.validateAssignablePermissions(input.permissionCodes);
    }
    existing.updatedAt = Date.now();
    await this.store.repo.saveRole(existing);
    await this.recordAudit(actor, 'update-role', code, `更新角色 ${existing.name}`);
    return existing;
  }

  async deleteRole(actor: User, code: string): Promise<void> {
    this.requireTenantAdmin(actor);
    await this.ensureBuiltInRoles(actor.tenantId);
    const existing = await this.store.repo.findRole(actor.tenantId, code);
    if (!existing) throw shellError(404, 'role_not_found', '角色不存在');
    if (existing.builtIn) throw shellError(400, 'builtin_role_protected', '内置角色不允许删除');

    await this.store.repo.deleteRole(actor.tenantId, code);
    // 清理本租户下仍挂载该角色的用户
    const users = await this.store.repo.listUsers(actor.tenantId);
    for (const user of users) {
      if (user.roleCodes.includes(code)) {
        user.roleCodes = user.roleCodes.filter((item) => item !== code);
        if (user.roleCodes.length === 0) user.roleCodes = [MEMBER];
        user.updatedAt = Date.now();
        await this.store.repo.saveUser(user);
      }
    }
    await this.recordAudit(actor, 'delete-role', code, `删除角色 ${existing.name}`);
  }

  async assignRole(actor: User, targetUserId: string, roleCode: string): Promise<User> {
    this.requireTenantAdmin(actor);
    await this.ensureBuiltInRoles(actor.tenantId);
    if (roleCode === TENANT_ADMIN) throw shellError(400, 'use_admin_api', '租户管理员通过专用操作转授');
    const role = await this.store.repo.findRole(actor.tenantId, roleCode);
    if (!role) throw shellError(404, 'role_not_found', '角色不存在');

    const target = await this.userInTenant(actor.tenantId, targetUserId);
    target.roleCodes = [...new Set([...target.roleCodes, roleCode])];
    target.updatedAt = Date.now();
    await this.store.repo.saveUser(target);
    await this.recordAudit(actor, 'assign-role', `${target.username}:${roleCode}`, `分配角色 ${role.name}`);
    return target;
  }

  async removeRole(actor: User, targetUserId: string, roleCode: string): Promise<User> {
    this.requireTenantAdmin(actor);
    if (roleCode === TENANT_ADMIN) throw shellError(400, 'use_admin_api', '租户管理员通过专用操作收回');
    const target = await this.userInTenant(actor.tenantId, targetUserId);
    target.roleCodes = target.roleCodes.filter((code) => code !== roleCode);
    if (target.roleCodes.length === 0) target.roleCodes = [MEMBER];
    target.updatedAt = Date.now();
    await this.store.repo.saveUser(target);
    await this.recordAudit(actor, 'remove-role', `${target.username}:${roleCode}`, `移除角色 ${roleCode}`);
    return target;
  }

  async recordAudit(actor: User, action: string, target: string, detail = ''): Promise<void> {
    await this.writeAudit(actor.tenantId, actor.id, actor.displayName, action, target, detail);
  }

  private validateAssignablePermissions(permissionCodes: string[]): string[] {
    const deduped = [...new Set(permissionCodes)];
    for (const perm of deduped) {
      if (!this.store.permissionCodes.has(perm)) {
        throw shellError(400, 'unknown_permission', `未知权限 ${perm}`);
      }
      if (perm.startsWith('system:')) {
        throw shellError(400, 'system_permission_restricted', '系统菜单权限仅限租户管理员');
      }
    }
    return deduped;
  }

  private async assertHasAnotherActiveAdmin(tenantId: string, excludingUserId: string): Promise<void> {
    const users = await this.store.repo.listUsers(tenantId);
    const others = users.filter(
      (user) => user.id !== excludingUserId && user.status === 'ACTIVE' && user.tenantAdmin,
    );
    if (others.length === 0) {
      throw shellError(409, 'last_tenant_admin', '不能移除或停用租户最后一名活跃管理员');
    }
  }

  private async userInTenant(tenantId: string, userId: string): Promise<User> {
    const user = await this.store.repo.findUserById(userId);
    if (!user || user.tenantId !== tenantId) throw shellError(404, 'user_not_found', '用户不存在');
    return user;
  }

  private assertSameTenant(session: Session, user: User): void {
    if (session.tenantId !== user.tenantId || session.userId !== user.id) {
      throw shellError(403, 'tenant_mismatch', '会话与账户租户不一致');
    }
  }

  private async ensureBuiltInRoles(tenantId: string): Promise<void> {
    const all = [...this.store.permissionCodes];
    const configuredMemberPerms = this.store.manifest.defaultMemberPermissions;
    const memberPerms = configuredMemberPerms
      ? configuredMemberPerms.filter((code) => this.store.permissionCodes.has(code) && !code.startsWith('system:'))
      : all.filter((code) => !code.startsWith('system:'));
    const now = Date.now();
    const defaults: Role[] = [
      {
        tenantId,
        code: TENANT_ADMIN,
        name: '租户管理员',
        description: '拥有本租户全部系统与业务权限',
        builtIn: true,
        permissionCodes: all,
        createdAt: now,
        updatedAt: now,
      },
      {
        tenantId,
        code: MEMBER,
        name: '普通成员',
        description: '默认成员角色，拥有基础业务权限',
        builtIn: true,
        permissionCodes: memberPerms,
        createdAt: now,
        updatedAt: now,
      },
    ];
    for (const role of defaults) {
      const existing = await this.store.repo.findRole(tenantId, role.code);
      if (!existing) await this.store.repo.saveRole(role);
    }
  }

  private async writeAudit(
    tenantId: string,
    operator: string,
    operatorName: string,
    action: string,
    target: string,
    detail: string,
  ): Promise<void> {
    await this.store.repo.appendAudit({
      id: this.store.nextId('audit'),
      tenantId,
      operator,
      operatorName,
      action,
      target,
      detail,
      at: Date.now(),
    });
  }
}
