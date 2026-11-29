import { postToShell } from '../platform/bridge.js';

export class HttpError extends Error {
  constructor(message, status, data) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.data = data;
  }
}

/**
 * 创建带 Cookie 的请求器。
 *
 * - credentials: include + no-store：iframe 内第三方 Cookie 必须显式携带
 * - 401 统一触发宿主会话失效通知，并抛错
 * - 错误消息优先取后端 { error | message }
 *
 * @param {{ basePath?: string, onUnauthorized?: () => void }} options
 */
export function createHttp({ basePath = '', onUnauthorized } = {}) {
  async function request(path, { method = 'GET', body, headers } = {}) {
    const res = await fetch(basePath + path, {
      method,
      credentials: 'include',
      cache: 'no-store',
      headers: body ? { 'Content-Type': 'application/json', ...(headers || {}) } : headers,
      body: body ? JSON.stringify(body) : undefined,
    });

    if (res.status === 401) {
      if (onUnauthorized) onUnauthorized();
      else postToShell('metaos:session-expired');
      throw new HttpError('会话已失效，请重新打开应用', 401, null);
    }

    const data = await res.json().catch(() => null);
    if (!res.ok) {
      const msg = (data && (data.error || data.message)) || `请求失败 (${res.status})`;
      throw new HttpError(msg, res.status, data);
    }
    return data;
  }

  return {
    request,
    get: (path) => request(path),
    post: (path, body) => request(path, { method: 'POST', body }),
    put: (path, body) => request(path, { method: 'PUT', body }),
    del: (path) => request(path, { method: 'DELETE' }),
  };
}
