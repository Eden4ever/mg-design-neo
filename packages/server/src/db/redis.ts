import { randomBytes } from 'node:crypto';
import type { OidcLoginTransaction, Session } from '../types.ts';
import type { ShellRepository } from './repository.ts';

/** 与 ioredis 兼容的最小 Redis 命令子集，方便生产注入 ioredis 实例及单测 mock。 */
export interface RedisLike {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ...args: Array<string | number>): Promise<string | null>;
  del(...keys: string[]): Promise<number>;
  sadd?(key: string, ...members: string[]): Promise<number>;
  smembers?(key: string): Promise<string[]>;
  srem?(key: string, ...members: string[]): Promise<number>;
  eval?(script: string, numkeys: number, ...args: Array<string | number>): Promise<unknown>;
}

/** 分布式互斥锁抽象：用于多副本集群下串行刷新轮换 OIDC Refresh Token。 */
export interface DistributedLock {
  withLock<T>(key: string, ttlMs: number, fn: () => Promise<T>): Promise<T>;
}

/** 单进程内互斥锁（默认实现）。 */
export class MemoryDistributedLock implements DistributedLock {
  private readonly queues = new Map<string, Promise<unknown>>();

  async withLock<T>(key: string, _ttlMs: number, fn: () => Promise<T>): Promise<T> {
    const prev = this.queues.get(key) || Promise.resolve();
    let release!: () => void;
    const current = new Promise<void>((resolve) => {
      release = resolve;
    });
    const tail = prev.then(() => current);
    this.queues.set(key, tail);

    await prev;
    try {
      return await fn();
    } finally {
      release();
      if (this.queues.get(key) === tail) {
        this.queues.delete(key);
      }
    }
  }
}

const RELEASE_LOCK_LUA = `
if redis.call("get", KEYS[1]) == ARGV[1] then
  return redis.call("del", KEYS[1])
else
  return 0
end
`;

/** Redis 分布式互斥锁（SET NX PX + Lua 原子校验释放），支持多实例并发刷新 Refresh Token 串行化。 */
export class RedisDistributedLock implements DistributedLock {
  private readonly redis: RedisLike;
  private readonly prefix: string;
  private readonly retryDelayMs: number;
  private readonly maxWaitMs: number;

  constructor(
    redis: RedisLike,
    options?: { prefix?: string; retryDelayMs?: number; maxWaitMs?: number },
  ) {
    this.redis = redis;
    this.prefix = options?.prefix || 'mg:lock:';
    this.retryDelayMs = options?.retryDelayMs ?? 40;
    this.maxWaitMs = options?.maxWaitMs ?? 10_000;
  }

  async withLock<T>(key: string, ttlMs: number, fn: () => Promise<T>): Promise<T> {
    const lockKey = `${this.prefix}${key}`;
    const token = randomBytes(16).toString('hex');
    const deadline = Date.now() + this.maxWaitMs;

    let acquired = false;
    while (Date.now() < deadline) {
      const ok = await this.redis.set(lockKey, token, 'PX', ttlMs, 'NX');
      if (ok === 'OK') {
        acquired = true;
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, this.retryDelayMs));
    }
    if (!acquired) {
      throw new Error(`获取分布式锁超时: ${key}`);
    }

    try {
      return await fn();
    } finally {
      if (this.redis.eval) {
        await this.redis.eval(RELEASE_LOCK_LUA, 1, lockKey, token).catch(() => {});
      } else {
        const current = await this.redis.get(lockKey);
        if (current === token) await this.redis.del(lockKey);
      }
    }
  }
}

/**
 * PostgreSQL + Redis 混合生产仓储装饰器：
 * - 业务主数据（用户、角色、菜单、字典、系统配置、审计日志）留在 PostgreSQL
 * - 高频会话（Session 缓存）、一次性 OIDC 事务/退出 state、原子 jti 防重放走 Redis（SET NX EX）
 */
export function createHybridRepository(
  primary: ShellRepository,
  redis: RedisLike,
  options?: { prefix?: string; sessionTtlSec?: number },
): ShellRepository {
  const prefix = options?.prefix || 'mg:shell:';
  const sessionTtlSec = options?.sessionTtlSec ?? 8 * 3600;

  const sessionKey = (id: string) => `${prefix}sess:${id}`;
  const logoutJtiKey = (jti: string) => `${prefix}jti:logout:${jti}`;
  const runtimeJtiKey = (jti: string) => `${prefix}jti:runtime:${jti}`;
  const oidcTxKey = (state: string) => `${prefix}oidc:tx:${state}`;
  const logoutStateKey = (state: string) => `${prefix}oidc:logout:${state}`;

  return {
    // 持久主数据直接委托给 PostgreSQL（DrizzleShellRepository）
    findUserById: (id) => primary.findUserById(id),
    findUserByIdentity: (iss, tid, sub) => primary.findUserByIdentity(iss, tid, sub),
    listUsers: (tid, filter) => primary.listUsers(tid, filter),
    saveUser: (user) => primary.saveUser(user),

    findRole: (tid, code) => primary.findRole(tid, code),
    listRoles: (tid) => primary.listRoles(tid),
    saveRole: (role) => primary.saveRole(role),
    deleteRole: (tid, code) => primary.deleteRole(tid, code),

    listTenantMenus: (tid) => primary.listTenantMenus(tid),
    saveTenantMenu: (tid, menu) => primary.saveTenantMenu(tid, menu),
    deleteTenantMenu: (tid, key) => primary.deleteTenantMenu(tid, key),
    clearTenantMenus: (tid) => primary.clearTenantMenus(tid),

    getTenantSettings: (tid) => primary.getTenantSettings(tid),
    saveTenantSettings: (s) => primary.saveTenantSettings(s),
    deleteTenantSettings: (tid) => primary.deleteTenantSettings(tid),

    findDictType: (tid, code) => primary.findDictType(tid, code),
    listDictTypes: (tid, kw) => primary.listDictTypes(tid, kw),
    saveDictType: (dt) => primary.saveDictType(dt),
    deleteDictType: (tid, code) => primary.deleteDictType(tid, code),

    findDictItemById: (tid, id) => primary.findDictItemById(tid, id),
    listDictItems: (tid, code, activeOnly) => primary.listDictItems(tid, code, activeOnly),
    saveDictItem: (item) => primary.saveDictItem(item),
    deleteDictItem: (tid, id) => primary.deleteDictItem(tid, id),
    deleteDictItemsByCode: (tid, code) => primary.deleteDictItemsByCode(tid, code),

    appendAudit: (r) => primary.appendAudit(r),
    listAudits: (tid, q) => primary.listAudits(tid, q),

    // 会话：Redis 读穿缓存 + 主库落盘（便于在线会话列表查询与按用户/SID 吊销）
    async findSessionById(sessionId: string): Promise<Session | undefined> {
      const cached = await redis.get(sessionKey(sessionId));
      if (cached) {
        return JSON.parse(cached) as Session;
      }
      const fromDb = await primary.findSessionById(sessionId);
      if (fromDb && !fromDb.revokedAt) {
        await redis.set(sessionKey(sessionId), JSON.stringify(fromDb), 'EX', sessionTtlSec);
      }
      return fromDb;
    },

    async saveSession(session: Session): Promise<void> {
      await primary.saveSession(session);
      if (session.revokedAt) {
        await redis.del(sessionKey(session.id));
      } else {
        await redis.set(sessionKey(session.id), JSON.stringify(session), 'EX', sessionTtlSec);
      }
    },

    listActiveSessions: (tenantId) => primary.listActiveSessions(tenantId),

    async revokeSessionById(sessionId: string, revokedAt: number): Promise<boolean> {
      await redis.del(sessionKey(sessionId));
      return primary.revokeSessionById(sessionId, revokedAt);
    },

    async revokeSessionsByUser(userId: string, revokedAt: number): Promise<string[]> {
      const revokedIds = await primary.revokeSessionsByUser(userId, revokedAt);
      if (revokedIds.length > 0) {
        await redis.del(...revokedIds.map(sessionKey));
      }
      return revokedIds;
    },

    async revokeSessionsByMetaosSid(metaosSid: string, revokedAt: number): Promise<string[]> {
      const revokedIds = await primary.revokeSessionsByMetaosSid(metaosSid, revokedAt);
      if (revokedIds.length > 0) {
        await redis.del(...revokedIds.map(sessionKey));
      }
      return revokedIds;
    },

    // jti 防重放直接走 Redis 原子 SET NX EX
    async hasLogoutJti(jti: string): Promise<boolean> {
      return (await redis.get(logoutJtiKey(jti))) !== null;
    },

    async recordLogoutJti(jti: string, expiresAtMs: number): Promise<void> {
      const ttlSec = Math.max(60, Math.ceil((expiresAtMs - Date.now()) / 1000));
      await redis.set(logoutJtiKey(jti), '1', 'EX', ttlSec);
    },

    async claimRuntimeJti(jti: string, expiresAtMs: number, now = Date.now()): Promise<boolean> {
      const ttlSec = Math.max(60, Math.ceil((expiresAtMs - now) / 1000));
      const res = await redis.set(runtimeJtiKey(jti), '1', 'EX', ttlSec, 'NX');
      return res === 'OK';
    },

    // 一次性 OIDC 事务与退出 state 走 Redis
    async saveOidcTransaction(tx: OidcLoginTransaction): Promise<void> {
      const ttlSec = Math.max(60, Math.ceil((tx.expiresAt - Date.now()) / 1000));
      await redis.set(oidcTxKey(tx.state), JSON.stringify(tx), 'EX', ttlSec);
    },

    async consumeOidcTransaction(state: string, now = Date.now()): Promise<OidcLoginTransaction | null> {
      const key = oidcTxKey(state);
      const raw = await redis.get(key);
      if (!raw) return null;
      await redis.del(key);
      const tx = JSON.parse(raw) as OidcLoginTransaction;
      return tx.expiresAt > now ? tx : null;
    },

    async saveLogoutState(state: string, expiresAtMs: number): Promise<void> {
      const ttlSec = Math.max(60, Math.ceil((expiresAtMs - Date.now()) / 1000));
      await redis.set(logoutStateKey(state), String(expiresAtMs), 'EX', ttlSec);
    },

    async consumeLogoutState(state: string, now = Date.now()): Promise<boolean> {
      const key = logoutStateKey(state);
      const raw = await redis.get(key);
      if (!raw) return false;
      await redis.del(key);
      return Number(raw) > now;
    },
  };
}
