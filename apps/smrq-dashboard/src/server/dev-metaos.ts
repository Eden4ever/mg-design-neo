import { shellError, type MetaosClient } from '@mg-design/server';

/** 仅用于本地开发；生产启动必须配置真实 MetaOS SERVICE 凭据。 */
export function createDevMetaos(): MetaosClient {
  return {
    async consumeTicket({ ticket, nonce, parentOrigin, childOrigin }) {
      if (ticket !== 'local-admin' || nonce !== 'nonce-local-admin') {
        throw shellError(401, 'invalid_ticket', '本地演示票据无效');
      }
      if (!parentOrigin || !childOrigin) throw shellError(400, 'origin_required', '缺少窗口来源');
      const now = Date.now();
      return {
        issuer: 'http://local.metaos', tenantId: 'local-tenant', subjectId: 'local-admin',
        username: 'local-admin', displayName: '本地报表管理员', metaosSid: 'local-sid', embedded: true,
        applicationRoleCodes: ['member'],
        delegationGrant: 'local-delegation-not-used',
        hostSession: { active: true, createdAt: now, lastActivity: now, expiresAt: now + 30 * 60_000, absoluteDeadline: now + 8 * 3_600_000 },
        sessionPolicy: { idleMinutes: 30, maxHours: 8 },
      };
    },
    async context() { return { active: true }; },
    async exchangeUserCall() { throw shellError(501, 'not_supported', '本地报表应用不使用跨应用委托'); },
    async callRuntime() { throw shellError(501, 'not_supported', '本地报表应用不访问业务运行时'); },
    async directory({ query }) {
      if (query.resource === 'contacts') return { id: query.id, name: query.id, email: 'local@example.invalid' };
      if (query.resource === 'organizations') return { items: [], total: 0, pageNum: 1, pageSize: 20 };
      return { items: [], total: 0, pageNum: 1, pageSize: 20 };
    },
    async refreshUserToken() { throw shellError(501, 'not_supported', '本地开发不启用独立 OIDC'); },
    async verifyLogoutToken() { throw shellError(501, 'not_supported', '本地开发不启用 Back-Channel Logout'); },
  };
}
