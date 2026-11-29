/**
 * MetaOS v1.2 窗口运行时桥接。
 *
 * 平台契约集中在这里，各应用不再各写一份：
 * - app-ready / app-activity（15 秒节流）
 * - 30 秒会话心跳，401 或未认证时通知宿主会话失效
 * - 宿主 request-close → close-approved
 *
 * 所有消息都 post 到 PARENT_ORIGIN（与票据绑定的 Origin 逐字一致），
 * 接收侧同样只接受该 origin + window.parent 来源。
 *
 * 注意：本模块在 Node（构建脚本、单元测试）里也可以安全导入，
 * 因此所有浏览器 API 都做了存在性判断。
 */
const hasWindow = typeof window !== 'undefined';

export const PARENT_ORIGIN = hasWindow ? window.location.origin : '';
export const isEmbedded = hasWindow ? Boolean(window.parent && window.parent !== window) : false;

let windowNonce = '';
if (hasWindow) {
  try {
    windowNonce = JSON.parse(window.name || '{}').__metaosNonce || '';
  } catch {
    windowNonce = '';
  }
}

export function postToShell(type, extra) {
  if (!hasWindow || !isEmbedded) return;
  const payload = { type, version: 1, ...(windowNonce ? { nonce: windowNonce } : {}), ...(extra || {}) };
  window.parent.postMessage(payload, PARENT_ORIGIN);
}

/**
 * 注册桥接，返回清理函数。
 * @param {{ sessionUrl?: string, heartbeatMs?: number, activityThrottleMs?: number }} options
 */
export function installShellBridge(options = {}) {
  if (!hasWindow || !isEmbedded) return () => {};

  const sessionUrl = options.sessionUrl || '/token-one/sso/session';
  const heartbeatMs = options.heartbeatMs || 30000;
  const activityThrottleMs = options.activityThrottleMs || 15000;

  let lastActivity = 0;
  const onActivity = () => {
    const now = Date.now();
    if (now - lastActivity > activityThrottleMs) {
      lastActivity = now;
      postToShell('metaos:app-activity');
    }
  };

  const heartbeat = setInterval(async () => {
    if (document.hidden) return;
    try {
      const res = await fetch(sessionUrl, { credentials: 'include', cache: 'no-store' });
      const body = await res.json().catch(() => null);
      if (res.status === 401 || !body || !body.authenticated) postToShell('metaos:session-expired');
    } catch {
      /* 网络抖动，下一轮再试 */
    }
  }, heartbeatMs);

  const onMessage = (ev) => {
    if (ev.origin !== PARENT_ORIGIN || ev.source !== window.parent) return;
    const d = ev.data;
    if (d && d.version === 1 && d.type === 'metaos:request-close') {
      postToShell('metaos:close-approved', { request_id: String(d.request_id || '') });
    }
  };

  const onPageHide = () => clearInterval(heartbeat);

  window.addEventListener('pointerdown', onActivity, { passive: true });
  window.addEventListener('keydown', onActivity, { passive: true });
  window.addEventListener('message', onMessage);
  window.addEventListener('pagehide', onPageHide);

  return () => {
    clearInterval(heartbeat);
    window.removeEventListener('pointerdown', onActivity);
    window.removeEventListener('keydown', onActivity);
    window.removeEventListener('message', onMessage);
    window.removeEventListener('pagehide', onPageHide);
  };
}
