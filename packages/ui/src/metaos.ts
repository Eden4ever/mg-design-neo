export type MetaosAuthFailedCode =
  | 'invalid_ticket'
  | 'expired_ticket'
  | 'admission_denied'
  | 'identity_unavailable';

export interface MetaosWindowBridgeOptions {
  /** 固定配置的 MetaOS 宿主 Origin（支持单个或数组，禁止 '*'），默认同域自动兼容 http/https 双协议。 */
  parentOrigin: string | string[];
  /** 是否对标准端口（80/443）域名自动同时兼容 http 与 https 双协议（默认 true）。 */
  allowDualProtocol?: boolean;
  /** 壳后端基地址（含应用 basePath）。 */
  basePath: string;
  /** 可选初始窗口关联 nonce（若启动页跳转后已保存在 sessionStorage 会自动恢复；注意绝不保存 ticket）。 */
  windowNonce?: string;
  /** 真实用户活动上报节流间隔（毫秒，默认 15000）。 */
  activityThrottleMs?: number;
  onWindowContext?: (context: Record<string, unknown>) => void;
  onAuthenticated?: (result: { tenantAdmin: boolean; firstAdmin: boolean }) => void;
  onAuthFailed?: (error: Error) => void;
  onVisibilityChange?: (visible: boolean) => void;
  /** 收到 metaos:request-close 时决定是否允许关闭窗口；返回 false 时发送 close-denied。 */
  canClose?: () => boolean | Promise<boolean>;
}

export interface MetaosWindowBridge {
  start(): void;
  dispose(): void;
  setDirty(dirty: boolean): void;
  notifySessionEnded(): void;
  notifySessionExpired(): void;
  reportActivity(): void;
}

const WINDOW_NONCE_STORAGE_KEY = 'mg_metaos_window_nonce';
const PARENT_ORIGIN_STORAGE_KEY = 'mg_metaos_parent_origin';

function normalizeParentOrigin(parentOrigin: string): string {
  const trimmed = parentOrigin.trim();
  if (!trimmed || trimmed === '*') {
    throw new Error('parentOrigin 必须配置为固定 Origin，禁止使用通配符 *');
  }
  return new URL(trimmed).origin;
}

function resolveAllowedParentOrigins(
  parentOrigin: string | string[],
  allowDualProtocol = true,
): string[] {
  const list = Array.isArray(parentOrigin) ? parentOrigin : [parentOrigin];
  if (list.length === 0) {
    throw new Error('parentOrigin 必须配置为固定 Origin，禁止使用通配符 *');
  }
  const out: string[] = [];
  for (const item of list) {
    const origin = normalizeParentOrigin(item);
    if (!out.includes(origin)) out.push(origin);
    if (allowDualProtocol) {
      const parsed = new URL(origin);
      if (!parsed.port && (parsed.protocol === 'http:' || parsed.protocol === 'https:')) {
        const alt = `${parsed.protocol === 'https:' ? 'http:' : 'https:'}//${parsed.hostname}`;
        if (!out.includes(alt)) out.push(alt);
      }
    }
  }
  return out;
}

function readStoredParentOrigin(): string {
  if (typeof window === 'undefined') return '';
  try {
    return window.sessionStorage.getItem(PARENT_ORIGIN_STORAGE_KEY) || '';
  } catch {
    return '';
  }
}

function saveStoredParentOrigin(origin: string): void {
  if (typeof window === 'undefined' || !origin) return;
  try {
    window.sessionStorage.setItem(PARENT_ORIGIN_STORAGE_KEY, origin);
  } catch {
    // 忽略受限 iframe 的 Storage 异常
  }
}

function detectInitialParentOrigin(allowedOrigins: string[]): string | null {
  const stored = readStoredParentOrigin();
  if (stored && allowedOrigins.includes(stored)) return stored;
  if (typeof document !== 'undefined' && document.referrer) {
    try {
      const refOrigin = new URL(document.referrer).origin;
      if (allowedOrigins.includes(refOrigin)) return refOrigin;
    } catch {
      // ignore invalid referrer
    }
  }
  return null;
}

function readStoredWindowNonce(): string {
  if (typeof window === 'undefined') return '';
  try {
    return window.sessionStorage.getItem(WINDOW_NONCE_STORAGE_KEY) || '';
  } catch {
    return '';
  }
}

function saveStoredWindowNonce(nonce: string): void {
  if (typeof window === 'undefined' || !nonce) return;
  try {
    window.sessionStorage.setItem(WINDOW_NONCE_STORAGE_KEY, nonce);
  } catch {
    // 忽略无痕模式或受限 iframe 的 Storage 异常
  }
}

function mapAuthFailureCode(status: number, code?: string): MetaosAuthFailedCode {
  if (status === 403 || code === 'entry_denied' || code === 'account_disabled') return 'admission_denied';
  if (status === 410 || code === 'expired_ticket') return 'expired_ticket';
  if (status === 503 || status >= 500 || code === 'service_unavailable') return 'identity_unavailable';
  return 'invalid_ticket';
}

/** 向 MetaOS 宿主窗口发送协议版本 v1 消息，强制校验固定 targetOrigin（禁止 '*'）。 */
export function postToShell(
  type: string,
  extra: Record<string, unknown> = {},
  parentOrigin?: string,
): void {
  if (typeof window === 'undefined' || window.parent === window) return;
  const targetOrigin = normalizeParentOrigin(parentOrigin || window.location.origin);
  window.parent.postMessage({ type, version: 1, ...extra }, targetOrigin);
}

/** 启动页收到同一次票据后立即交给壳后端交换，绝不将票据写入 URL、Storage 或日志。 */
export async function exchangeLaunchTicket(
  basePath: string,
  ticket: string,
  nonce: string,
  parentOrigin?: string,
): Promise<{ tenantAdmin: boolean; firstAdmin: boolean }> {
  saveStoredWindowNonce(nonce);
  if (parentOrigin) saveStoredParentOrigin(parentOrigin);
  const normalizedBase = basePath.replace(/\/+$/, '');
  const response = await fetch(`${normalizedBase}/shell/sso/exchange`, {
    method: 'POST',
    credentials: 'include',
    cache: 'no-store',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ticket, nonce, ...(parentOrigin ? { parentOrigin } : {}) }),
  });
  if (!response.ok) {
    const payload = (await response.json().catch(() => ({}))) as { error?: string; message?: string };
    if (parentOrigin) {
      postToShell(
        'metaos:app-auth-failed',
        { nonce, code: mapAuthFailureCode(response.status, payload.error) },
        parentOrigin,
      );
    }
    throw new Error(payload.message || '票据交换失败');
  }
  const result = (await response.json()) as { tenantAdmin: boolean; firstAdmin: boolean };
  if (parentOrigin) {
    postToShell('metaos:app-authenticated', { nonce }, parentOrigin);
  }
  return result;
}

/**
 * 完整对齐线上 MetaOS Shell 的双向 postMessage 桥接器（规范 9.8 + 双协议 HTTP/HTTPS 兼容）：
 * - 严格校验 event.origin 属于固定白名单（含同域 http/https 双协议，禁止 '*'）、event.source === window.parent、version === 1
 * - 收到首个合法宿主消息后锁定 activeParentOrigin 并透传给 /shell/sso/exchange
 * - 处理 window-context、launch-ticket、request-close、host-visibility
 * - 按线上 Shell 校验要求在 app-dirty、app-activity、app-session-ended、session-expired、close-approved/denied 中携带同次启动 nonce
 * - 节流上报真实用户操作（metaos:app-activity），不靠轮询续期
 */
export function createMetaosWindowBridge(options: MetaosWindowBridgeOptions): MetaosWindowBridge {
  const allowedOrigins = resolveAllowedParentOrigins(options.parentOrigin, options.allowDualProtocol ?? true);
  let activeOrigin = detectInitialParentOrigin(allowedOrigins) || allowedOrigins[0]!;
  let originLocked = Boolean(detectInitialParentOrigin(allowedOrigins));
  const throttleMs = options.activityThrottleMs ?? 15_000;
  let lastActivitySentAt = 0;
  let lastNonce = options.windowNonce || readStoredWindowNonce();
  let dirty = false;
  let active = false;

  const postReadyToAllowed = () => {
    if (originLocked) {
      postToShell('metaos:app-ready', {}, activeOrigin);
      return;
    }
    for (const origin of allowedOrigins) {
      postToShell('metaos:app-ready', {}, origin);
    }
  };

  const onMessage = (event: MessageEvent) => {
    if (!allowedOrigins.includes(event.origin)) return;
    if (typeof window === 'undefined' || event.source !== window.parent) return;
    const data = event.data as Record<string, unknown> | null;
    if (!data || typeof data !== 'object' || data.version !== 1 || typeof data.type !== 'string') return;

    activeOrigin = event.origin;
    originLocked = true;
    saveStoredParentOrigin(activeOrigin);

    if (data.type === 'metaos:window-context') {
      options.onWindowContext?.(data);
      return;
    }

    if (data.type === 'metaos:launch-ticket') {
      const ticket = String(data.ticket || data.launch_ticket || '');
      const nonce = String(data.nonce || data.launch_ticket_nonce || '');
      if (!ticket || !nonce) return;
      lastNonce = nonce;
      saveStoredWindowNonce(nonce);
      void exchangeLaunchTicket(options.basePath, ticket, nonce, activeOrigin).then(
        (res) => options.onAuthenticated?.(res),
        (err: Error) => options.onAuthFailed?.(err),
      );
      return;
    }

    if (data.type === 'metaos:host-visibility') {
      options.onVisibilityChange?.(Boolean(data.visible));
      return;
    }

    if (data.type === 'metaos:request-close') {
      const nonce = String(data.nonce || lastNonce || '');
      const requestId = String(data.request_id || '');
      void Promise.resolve(options.canClose ? options.canClose() : !dirty).then((approved) => {
        postToShell(
          approved ? 'metaos:close-approved' : 'metaos:close-denied',
          { nonce, request_id: requestId },
          activeOrigin,
        );
      });
    }
  };

  const reportActivity = () => {
    if (!lastNonce) return;
    const now = Date.now();
    if (now - lastActivitySentAt < throttleMs) return;
    lastActivitySentAt = now;
    postToShell('metaos:app-activity', { nonce: lastNonce, at: now }, activeOrigin);
  };

  const onUserInteraction = () => reportActivity();

  return {
    start() {
      if (active || typeof window === 'undefined') return;
      active = true;
      window.addEventListener('message', onMessage);
      window.addEventListener('pointerdown', onUserInteraction, { passive: true });
      window.addEventListener('keydown', onUserInteraction, { passive: true });
      postReadyToAllowed();
    },
    dispose() {
      if (!active || typeof window === 'undefined') return;
      active = false;
      window.removeEventListener('message', onMessage);
      window.removeEventListener('pointerdown', onUserInteraction);
      window.removeEventListener('keydown', onUserInteraction);
    },
    setDirty(nextDirty: boolean) {
      dirty = nextDirty;
      if (!lastNonce) return;
      postToShell('metaos:app-dirty', { nonce: lastNonce, dirty }, activeOrigin);
    },
    notifySessionEnded() {
      if (!lastNonce) return;
      postToShell('metaos:app-session-ended', { nonce: lastNonce }, activeOrigin);
    },
    notifySessionExpired() {
      if (!lastNonce) return;
      postToShell('metaos:session-expired', { nonce: lastNonce }, activeOrigin);
    },
    reportActivity,
  };
}
