import { randomBytes } from 'node:crypto';
import type { AppManifest, Menu, PermissionDefinition } from './types.ts';
import { MemoryShellRepository, type ShellRepository } from './db/repository.ts';

export const SYSTEM_PERMISSIONS: PermissionDefinition[] = [
  { code: 'system:user', name: '用户管理', group: '系统管理' },
  { code: 'system:role', name: '角色管理', group: '系统管理' },
  { code: 'system:menu', name: '菜单管理', group: '系统管理' },
  { code: 'system:dict', name: '字典管理', group: '系统管理' },
  { code: 'system:config', name: '系统配置', group: '系统管理' },
  { code: 'system:audit', name: '审计日志', group: '系统管理' },
];

export const SYSTEM_MENUS: Menu[] = [
  { key: 'system', label: '系统管理', permission: 'system:user', icon: 'system', sort: 900, visible: true, builtIn: true },
  { key: 'system:users', label: '用户管理', permission: 'system:user', parentKey: 'system', icon: 'users', sort: 910, visible: true, builtIn: true },
  { key: 'system:roles', label: '角色管理', permission: 'system:role', parentKey: 'system', icon: 'roles', sort: 920, visible: true, builtIn: true },
  { key: 'system:menus', label: '菜单管理', permission: 'system:menu', parentKey: 'system', icon: 'menu', sort: 930, visible: true, builtIn: true },
  { key: 'system:dicts', label: '字典管理', permission: 'system:dict', parentKey: 'system', icon: 'dicts', sort: 940, visible: true, builtIn: true },
  { key: 'system:settings', label: '系统配置', permission: 'system:config', parentKey: 'system', icon: 'settings', sort: 950, visible: true, builtIn: true },
  { key: 'system:audits', label: '审计日志', permission: 'system:audit', parentKey: 'system', icon: 'audits', sort: 960, visible: true, builtIn: true },
];

/**
 * 壳存储外观：
 * - 默认合并壳内置“系统管理”6 大权限与菜单（用户、角色、菜单、字典、系统配置、审计日志）
 * - 底层委托给异步 ShellRepository（默认 MemoryShellRepository，生产切换 DrizzleShellRepository）
 */
export class ShellStore {
  readonly manifest: AppManifest;
  readonly repo: ShellRepository;
  readonly permissions: PermissionDefinition[];
  readonly permissionCodes: Set<string>;
  readonly menus: Menu[];

  constructor(manifest: AppManifest, repo: ShellRepository = new MemoryShellRepository()) {
    this.manifest = manifest;
    this.repo = repo;

    const includeSystem = manifest.includeSystemMenus !== false;
    const permMap = new Map<string, PermissionDefinition>();
    for (const item of manifest.permissions) {
      permMap.set(item.code, {
        code: item.code,
        name: item.name,
        group: item.group || inferPermissionGroup(item.code),
      });
    }
    if (includeSystem) {
      for (const sysPerm of SYSTEM_PERMISSIONS) {
        if (!permMap.has(sysPerm.code)) permMap.set(sysPerm.code, sysPerm);
      }
    }

    this.permissions = [...permMap.values()];
    this.permissionCodes = new Set(this.permissions.map((p) => p.code));

    const menuList: Menu[] = manifest.menus.map((menu, index) => ({
      ...menu,
      sort: (index + 1) * 10,
      visible: true,
      builtIn: true,
    }));
    const existingKeys = new Set(menuList.map((m) => m.key));
    if (includeSystem) {
      for (const sysMenu of SYSTEM_MENUS) {
        if (!existingKeys.has(sysMenu.key)) {
          menuList.push({ ...sysMenu });
          existingKeys.add(sysMenu.key);
        }
      }
    }

    for (const menu of menuList) {
      if (!this.permissionCodes.has(menu.permission)) {
        throw new Error(`菜单 ${menu.key} 引用了未声明的权限 ${menu.permission}`);
      }
    }
    this.menus = menuList;
  }

  nextId(prefix: string): string {
    return `${prefix}_${randomBytes(12).toString('base64url')}`;
  }

  nextSessionId(): string {
    return randomBytes(32).toString('base64url');
  }
}

function inferPermissionGroup(code: string): string {
  if (code.startsWith('system:')) return '系统管理';
  const prefix = code.split(':')[0];
  return prefix ? `业务模块 (${prefix})` : '业务权限';
}
