import assert from 'node:assert/strict';
import { createSign, generateKeyPairSync, type JsonWebKey as CryptoJsonWebKey } from 'node:crypto';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import test from 'node:test';
import {
  computeBusinessUserId,
  createShell,
  RuntimeIdentityVerifier,
  ShellStore,
  type MetaosClient,
} from '@mg-design/server';
import { demoManifest, demoShell, fakeMetaos } from '../../../apps/demo/src/manifest.ts';

function signRs256(
  payload: Record<string, unknown>,
  privateKey: ReturnType<typeof generateKeyPairSync>['privateKey'],
  kid = 'test-key-1',
): string {
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid })).toString('base64url');
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signer = createSign('RSA-SHA256');
  signer.update(`${header}.${body}`);
  signer.end();
  const sig = signer.sign(privateKey).toString('base64url');
  return `${header}.${body}.${sig}`;
}

test('HTTP 协议对齐：basePath 前缀、系统管理四件套 API、CSP、不暴露 /shell/call、form-urlencoded 登出', async () => {
  const shell = demoShell({
    identity: {
      parentOrigin: 'http://metaos.meta-gravity.com',
      childOrigin: 'http://127.0.0.1:5174',
    },
  });
  const server = shell.listen(0);
  try {
    await once(server, 'listening');
    const { port } = server.address() as AddressInfo;
    const base = `http://127.0.0.1:${port}/demo`;

    // 1. 票据交换返回登录态但严禁返回 delegationGrant，并自动初始化默认字典 order_status
    const exchangeRes = await fetch(`${base}/shell/sso/exchange`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ticket: 'alice', nonce: 'nonce-alice' }),
    });
    assert.equal(exchangeRes.status, 200);
    assert.equal(
      exchangeRes.headers.get('content-security-policy'),
      "frame-ancestors 'self' http://metaos.meta-gravity.com https://metaos.meta-gravity.com",
    );
    const exchangeBody = (await exchangeRes.json()) as Record<string, unknown>;
    assert.equal(exchangeBody.authenticated, true);
    assert.equal('delegationGrant' in exchangeBody, false);
    const cookieHeader = exchangeRes.headers.get('set-cookie') || '';
    const cookie = cookieHeader.split(';')[0] || '';
    assert.match(cookie, /^mg_session=/);
    assert.match(cookieHeader, /SameSite=Lax/);
    assert.doesNotMatch(cookieHeader, /;\s*Secure/i);

    // 1b. HTTPS 代理请求自动下发 SameSite=None; Secure，兼容 HTTPS 宿主与 HTTP 宿主内嵌 HTTPS iframe
    const httpsExchangeRes = await fetch(`${base}/shell/sso/exchange`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Forwarded-Proto': 'https',
        Origin: 'https://metaos.meta-gravity.com',
      },
      body: JSON.stringify({
        ticket: 'alice',
        nonce: 'nonce-alice',
        parentOrigin: 'https://metaos.meta-gravity.com',
      }),
    });
    assert.equal(httpsExchangeRes.status, 200);
    const httpsCookieHeader = httpsExchangeRes.headers.get('set-cookie') || '';
    assert.match(httpsCookieHeader, /SameSite=None/);
    assert.match(httpsCookieHeader, /;\s*Secure/);

    // 2. 业务字典读取（租户管理员自动种下的 order_status）
    const dictRes = await fetch(`${base}/shell/dicts/order_status`, { headers: { Cookie: cookie } });
    assert.equal(dictRes.status, 200);
    const dictItems = (await dictRes.json()) as Array<{ value: string }>;
    assert.deepEqual(
      dictItems.map((item) => item.value),
      ['pending', 'paid', 'done'],
    );

    // 3. 系统管理 HTTP 接口：权限目录 + 角色创建 + 审计日志分页
    const permRes = await fetch(`${base}/shell/admin/permissions`, { headers: { Cookie: cookie } });
    assert.equal(permRes.status, 200);
    const roleCreateRes = await fetch(`${base}/shell/admin/roles`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ code: 'analyst', name: '分析师', permissionCodes: ['demo:view', 'demo:report'] }),
    });
    assert.equal(roleCreateRes.status, 201);

    const auditsRes = await fetch(`${base}/shell/admin/audits?pageNum=1&pageSize=10`, {
      headers: { Cookie: cookie },
    });
    assert.equal(auditsRes.status, 200);
    const auditsPage = (await auditsRes.json()) as { items: unknown[]; total: number };
    assert.ok(auditsPage.total >= 2);

    // 4. 规范红线：不再对外暴露向浏览器吐 mdu Token 的 /shell/call
    const callRes = await fetch(`${base}/shell/call`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        targetApplication: 'data-governance',
        method: 'GET',
        path: '/integration/metaos/datasources',
      }),
    });
    assert.equal(callRes.status, 404);

    // 5. 非法 JSON 返回 400（而非 500）
    const badJsonRes = await fetch(`${base}/shell/sso/exchange`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{bad-json',
    });
    assert.equal(badJsonRes.status, 400);

    // 6. Back-Channel Logout 接收 application/x-www-form-urlencoded 并撤销会话
    const logoutRes = await fetch(`${base}/shell/oidc/backchannel-logout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ logout_token: 'sid-alice:jti-http-1' }).toString(),
    });
    assert.equal(logoutRes.status, 200);

    // 7. 撤销后拉取会话返回 401
    const sessionRes = await fetch(`${base}/shell/session`, { headers: { Cookie: cookie } });
    assert.equal(sessionRes.status, 401);
  } finally {
    server.closeAllConnections();
    server.close();
  }
});

test('宿主复核 503 暂时故障不得误踢用户，明确 active=false 才撤销会话', async () => {
  const shell = demoShell();
  const outage = await shell.identity.exchangeLaunchTicket('user-outage', 'nonce-user-outage');
  await assert.rejects(
    shell.identity.recheck(outage.session.id, { force: true }),
    (error: { status?: number; code?: string }) => error.status === 503 && error.code === 'service_unavailable',
  );
  assert.equal((await shell.store.repo.findSessionById(outage.session.id))?.revokedAt, null);

  const dead = await shell.identity.exchangeLaunchTicket('user-dead', 'nonce-user-dead');
  const active = await shell.identity.recheck(dead.session.id, { force: true });
  assert.equal(active, false);
  assert.ok((await shell.store.repo.findSessionById(dead.session.id))?.revokedAt);
});

test('独立 OIDC 分支并发请求时串行加锁刷新轮换 Refresh Token，只触发一次上游刷新', async () => {
  let refreshCount = 0;
  const baseClient = fakeMetaos();
  const trackedClient: MetaosClient = {
    ...baseClient,
    async refreshUserToken(refreshToken) {
      refreshCount += 1;
      await new Promise((resolve) => setTimeout(resolve, 25));
      return {
        accessToken: `fresh-access-${refreshCount}`,
        expiresIn: 300,
        refreshToken: `rotated-rt-${refreshCount}-${refreshToken}`,
      };
    },
  };

  const shell = createShell(demoManifest, trackedClient);
  const { session } = await shell.identity.loginWithOidc(
    {
      issuer: 'http://metaos.meta-gravity.com',
      tenantId: 'tenant-a',
      subjectId: 'oidc-alice',
      username: 'alice',
      displayName: 'Alice',
      metaosSid: 'sid-oidc-1',
      embedded: false,
      applicationRoleCodes: ['member'],
    },
    {
      accessToken: 'expiring-token',
      refreshToken: 'rt-initial',
      expiresIn: 5,
    },
  );

  const results = await Promise.all(
    Array.from({ length: 5 }, () =>
      shell.identity.acquireUserCallToken(
        session.id,
        'data-governance',
        'GET',
        '/integration/metaos/datasources',
      ),
    ),
  );

  assert.equal(refreshCount, 1);
  for (const item of results) {
    assert.equal(item.accessToken, 'fresh-access-1');
    assert.equal(item.singleUse, false);
  }
  const persisted = await shell.store.repo.findSessionById(session.id);
  assert.equal(persisted?.refreshToken, 'rotated-rt-1-rt-initial');
});

test('目标应用 RuntimeIdentityVerifier：RS256 验签、复合业务用户ID、防重放、拒 SERVICE 与跨租户/错路径', async () => {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = publicKey.export({ format: 'jwk' }) as CryptoJsonWebKey & { kid?: string; use?: string };
  jwk.kid = 'runtime-key-1';
  jwk.use = 'sig';

  const store = new ShellStore(demoManifest);
  const oidcIssuer = 'http://metaos.meta-gravity.com';
  const verifier = new RuntimeIdentityVerifier(store, {
    oidcIssuer,
    applicationCode: 'data-governance',
    gatewayIdentityIssuer: 'metaos-runtime',
    expectedTenantId: 'tenant-a',
    jwksProvider: async () => ({ keys: [jwk] }),
  });

  const nowSec = Math.floor(Date.now() / 1000);
  const validToken = signRs256(
    {
      iss: 'metaos-runtime',
      aud: 'data-governance',
      sub: 'user-1001',
      username: 'alice',
      display_name: 'Alice',
      tenant_id: 'tenant-a',
      actor_type: 'USER',
      method: 'GET',
      path: '/integration/metaos/datasources',
      application_role_codes: ['report-reader'],
      jti: 'rt-jti-1',
      iat: nowSec,
      exp: nowSec + 60,
    },
    privateKey,
    'runtime-key-1',
  );

  const claims = await verifier.verifyToken(validToken, {
    method: 'GET',
    path: '/integration/metaos/datasources',
    nowSec,
  });
  assert.equal(claims.businessUserId, computeBusinessUserId(oidcIssuer, 'tenant-a', 'user-1001'));
  assert.notEqual(claims.businessUserId, computeBusinessUserId('metaos-runtime', 'tenant-a', 'user-1001'));
  assert.deepEqual(claims.applicationRoleCodes, ['report-reader']);

  await assert.rejects(
    verifier.verifyToken(validToken, { method: 'GET', path: '/integration/metaos/datasources', nowSec }),
    (err: { status?: number; code?: string }) => err.status === 401 && err.code === 'runtime_identity_replayed',
  );

  const serviceToken = signRs256(
    {
      iss: 'metaos-runtime',
      aud: 'data-governance',
      sub: 'svc-app-a',
      tenant_id: 'tenant-a',
      actor_type: 'SERVICE',
      method: 'GET',
      path: '/integration/metaos/datasources',
      jti: 'rt-jti-2',
      iat: nowSec,
      exp: nowSec + 60,
    },
    privateKey,
    'runtime-key-1',
  );
  await assert.rejects(
    verifier.verifyToken(serviceToken, { method: 'GET', path: '/integration/metaos/datasources', nowSec }),
    (err: { status?: number; code?: string }) => err.status === 403 && err.code === 'service_identity_forbidden',
  );

  const otherTenantToken = signRs256(
    {
      iss: 'metaos-runtime',
      aud: 'data-governance',
      sub: 'user-2002',
      tenant_id: 'tenant-b',
      actor_type: 'USER',
      method: 'GET',
      path: '/integration/metaos/datasources',
      jti: 'rt-jti-3',
      iat: nowSec,
      exp: nowSec + 60,
    },
    privateKey,
    'runtime-key-1',
  );
  await assert.rejects(
    verifier.verifyToken(otherTenantToken, { method: 'GET', path: '/integration/metaos/datasources', nowSec }),
    (err: { status?: number; code?: string }) => err.status === 403 && err.code === 'runtime_tenant_mismatch',
  );

  const wrongPathToken = signRs256(
    {
      iss: 'metaos-runtime',
      aud: 'data-governance',
      sub: 'user-1001',
      tenant_id: 'tenant-a',
      actor_type: 'USER',
      method: 'GET',
      path: '/integration/metaos/datasources',
      jti: 'rt-jti-4',
      iat: nowSec,
      exp: nowSec + 60,
    },
    privateKey,
    'runtime-key-1',
  );
  await assert.rejects(
    verifier.verifyToken(wrongPathToken, { method: 'POST', path: '/integration/metaos/datasources', nowSec }),
    (err: { status?: number; code?: string }) => err.status === 401 && err.code === 'runtime_binding_mismatch',
  );
});
