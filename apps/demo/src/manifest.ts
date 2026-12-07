import {
  createShell,
  shellError,
  type AppManifest,
  type MetaosClient,
  type RuntimeCallInput,
  type SeedDictDefinition,
  type ShellOptions,
} from '@mg-design/server';
import { randomBytes } from 'node:crypto';

/**
 * 示例应用只声明自己的业务权限与业务菜单。
 * 系统管理（用户、角色与权限树、数据字典、操作审计日志）由壳自动注入并渲染。
 */
export const demoManifest: AppManifest = {
  appId: 'demo',
  title: '示例应用',
  basePath: '/demo',
  entryRole: 'member',
  permissions: [
    { code: 'demo:view', name: '查看业务', group: '业务中心' },
    { code: 'demo:report', name: '查看报表', group: '业务中心' },
    { code: 'demo:export', name: '导出报表', group: '业务中心' },
  ],
  menus: [
    { key: 'home', label: '首页', permission: 'demo:view' },
    { key: 'business', label: '业务', permission: 'demo:view' },
    { key: 'orders', label: '订单', permission: 'demo:view', parentKey: 'business' },
    { key: 'reports', label: '报表', permission: 'demo:report', parentKey: 'business' },
  ],
};

/** 租户首次入驻时自动初始化的示例业务字典。 */
export const demoDefaultDicts: SeedDictDefinition[] = [
  {
    code: 'order_status',
    name: '订单状态',
    remark: '示例业务订单流转状态',
    items: [
      { label: '待支付', value: 'pending', sort: 1, tagColor: 'orange' },
      { label: '已支付', value: 'paid', sort: 2, tagColor: 'blue' },
      { label: '已完成', value: 'done', sort: 3, tagColor: 'green' },
    ],
  },
];

interface IssuedMdu {
  owner: string;
  tenantId: string;
  targetApplication: string;
  method: string;
  path: string;
  used: boolean;
}

export function fakeMetaos(): MetaosClient {
  const issuedMdus = new Map<string, IssuedMdu>();

  return {
    async consumeTicket({ ticket, nonce, parentOrigin, childOrigin }) {
      if (!ticket || nonce !== `nonce-${ticket}`) {
        throw shellError(401, 'invalid_ticket', '票据无效');
      }
      if (!parentOrigin || !childOrigin) {
        throw shellError(400, 'origin_required', '缺少固定 parent_origin 或 child_origin');
      }
      const tenantId = ticket.includes('tenant-b') ? 'tenant-b' : 'tenant-a';
      const now = Date.now();
      return {
        issuer: 'http://metaos.meta-gravity.com',
        tenantId,
        subjectId: ticket,
        username: ticket,
        displayName: ticket,
        metaosSid: `sid-${ticket}`,
        embedded: true,
        applicationRoleCodes: ticket.startsWith('no-entry-') ? [] : ['member'],
        delegationGrant: `mdg_${ticket}_${randomBytes(6).toString('base64url')}`,
        hostSession: {
          active: true,
          createdAt: now,
          lastActivity: now,
          expiresAt: now + 30 * 60 * 1000,
          absoluteDeadline: now + 8 * 60 * 60 * 1000,
        },
        sessionPolicy: { idleMinutes: 30, maxHours: 8 },
      };
    },

    async context({ metaosSid }) {
      if (metaosSid.endsWith('-outage')) {
        throw shellError(503, 'service_unavailable', 'MetaOS 会话校验暂不可用');
      }
      return { active: !metaosSid.endsWith('-dead') };
    },

    async exchangeUserCall({ delegationGrant, targetApplication, method, path, tenantId }) {
      const owner = delegationGrant.split('_')[1] || 'unknown';
      const token = `mdu_${randomBytes(16).toString('base64url')}`;
      issuedMdus.set(token, {
        owner,
        tenantId,
        targetApplication,
        method: method.toUpperCase(),
        path,
        used: false,
      });
      return { accessToken: token, expiresIn: 29, singleUse: true };
    },

    async callRuntime<T = unknown>({
      accessToken,
      targetApplication,
      method,
      path,
      query,
    }: RuntimeCallInput & { accessToken: string }) {
      let owner = 'oidc-user';
      if (accessToken.startsWith('mdu_')) {
        const record = issuedMdus.get(accessToken);
        if (!record) throw shellError(401, 'invalid_mdu', '单次调用凭据无效');
        if (record.used) throw shellError(401, 'mdu_replayed', '单次调用凭据不可重复使用');
        if (
          record.targetApplication !== targetApplication ||
          record.method !== method.toUpperCase() ||
          record.path !== path
        ) {
          throw shellError(401, 'mdu_binding_mismatch', '单次调用凭据与目标方法或路径不匹配');
        }
        record.used = true;
        owner = record.owner;
      }

      if (targetApplication === 'data-governance' && path === '/integration/metaos/datasources') {
        const keyword = String(query?.name || '');
        const rows = [
          {
            id: 1,
            name: `${owner} 的订单库`,
            type: 'MySQL',
            databaseName: `${owner}_orders`,
            status: '0',
            tableCount: 18,
          },
        ].filter((row) => !keyword || row.name.includes(keyword));
        return {
          status: 200,
          headers: { 'content-type': 'application/json' },
          data: { total: rows.length, rows, code: 200, msg: '查询成功' } as T,
        };
      }

      throw shellError(404, 'api_not_declared', `目标 API 未声明: ${targetApplication} ${method} ${path}`);
    },

    async directory({ tenantId, query }) {
      if (query.resource === 'contacts') {
        return { id: query.id, name: query.id, email: `${query.id}@${tenantId}.example.com` };
      }
      if (query.resource === 'organizations') {
        const orgs = [
          { id: 'org-root', code: 'hq', name: '总部', display_name: `${tenantId} 总部` },
          { id: 'org-rd', parent_id: 'org-root', code: 'rd', name: '研发中心', display_name: '研发中心' },
          { id: 'org-ops', parent_id: 'org-root', code: 'ops', name: '运营部', display_name: '运营部' },
        ];
        const kw = (query.keyword || '').trim().toLowerCase();
        const filtered = kw
          ? orgs.filter((o) => o.name.toLowerCase().includes(kw) || o.code.toLowerCase().includes(kw))
          : orgs;
        return { items: filtered, total: filtered.length, pageNum: query.pageNum ?? 1, pageSize: query.pageSize ?? 20 };
      }
      const dirUsers = [
        { id: 'u-alice', username: 'alice', name: 'Alice（管理员）', org_id: 'org-rd', enabled: true },
        { id: 'u-bob', username: 'bob', name: 'Bob（研发）', org_id: 'org-rd', enabled: true },
        { id: 'u-carol', username: 'carol', name: 'Carol（运营）', org_id: 'org-ops', enabled: true },
      ];
      const kw = (query.keyword || '').trim().toLowerCase();
      const filtered = kw
        ? dirUsers.filter((u) => u.username.toLowerCase().includes(kw) || u.name.toLowerCase().includes(kw))
        : dirUsers;
      return {
        items: filtered,
        total: filtered.length,
        pageNum: query.pageNum ?? 1,
        pageSize: query.pageSize ?? 20,
      };
    },

    async refreshUserToken(refreshToken) {
      return {
        accessToken: `access-${refreshToken}-${randomBytes(4).toString('hex')}`,
        expiresIn: 300,
        refreshToken: `next-${refreshToken}-${randomBytes(4).toString('hex')}`,
      };
    },

    async verifyLogoutToken(logoutToken) {
      const [sid, jti] = logoutToken.split(':');
      if (!sid || !jti) throw shellError(400, 'invalid_logout_token', 'logout token 无效');
      return { sid, jti };
    },
  };
}

export function demoShell(options?: ShellOptions) {
  return createShell(demoManifest, fakeMetaos(), {
    defaultDicts: demoDefaultDicts,
    ...options,
  });
}
