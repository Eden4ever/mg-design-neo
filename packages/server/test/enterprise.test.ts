import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import test from 'node:test';
import {
  createHybridRepository,
  createJsonLogger,
  createShell,
  MemoryShellRepository,
  redactSensitive,
  RedisDistributedLock,
  type RedisLike,
} from '@mg-design/server';
import { demoManifest, demoShell, fakeMetaos } from '../../../apps/demo/src/manifest.ts';

function createMockRedis(): RedisLike & { store: Map<string, string> } {
  const store = new Map<string, string>();
  return {
    store,
    async get(key) {
      return store.get(key) ?? null;
    },
    async set(key, value, ...args) {
      const hasNx = args.includes('NX');
      if (hasNx && store.has(key)) return null;
      store.set(key, value);
      return 'OK';
    },
    async del(...keys) {
      let count = 0;
      for (const key of keys) {
        if (store.delete(key)) count += 1;
      }
      return count;
    },
  };
}

test('在线会话管理：脱敏列表、租户隔离、单条踢出与禁止暴露凭据', async () => {
  const shell = demoShell();
  const alice = await shell.identity.exchangeLaunchTicket('alice', 'nonce-alice');
  const bob = await shell.identity.exchangeLaunchTicket('bob', 'nonce-bob');
  const cindy = await shell.identity.exchangeLaunchTicket('tenant-b-cindy', 'nonce-tenant-b-cindy');

  const onlineA = await shell.access.listOnlineSessions(alice.user, alice.session.id);
  assert.equal(onlineA.length, 2);
  assert.equal(onlineA.some((s) => s.id === alice.session.id && s.isCurrent), true);
  assert.equal(onlineA.some((s) => s.id === cindy.session.id), false);
  // 确认在线会话视图绝不包含任何敏感凭据字段
  for (const row of onlineA) {
    assert.equal('delegationGrant' in row, false);
    assert.equal('userAccessToken' in row, false);
    assert.equal('refreshToken' in row, false);
  }

  // 租户 A 管理员不能踢出租户 B 的会话
  await assert.rejects(() => shell.access.kickSession(alice.user, cindy.session.id), /不存在/);

  // 踢出 bob 单条会话后，bob 会话立刻失效，alice 不受影响
  await shell.access.kickSession(alice.user, bob.session.id);
  await assert.rejects(() => shell.identity.getSession(bob.session.id), /已失效/);
  const stillAlice = await shell.identity.getSession(alice.session.id);
  assert.equal(stillAlice.user.username, 'alice');
});

test('Double-Submit CSRF 校验与入口限流保护（403 csrf_invalid / 429 rate_limited）', async () => {
  const logs: string[] = [];
  const shell = demoShell({
    enforceCsrf: true,
    rateLimit: { windowMs: 60_000, maxRequests: 2 },
    logger: createJsonLogger((line) => logs.push(line)),
  });
  const server = shell.listen(0);
  try {
    await once(server, 'listening');
    const { port } = server.address() as AddressInfo;
    const base = `http://127.0.0.1:${port}/demo`;

    const res1 = await fetch(`${base}/shell/sso/exchange`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ticket: 'alice', nonce: 'nonce-alice' }),
    });
    assert.equal(res1.status, 200);
    assert.ok(res1.headers.get('x-trace-id'));
    const body1 = (await res1.json()) as { csrfToken: string };
    assert.ok(body1.csrfToken);

    const setCookies = res1.headers.getSetCookie();
    const cookieHeader = setCookies.map((c) => c.split(';')[0]).join('; ');
    assert.match(cookieHeader, /mg_session=/);
    assert.match(cookieHeader, /mg_csrf=/);

    // 缺少 X-CSRF-TOKEN 的写请求被 403 拦截
    const noCsrf = await fetch(`${base}/shell/admin/roles`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieHeader },
      body: JSON.stringify({ code: 'r1', name: '角色1', permissionCodes: ['demo:view'] }),
    });
    assert.equal(noCsrf.status, 403);

    // 携带匹配 X-CSRF-TOKEN 成功创建
    const withCsrf = await fetch(`${base}/shell/admin/roles`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: cookieHeader,
        'X-CSRF-TOKEN': body1.csrfToken,
      },
      body: JSON.stringify({ code: 'r1', name: '角色1', permissionCodes: ['demo:view'] }),
    });
    assert.equal(withCsrf.status, 201);

    // 限流：第 2 次交换允许，第 3 次触发 429
    const res2 = await fetch(`${base}/shell/sso/exchange`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ticket: 'bob', nonce: 'nonce-bob' }),
    });
    assert.equal(res2.status, 200);
    const res3 = await fetch(`${base}/shell/sso/exchange`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ticket: 'bob', nonce: 'nonce-bob' }),
    });
    assert.equal(res3.status, 429);

    assert.ok(logs.length >= 2);
  } finally {
    server.closeAllConnections();
    server.close();
  }
});

test('结构化日志严格脱敏：屏蔽 mdu_ / mdg_ / Token / Secret / Bearer', () => {
  const cleaned = redactSensitive({
    authorization: 'Bearer secret-token',
    delegation_grant: 'mdg_abc12345',
    nested: {
      refreshToken: 'rt-secret',
      note: 'upstream failed with mdu_xyz987654321 and Bearer mytoken',
    },
  }) as Record<string, unknown>;

  assert.equal(cleaned.authorization, '[REDACTED]');
  assert.equal(cleaned.delegation_grant, '[REDACTED]');
  const nested = cleaned.nested as Record<string, unknown>;
  assert.equal(nested.refreshToken, '[REDACTED]');
  assert.equal(String(nested.note).includes('mdu_'), false);
  assert.equal(String(nested.note).includes('mytoken'), false);
});

test('Redis 混合仓储与分布式锁：原子 jti 防重放、会话缓存吊销与并发串行刷新', async () => {
  const redis = createMockRedis();
  const primary = new MemoryShellRepository();
  const hybrid = createHybridRepository(primary, redis);
  const lock = new RedisDistributedLock(redis, { retryDelayMs: 5 });

  let refreshCalls = 0;
  const baseClient = fakeMetaos();
  const shell = createShell(
    demoManifest,
    {
      ...baseClient,
      async refreshUserToken(rt) {
        refreshCalls += 1;
        await new Promise((r) => setTimeout(r, 15));
        return { accessToken: `redis-access-${refreshCalls}`, expiresIn: 300, refreshToken: `next-${rt}` };
      },
    },
    {
      repository: hybrid,
      identity: { distributedLock: lock },
    },
  );

  // 1. 原子 jti 防重放走 Redis SET NX EX
  const firstClaim = await hybrid.claimRuntimeJti('jti-redis-1', Date.now() + 60_000);
  const secondClaim = await hybrid.claimRuntimeJti('jti-redis-1', Date.now() + 60_000);
  assert.equal(firstClaim, true);
  assert.equal(secondClaim, false);

  // 2. 多并发请求在 Redis 分布式锁保护下只触发 1 次 Refresh Token 刷新
  const { session } = await shell.identity.loginWithOidc(
    {
      issuer: 'http://metaos.meta-gravity.com',
      tenantId: 'tenant-a',
      subjectId: 'redis-user',
      username: 'redis-user',
      metaosSid: 'sid-r1',
      embedded: false,
      applicationRoleCodes: ['member'],
    },
    { accessToken: 'expiring', refreshToken: 'rt-1', expiresIn: 5 },
  );
  assert.ok(redis.store.has(`mg:shell:sess:${session.id}`));

  const tokens = await Promise.all(
    Array.from({ length: 4 }, () =>
      shell.identity.acquireUserCallToken(session.id, 'data-governance', 'GET', '/integration/metaos/datasources'),
    ),
  );
  assert.equal(refreshCalls, 1);
  assert.equal(tokens[0]?.accessToken, 'redis-access-1');

  // 3. 登出同步清理 Redis 缓存
  await shell.identity.logout(session.id);
  assert.equal(redis.store.has(`mg:shell:sess:${session.id}`), false);
});
