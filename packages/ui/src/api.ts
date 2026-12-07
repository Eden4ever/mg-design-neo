import { readCsrfCookie, type ShellMenu, type ShellTenantSettings, type ShellUser } from './session.ts';

export interface ShellPermissionItem {
  code: string;
  name: string;
  group: string;
}

export interface ShellRole {
  tenantId: string;
  code: string;
  name: string;
  description: string;
  builtIn: boolean;
  permissionCodes: string[];
}

export interface ShellDictType {
  id: string;
  tenantId: string;
  code: string;
  name: string;
  status: 'ACTIVE' | 'DISABLED';
  remark: string;
  createdAt: number;
  updatedAt: number;
}

export interface ShellDictItem {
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

export interface ShellAuditRecord {
  id: string;
  tenantId: string;
  operator: string;
  operatorName: string;
  action: string;
  target: string;
  detail: string;
  at: number;
}

export interface ShellPageResult<T> {
  items: T[];
  total: number;
  pageNum: number;
  pageSize: number;
}

export interface ShellUserDetail {
  user: ShellUser;
  permissions: string[];
  menus: ShellMenu[];
}

export interface ShellOnlineSession {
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

export interface ShellDirectoryUser {
  id: string;
  username: string;
  name: string;
  org_id?: string;
  active_org_id?: string;
  enabled?: boolean;
}

export interface ShellDirectoryOrg {
  id: string;
  parent_id?: string;
  code?: string;
  name?: string;
  display_name?: string;
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const method = (init?.method || 'GET').toUpperCase();
  const csrf = method !== 'GET' && method !== 'HEAD' ? readCsrfCookie() : '';
  const response = await fetch(url, {
    credentials: 'include',
    cache: 'no-store',
    ...init,
    headers: {
      ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
      ...(csrf ? { 'X-CSRF-TOKEN': csrf } : {}),
      ...(init?.headers || {}),
    },
  });
  const payload = (await response.json().catch(() => ({}))) as { message?: string };
  if (!response.ok) {
    throw new Error(payload.message || `请求失败 (HTTP ${response.status})`);
  }
  return payload as T;
}

/** 封装壳内置全部系统管理（用户/角色/菜单/字典/系统配置/审计）接口。 */
export function createShellApi(basePath: string) {
  const base = basePath.replace(/\/+$/, '');

  return {
    listPermissions() {
      return requestJson<ShellPermissionItem[]>(`${base}/shell/admin/permissions`);
    },

    listUsers(params?: { keyword?: string; status?: 'ACTIVE' | 'DISABLED' }) {
      const sp = new URLSearchParams();
      if (params?.keyword) sp.set('keyword', params.keyword);
      if (params?.status) sp.set('status', params.status);
      const q = sp.toString();
      return requestJson<ShellUser[]>(`${base}/shell/admin/users${q ? `?${q}` : ''}`);
    },

    updateUser(userId: string, input: { displayName: string }) {
      return requestJson<ShellUser>(`${base}/shell/admin/users/${encodeURIComponent(userId)}`, {
        method: 'PUT',
        body: JSON.stringify(input),
      });
    },

    forceLogoutUser(userId: string) {
      return requestJson<{ ok: boolean }>(`${base}/shell/admin/users/${encodeURIComponent(userId)}/kick`, {
        method: 'POST',
      });
    },

    getUserDetail(userId: string) {
      return requestJson<ShellUserDetail>(`${base}/shell/admin/users/${encodeURIComponent(userId)}/detail`);
    },

    setTenantAdmin(userId: string, enabled: boolean) {
      return requestJson<ShellUser>(`${base}/shell/admin/tenant-admin`, {
        method: 'POST',
        body: JSON.stringify({ userId, enabled }),
      });
    },

    setUserStatus(userId: string, status: 'ACTIVE' | 'DISABLED') {
      return requestJson<ShellUser>(`${base}/shell/admin/user-status`, {
        method: 'POST',
        body: JSON.stringify({ userId, status }),
      });
    },

    setUserRoles(userId: string, roleCodes: string[]) {
      return requestJson<ShellUser>(`${base}/shell/admin/user-roles`, {
        method: 'POST',
        body: JSON.stringify({ userId, roleCodes }),
      });
    },

    listRoles() {
      return requestJson<ShellRole[]>(`${base}/shell/admin/roles`);
    },

    createRole(input: { code: string; name: string; description?: string; permissionCodes: string[] }) {
      return requestJson<ShellRole>(`${base}/shell/admin/roles`, {
        method: 'POST',
        body: JSON.stringify(input),
      });
    },

    updateRole(code: string, input: { name?: string; description?: string; permissionCodes?: string[] }) {
      return requestJson<ShellRole>(`${base}/shell/admin/roles/${encodeURIComponent(code)}`, {
        method: 'PUT',
        body: JSON.stringify(input),
      });
    },

    deleteRole(code: string) {
      return requestJson<{ ok: boolean }>(`${base}/shell/admin/roles/${encodeURIComponent(code)}`, {
        method: 'DELETE',
      });
    },

    listMenus() {
      return requestJson<ShellMenu[]>(`${base}/shell/admin/menus`);
    },

    createMenu(input: {
      key: string;
      label: string;
      permission: string;
      parentKey?: string;
      icon?: string;
      path?: string;
      sort?: number;
      visible?: boolean;
    }) {
      return requestJson<ShellMenu>(`${base}/shell/admin/menus`, {
        method: 'POST',
        body: JSON.stringify(input),
      });
    },

    updateMenu(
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
    ) {
      return requestJson<ShellMenu>(`${base}/shell/admin/menus/${encodeURIComponent(key)}`, {
        method: 'PUT',
        body: JSON.stringify(input),
      });
    },

    deleteMenu(key: string) {
      return requestJson<{ ok: boolean }>(`${base}/shell/admin/menus/${encodeURIComponent(key)}`, {
        method: 'DELETE',
      });
    },

    resetMenus() {
      return requestJson<ShellMenu[]>(`${base}/shell/admin/menus/reset`, { method: 'POST' });
    },

    getSettings() {
      return requestJson<ShellTenantSettings>(`${base}/shell/admin/settings`);
    },

    updateSettings(input: Partial<Omit<ShellTenantSettings, 'tenantId' | 'updatedAt'>>) {
      return requestJson<ShellTenantSettings>(`${base}/shell/admin/settings`, {
        method: 'PUT',
        body: JSON.stringify(input),
      });
    },

    resetSettings() {
      return requestJson<ShellTenantSettings>(`${base}/shell/admin/settings/reset`, { method: 'POST' });
    },

    listActiveDictItems(code: string) {
      return requestJson<ShellDictItem[]>(`${base}/shell/dicts/${encodeURIComponent(code)}`);
    },

    listDictTypes(keyword?: string) {
      const q = keyword ? `?keyword=${encodeURIComponent(keyword)}` : '';
      return requestJson<ShellDictType[]>(`${base}/shell/admin/dict-types${q}`);
    },

    createDictType(input: { code: string; name: string; status?: 'ACTIVE' | 'DISABLED'; remark?: string }) {
      return requestJson<ShellDictType>(`${base}/shell/admin/dict-types`, {
        method: 'POST',
        body: JSON.stringify(input),
      });
    },

    updateDictType(code: string, input: { name?: string; status?: 'ACTIVE' | 'DISABLED'; remark?: string }) {
      return requestJson<ShellDictType>(`${base}/shell/admin/dict-types/${encodeURIComponent(code)}`, {
        method: 'PUT',
        body: JSON.stringify(input),
      });
    },

    deleteDictType(code: string) {
      return requestJson<{ ok: boolean }>(`${base}/shell/admin/dict-types/${encodeURIComponent(code)}`, {
        method: 'DELETE',
      });
    },

    listDictItems(dictCode: string) {
      return requestJson<ShellDictItem[]>(
        `${base}/shell/admin/dict-items?dictCode=${encodeURIComponent(dictCode)}`,
      );
    },

    createDictItem(input: {
      dictCode: string;
      label: string;
      value: string;
      sort?: number;
      tagColor?: string;
      status?: 'ACTIVE' | 'DISABLED';
      remark?: string;
    }) {
      return requestJson<ShellDictItem>(`${base}/shell/admin/dict-items`, {
        method: 'POST',
        body: JSON.stringify(input),
      });
    },

    updateDictItem(
      id: string,
      input: {
        label?: string;
        value?: string;
        sort?: number;
        tagColor?: string;
        status?: 'ACTIVE' | 'DISABLED';
        remark?: string;
      },
    ) {
      return requestJson<ShellDictItem>(`${base}/shell/admin/dict-items/${encodeURIComponent(id)}`, {
        method: 'PUT',
        body: JSON.stringify(input),
      });
    },

    deleteDictItem(id: string) {
      return requestJson<{ ok: boolean }>(`${base}/shell/admin/dict-items/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
    },

    listAudits(params?: { keyword?: string; action?: string; pageNum?: number; pageSize?: number }) {
      const sp = new URLSearchParams();
      if (params?.keyword) sp.set('keyword', params.keyword);
      if (params?.action) sp.set('action', params.action);
      if (params?.pageNum) sp.set('pageNum', String(params.pageNum));
      if (params?.pageSize) sp.set('pageSize', String(params.pageSize));
      const q = sp.toString();
      return requestJson<ShellPageResult<ShellAuditRecord>>(`${base}/shell/admin/audits${q ? `?${q}` : ''}`);
    },

    listOnlineSessions() {
      return requestJson<ShellOnlineSession[]>(`${base}/shell/admin/sessions`);
    },

    kickSession(sessionId: string) {
      return requestJson<{ ok: boolean }>(`${base}/shell/admin/sessions/${encodeURIComponent(sessionId)}`, {
        method: 'DELETE',
      });
    },

    searchDirectoryUsers(keyword = '', pageNum = 1, pageSize = 20) {
      const sp = new URLSearchParams({ pageNum: String(pageNum), pageSize: String(pageSize) });
      if (keyword.trim()) sp.set('keyword', keyword.trim());
      return requestJson<ShellPageResult<ShellDirectoryUser>>(`${base}/shell/directory/users?${sp.toString()}`);
    },

    listDirectoryOrgs(keyword = '', pageNum = 1, pageSize = 100) {
      const sp = new URLSearchParams({ pageNum: String(pageNum), pageSize: String(pageSize) });
      if (keyword.trim()) sp.set('keyword', keyword.trim());
      return requestJson<ShellPageResult<ShellDirectoryOrg>>(
        `${base}/shell/directory/organizations?${sp.toString()}`,
      );
    },
  };
}
