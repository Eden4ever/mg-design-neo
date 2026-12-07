import { randomBytes } from 'node:crypto';
import type { IncomingMessage } from 'node:http';

export type LogLevel = 'info' | 'warn' | 'error';

export interface StructuredLogEntry {
  at: string;
  level: LogLevel;
  event: string;
  traceId?: string;
  stage?: string;
  method?: string;
  path?: string;
  status?: number;
  code?: string;
  upstreamStatus?: number;
  durationMs?: number;
  meta?: Record<string, unknown>;
}

export interface ShellLogger {
  info(entry: Omit<StructuredLogEntry, 'at' | 'level'>): void;
  warn(entry: Omit<StructuredLogEntry, 'at' | 'level'>): void;
  error(entry: Omit<StructuredLogEntry, 'at' | 'level'>): void;
}

const SENSITIVE_KEY_PATTERN =
  /(token|secret|password|authorization|cookie|delegation.?grant|code.?verifier|private.?key)/i;
const SENSITIVE_VALUE_PATTERN = /\b(mdg_|mdu_|eyJ[A-Za-z0-9_-]{10,}\.|Bearer\s+\S+|Basic\s+\S+)/g;

/** 递归脱敏任意对象/字符串，严格防止 MetaOS Token、delegation_grant、Secret、Cookie 进入日志（规范 6.2）。 */
export function redactSensitive(value: unknown, depth = 0): unknown {
  if (depth > 6) return '[TRUNCATED]';
  if (typeof value === 'string') {
    return value.replace(SENSITIVE_VALUE_PATTERN, '[REDACTED]');
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactSensitive(item, depth + 1));
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_PATTERN.test(key)) {
        out[key] = '[REDACTED]';
      } else {
        out[key] = redactSensitive(val, depth + 1);
      }
    }
    return out;
  }
  return value;
}

export function extractOrCreateTraceId(req: Pick<IncomingMessage, 'headers'>): string {
  const existing = req.headers['x-trace-id'] || req.headers['x-request-id'];
  const raw = Array.isArray(existing) ? existing[0] : existing;
  if (raw && raw.trim().length > 0 && raw.trim().length <= 128) return raw.trim();
  return randomBytes(12).toString('hex');
}

export function createJsonLogger(sink: (line: string) => void = (line) => console.log(line)): ShellLogger {
  function emit(level: LogLevel, entry: Omit<StructuredLogEntry, 'at' | 'level'>): void {
    const sanitized = redactSensitive({
      at: new Date().toISOString(),
      level,
      ...entry,
    });
    sink(JSON.stringify(sanitized));
  }

  return {
    info: (entry) => emit('info', entry),
    warn: (entry) => emit('warn', entry),
    error: (entry) => emit('error', entry),
  };
}

export const noopLogger: ShellLogger = {
  info() {},
  warn() {},
  error() {},
};
