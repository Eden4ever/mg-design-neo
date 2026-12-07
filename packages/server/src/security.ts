import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { shellError, type User } from './types.ts';

export function generateCsrfToken(): string {
  return randomBytes(24).toString('base64url');
}

/** 常量时间比对 Double-Submit CSRF Token，防止时序侧信道。 */
export function verifyCsrfToken(cookieToken: string, headerToken: string): boolean {
  if (!cookieToken || !headerToken) return false;
  const a = Buffer.from(cookieToken, 'utf8');
  const b = Buffer.from(headerToken, 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export interface RateLimiterOptions {
  /** 时间窗口（毫秒，默认 60000）。 */
  windowMs: number;
  /** 单窗口最大请求数（默认 30）。 */
  maxRequests: number;
}

/** 轻量滑动窗口限流器，用于保护票据交换、OIDC 登录回调等入口接口。 */
export class MemoryRateLimiter {
  private readonly windowMs: number;
  private readonly maxRequests: number;
  private readonly buckets = new Map<string, number[]>();

  constructor(options: Partial<RateLimiterOptions> = {}) {
    this.windowMs = options.windowMs ?? 60_000;
    this.maxRequests = options.maxRequests ?? 30;
  }

  check(key: string, now = Date.now()): { allowed: boolean; remaining: number; retryAfterSec: number } {
    const cutoff = now - this.windowMs;
    const history = (this.buckets.get(key) || []).filter((ts) => ts > cutoff);
    if (history.length >= this.maxRequests) {
      const oldest = history[0]!;
      const retryAfterSec = Math.max(1, Math.ceil((oldest + this.windowMs - now) / 1000));
      this.buckets.set(key, history);
      return { allowed: false, remaining: 0, retryAfterSec };
    }
    history.push(now);
    this.buckets.set(key, history);
    return { allowed: true, remaining: this.maxRequests - history.length, retryAfterSec: 0 };
  }
}

export function clientKeyFromRequest(req: IncomingMessage): string {
  const forwarded = req.headers['x-forwarded-for'];
  const first = Array.isArray(forwarded) ? forwarded[0] : forwarded?.split(',')[0];
  return (first || req.socket?.remoteAddress || 'unknown').trim();
}

/** 统一业务分页参数解析（默认 pageNum=1, pageSize=20, 上限 100）。 */
export function parsePageParams(
  url: URL,
  defaults?: { pageSize?: number; maxPageSize?: number },
): { pageNum: number; pageSize: number; offset: number; keyword: string } {
  const maxPageSize = defaults?.maxPageSize ?? 100;
  const rawPage = Number(url.searchParams.get('pageNum') || '1');
  const rawSize = Number(url.searchParams.get('pageSize') || String(defaults?.pageSize ?? 20));
  const pageNum = Number.isInteger(rawPage) && rawPage >= 1 && rawPage <= 100_000 ? rawPage : 1;
  const pageSize = Number.isInteger(rawSize) && rawSize >= 1 ? Math.min(rawSize, maxPageSize) : (defaults?.pageSize ?? 20);
  const keyword = (url.searchParams.get('keyword') || '').trim().slice(0, 100);
  return {
    pageNum,
    pageSize,
    offset: (pageNum - 1) * pageSize,
    keyword,
  };
}

/**
 * 业务数据范围助手（规范第 5 节）：
 * - 'self'：严格限定 tenantId + ownerUserId === user.businessUserId（管理员亦不可越权）
 * - 'tenant'：本租户范围（若非管理员仍可由业务按需降级为 self）
 */
export function buildDataScope(
  user: User,
  mode: 'self' | 'tenant' = 'self',
): { tenantId: string; ownerUserId?: string } {
  if (!user.tenantId || !user.businessUserId) {
    throw shellError(403, 'invalid_user_scope', '缺少有效租户或用户标识');
  }
  return mode === 'self'
    ? { tenantId: user.tenantId, ownerUserId: user.businessUserId }
    : { tenantId: user.tenantId };
}
