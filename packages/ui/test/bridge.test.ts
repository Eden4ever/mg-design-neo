import assert from 'node:assert/strict';
import test from 'node:test';
import { createMetaosWindowBridge } from '../src/metaos.ts';
import { DEFAULT_SHELL_PREFERENCES, loadShellPreferences, saveShellPreferences } from '../src/preferences.ts';

function setupFakeBrowser() {
  const listeners = new Map<string, Set<(event: unknown) => void>>();
  const posted: Array<{ data: Record<string, unknown>; targetOrigin: string }> = [];
  const sessionMap = new Map<string, string>();
  const localMap = new Map<string, string>();

  const fakeParent = {
    postMessage(data: Record<string, unknown>, targetOrigin: string) {
      posted.push({ data, targetOrigin });
    },
  };

  const fakeWindow = {
    location: { origin: 'http://demo.meta-gravity.com' },
    parent: fakeParent,
    addEventListener(type: string, fn: (event: unknown) => void) {
      let set = listeners.get(type);
      if (!set) {
        set = new Set();
        listeners.set(type, set);
      }
      set.add(fn);
    },
    removeEventListener(type: string, fn: (event: unknown) => void) {
      listeners.get(type)?.delete(fn);
    },
    sessionStorage: {
      getItem: (k: string) => sessionMap.get(k) ?? null,
      setItem: (k: string, v: string) => {
        sessionMap.set(k, v);
      },
    },
    localStorage: {
      getItem: (k: string) => localMap.get(k) ?? null,
      setItem: (k: string, v: string) => {
        localMap.set(k, v);
      },
    },
  };

  const origWindow = (globalThis as Record<string, unknown>).window;
  const origFetch = globalThis.fetch;
  (globalThis as Record<string, unknown>).window = fakeWindow;

  return {
    posted,
    sessionMap,
    localMap,
    fakeParent,
    dispatch(type: string, event: unknown) {
      for (const fn of listeners.get(type) || []) fn(event);
    },
    restore() {
      (globalThis as Record<string, unknown>).window = origWindow;
      globalThis.fetch = origFetch;
    },
  };
}

test('createMetaosWindowBridge 拒绝通配符 Origin，严格校验 source/origin/version，并在全部协议消息中透传 nonce', async () => {
  assert.throws(
    () => createMetaosWindowBridge({ parentOrigin: '*', basePath: '/demo' }),
    /禁止使用通配符/,
  );

  const env = setupFakeBrowser();
  try {
    let authedCount = 0;
    let lastVisible: boolean | null = null;
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ authenticated: true, tenantAdmin: true, firstAdmin: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch;

    const bridge = createMetaosWindowBridge({
      parentOrigin: 'http://metaos.meta-gravity.com',
      basePath: '/demo',
      activityThrottleMs: 60_000,
      onAuthenticated: () => {
        authedCount += 1;
      },
      onVisibilityChange: (visible) => {
        lastVisible = visible;
      },
      canClose: () => false,
    });

    bridge.start();
    assert.deepEqual(env.posted[0], {
      data: { type: 'metaos:app-ready', version: 1 },
      targetOrigin: 'http://metaos.meta-gravity.com',
    });

    // 非法 Origin 消息必须被静默忽略
    env.dispatch('message', {
      origin: 'http://evil.example.com',
      source: env.fakeParent,
      data: { type: 'metaos:host-visibility', version: 1, visible: false },
    });
    assert.equal(lastVisible, null);

    // 双协议兼容：来自同域 https 宿主的合法消息也应被接受并锁定回复到 https
    env.dispatch('message', {
      origin: 'https://metaos.meta-gravity.com',
      source: env.fakeParent,
      data: { type: 'metaos:host-visibility', version: 1, visible: true },
    });
    assert.equal(lastVisible, true);
    assert.equal(env.sessionMap.get('mg_metaos_parent_origin'), 'https://metaos.meta-gravity.com');

    // 合法 launch-ticket 交换：持久化 nonce 但绝不保存 ticket
    env.dispatch('message', {
      origin: 'http://metaos.meta-gravity.com',
      source: env.fakeParent,
      data: { type: 'metaos:launch-ticket', version: 1, ticket: 'secret-ticket-1', nonce: 'nonce-win-1' },
    });
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(authedCount, 1);
    assert.equal(env.sessionMap.get('mg_metaos_window_nonce'), 'nonce-win-1');
    assert.equal([...env.sessionMap.values()].some((v) => v.includes('secret-ticket-1')), false);

    // 校验 app-authenticated、app-dirty、app-activity（节流）、request-close 均带 nonce
    assert.ok(
      env.posted.some(
        (m) => m.data.type === 'metaos:app-authenticated' && m.data.version === 1 && m.data.nonce === 'nonce-win-1',
      ),
    );

    bridge.setDirty(true);
    assert.ok(
      env.posted.some(
        (m) => m.data.type === 'metaos:app-dirty' && m.data.nonce === 'nonce-win-1' && m.data.dirty === true,
      ),
    );

    // 连续触发 2 次用户操作，节流只上报 1 次 app-activity
    bridge.reportActivity();
    bridge.reportActivity();
    const activityEvents = env.posted.filter((m) => m.data.type === 'metaos:app-activity');
    assert.equal(activityEvents.length, 1);
    assert.equal(activityEvents[0]?.data.nonce, 'nonce-win-1');

    // request-close 返回 close-denied 且携带 nonce + request_id
    env.dispatch('message', {
      origin: 'http://metaos.meta-gravity.com',
      source: env.fakeParent,
      data: { type: 'metaos:request-close', version: 1, request_id: 'req-42' },
    });
    await new Promise((r) => setTimeout(r, 10));
    assert.ok(
      env.posted.some(
        (m) =>
          m.data.type === 'metaos:close-denied' &&
          m.data.nonce === 'nonce-win-1' &&
          m.data.request_id === 'req-42',
      ),
    );

    bridge.dispose();
  } finally {
    env.restore();
  }
});

test('ShellPreferences 持久化与非法值容错回退', () => {
  const env = setupFakeBrowser();
  try {
    saveShellPreferences({
      ...DEFAULT_SHELL_PREFERENCES,
      mode: 'dark',
      primaryColor: '#059669',
      navMode: 'side',
      showTabs: false,
    });
    const loaded = loadShellPreferences();
    assert.equal(loaded.mode, 'dark');
    assert.equal(loaded.primaryColor, '#059669');
    assert.equal(loaded.navMode, 'side');
    assert.equal(loaded.showTabs, false);

    // 损坏或非法颜色自动回退默认值
    env.localMap.set('mg_shell_preferences_v1', JSON.stringify({ primaryColor: 'not-a-color', navMode: 'invalid' }));
    const fallback = loadShellPreferences();
    assert.equal(fallback.primaryColor, DEFAULT_SHELL_PREFERENCES.primaryColor);
    assert.equal(fallback.navMode, DEFAULT_SHELL_PREFERENCES.navMode);
  } finally {
    env.restore();
  }
});
