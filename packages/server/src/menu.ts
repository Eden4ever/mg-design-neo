import type { Menu, User } from './types.ts';
import { shellError } from './types.ts';
import type { ShellStore } from './store.ts';
import type { AccessService } from './access.ts';

const LOCKED_VISIBLE_MENUS = new Set(['system', 'system:menus', 'system:users']);

/**
 * 租户级菜单管理服务：
 * - 以 AppManifest + 壳内置系统菜单为基线，叠加各租户在 shell_tenant_menus 中的覆盖与自定义扩展
 * - 支持重命名、调整排序、切换图标、控制显隐、新增/删除自定义菜单与一键恢复默认
 */
export class MenuService {
  private readonly store: ShellStore;
  private readonly access: AccessService;

  constructor(store: ShellStore, access: AccessService) {
    this.store = store;
    this.access = access;
  }

  /** 返回该租户完整菜单列表（含隐藏项），按 sort 升序排列。 */
  async listAll(tenantId: string): Promise<Menu[]> {
    const overrides = await this.store.repo.listTenantMenus(tenantId);
    const merged = new Map<string, Menu>();
    for (const base of this.store.menus) {
      merged.set(base.key, { ...base, builtIn: true });
    }
    for (const item of overrides) {
      const base = merged.get(item.key);
      merged.set(item.key, {
        ...(base || {}),
        ...item,
        builtIn: base ? true : Boolean(item.builtIn),
      });
    }
    return [...merged.values()].sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0));
  }

  /** 返回当前用户有权限且可见的菜单列表（自动过滤无可见子项的空父目录）。 */
  async visibleForUser(user: User): Promise<Menu[]> {
    const [all, perms] = await Promise.all([this.listAll(user.tenantId), this.access.permissionsOf(user)]);
    const allowed = new Set(perms);
    const permitted = all.filter((menu) => menu.visible !== false && allowed.has(menu.permission));
    const hasChildInAll = new Set(all.filter((m) => m.parentKey).map((m) => m.parentKey!));
    const hasVisibleChild = new Set(permitted.filter((m) => m.parentKey).map((m) => m.parentKey!));

    return permitted.filter((menu) => {
      if (!menu.parentKey && hasChildInAll.has(menu.key)) {
        return hasVisibleChild.has(menu.key);
      }
      return true;
    });
  }

  async create(
    actor: User,
    input: {
      key: string;
      label: string;
      permission: string;
      parentKey?: string;
      icon?: string;
      path?: string;
      sort?: number;
      visible?: boolean;
    },
  ): Promise<Menu> {
    this.access.requireTenantAdmin(actor);
    const key = input.key.trim();
    const label = input.label.trim();
    const permission = input.permission.trim();
    const parentKey = input.parentKey?.trim() || undefined;
    if (!key || !label || !permission) {
      throw shellError(400, 'invalid_menu', '菜单标识、名称与绑定权限不能为空');
    }
    if (!/^[a-z0-9:_-]+$/i.test(key)) {
      throw shellError(400, 'invalid_menu_key', '菜单标识仅允许字母、数字、冒号、下划线和连字符');
    }
    if (!this.store.permissionCodes.has(permission)) {
      throw shellError(400, 'unknown_permission', `未知权限 ${permission}`);
    }

    const existingList = await this.listAll(actor.tenantId);
    if (existingList.some((m) => m.key === key)) {
      throw shellError(409, 'menu_exists', `菜单标识已存在: ${key}`);
    }
    if (parentKey) {
      const parent = existingList.find((m) => m.key === parentKey);
      if (!parent) throw shellError(404, 'parent_menu_not_found', `父级菜单不存在: ${parentKey}`);
      if (parent.parentKey) throw shellError(400, 'menu_depth_exceeded', '当前导航最多支持两级菜单');
    }

    const menu: Menu = {
      key,
      label,
      permission,
      parentKey,
      icon: input.icon?.trim() || undefined,
      path: input.path?.trim() || undefined,
      sort: Number.isFinite(input.sort) ? Number(input.sort) : (existingList.length + 1) * 10,
      visible: input.visible !== false,
      builtIn: false,
    };
    await this.store.repo.saveTenantMenu(actor.tenantId, menu);
    await this.access.recordAudit(actor, 'create-menu', key, `新增菜单 ${label}`);
    return menu;
  }

  async update(
    actor: User,
    key: string,
    input: {
      label?: string;
      permission?: string;
      parentKey?: string | null;
      icon?: string;
      path?: string;
      sort?: number;
      visible?: boolean;
    },
  ): Promise<Menu> {
    this.access.requireTenantAdmin(actor);
    const all = await this.listAll(actor.tenantId);
    const existing = all.find((m) => m.key === key);
    if (!existing) throw shellError(404, 'menu_not_found', '菜单不存在');

    if (input.visible === false && LOCKED_VISIBLE_MENUS.has(key)) {
      throw shellError(400, 'core_menu_protected', '核心系统管理菜单不允许隐藏，避免无法恢复');
    }

    const nextLabel = input.label !== undefined ? input.label.trim() : existing.label;
    if (!nextLabel) throw shellError(400, 'invalid_menu', '菜单名称不能为空');

    const nextPermission = input.permission !== undefined ? input.permission.trim() : existing.permission;
    if (!this.store.permissionCodes.has(nextPermission)) {
      throw shellError(400, 'unknown_permission', `未知权限 ${nextPermission}`);
    }

    let nextParent = existing.parentKey;
    if (input.parentKey !== undefined) {
      const cleanedParent = input.parentKey?.trim() || undefined;
      if (cleanedParent === key) throw shellError(400, 'invalid_parent', '菜单不能设为自身的父级');
      if (cleanedParent) {
        const parent = all.find((m) => m.key === cleanedParent);
        if (!parent) throw shellError(404, 'parent_menu_not_found', `父级菜单不存在: ${cleanedParent}`);
        if (parent.parentKey) throw shellError(400, 'menu_depth_exceeded', '当前导航最多支持两级菜单');
      }
      nextParent = cleanedParent;
    }

    const updated: Menu = {
      ...existing,
      label: nextLabel,
      permission: nextPermission,
      parentKey: nextParent,
      icon: input.icon !== undefined ? input.icon.trim() || undefined : existing.icon,
      path: input.path !== undefined ? input.path.trim() || undefined : existing.path,
      sort: input.sort !== undefined && Number.isFinite(input.sort) ? Number(input.sort) : existing.sort ?? 0,
      visible: input.visible !== undefined ? Boolean(input.visible) : existing.visible !== false,
    };
    await this.store.repo.saveTenantMenu(actor.tenantId, updated);
    await this.access.recordAudit(actor, 'update-menu', key, `更新菜单 ${updated.label}`);
    return updated;
  }

  async remove(actor: User, key: string): Promise<void> {
    this.access.requireTenantAdmin(actor);
    const all = await this.listAll(actor.tenantId);
    const existing = all.find((m) => m.key === key);
    if (!existing) throw shellError(404, 'menu_not_found', '菜单不存在');
    if (existing.builtIn) {
      throw shellError(400, 'builtin_menu_protected', '应用声明或内置菜单不可删除，如需不展示请将其设为隐藏');
    }
    if (all.some((m) => m.parentKey === key)) {
      throw shellError(409, 'menu_has_children', '请先移除该目录下的子菜单');
    }
    await this.store.repo.deleteTenantMenu(actor.tenantId, key);
    await this.access.recordAudit(actor, 'delete-menu', key, `删除自定义菜单 ${existing.label}`);
  }

  async reset(actor: User): Promise<Menu[]> {
    this.access.requireTenantAdmin(actor);
    await this.store.repo.clearTenantMenus(actor.tenantId);
    await this.access.recordAudit(actor, 'reset-menus', actor.tenantId, '恢复默认菜单配置');
    return this.listAll(actor.tenantId);
  }
}
