import { createPublicKey, createVerify, type JsonWebKey, type KeyObject } from 'node:crypto';
import { shellError } from './types.ts';

export interface JwtHeader {
  alg: string;
  kid?: string;
  typ?: string;
}

export interface JwtPayload {
  iss?: string;
  sub?: string;
  aud?: string | string[];
  azp?: string;
  exp?: number;
  iat?: number;
  jti?: string;
  sid?: string;
  nonce?: string;
  events?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface JwksKeySet {
  keys: Array<JsonWebKey & { kid?: string; use?: string; alg?: string }>;
}

export type JwksProvider = () => Promise<JwksKeySet>;

/**
 * 零依赖 RS256 JWT 解析与 JWKS 验签工具。
 * 遵循规范：不得跳过签名验证，禁止信任未验签 JWT 声明。
 */
export class JwksVerifier {
  private cachedKeys: Map<string, KeyObject> = new Map();
  private fallbackKey: KeyObject | null = null;
  private cachedAt = 0;
  private readonly provider: JwksProvider;
  private readonly cacheTtlMs: number;
  private readonly clockSkewSec: number;

  constructor(provider: JwksProvider, options?: { cacheTtlMs?: number; clockSkewSec?: number }) {
    this.provider = provider;
    this.cacheTtlMs = options?.cacheTtlMs ?? 5 * 60 * 1000;
    this.clockSkewSec = options?.clockSkewSec ?? 30;
  }

  async verifyRs256(
    token: string,
    expected?: {
      issuer?: string;
      audience?: string;
      nowSec?: number;
    },
  ): Promise<{ header: JwtHeader; payload: JwtPayload }> {
    const parts = token.split('.');
    if (parts.length !== 3) {
      throw shellError(401, 'invalid_jwt', 'JWT 格式无效');
    }
    const [encodedHeader, encodedPayload, encodedSig] = parts;
    const header = parseJsonSegment<JwtHeader>(encodedHeader, 'JWT Header 无效');
    const payload = parseJsonSegment<JwtPayload>(encodedPayload, 'JWT Payload 无效');

    if (header.alg !== 'RS256') {
      throw shellError(401, 'unsupported_jwt_alg', `仅支持 RS256 签名，收到 ${String(header.alg)}`);
    }

    const key = await this.resolveKey(header.kid);
    const verifier = createVerify('RSA-SHA256');
    verifier.update(`${encodedHeader}.${encodedPayload}`);
    verifier.end();
    const signature = Buffer.from(encodedSig, 'base64url');
    if (!verifier.verify(key, signature)) {
      throw shellError(401, 'invalid_jwt_signature', 'JWT 签名校验失败');
    }

    const nowSec = expected?.nowSec ?? Math.floor(Date.now() / 1000);
    if (typeof payload.exp !== 'number' || payload.exp + this.clockSkewSec <= nowSec) {
      throw shellError(401, 'jwt_expired', 'JWT 已过期');
    }
    if (typeof payload.iat === 'number' && payload.iat - this.clockSkewSec > nowSec) {
      throw shellError(401, 'jwt_not_yet_valid', 'JWT 签发时间晚于当前时间');
    }
    if (expected?.issuer && payload.iss !== expected.issuer) {
      throw shellError(401, 'invalid_jwt_issuer', 'JWT issuer 不匹配');
    }
    if (expected?.audience && !matchesAudience(payload.aud, expected.audience)) {
      throw shellError(401, 'invalid_jwt_audience', 'JWT audience 不匹配');
    }

    return { header, payload };
  }

  private async resolveKey(kid?: string): Promise<KeyObject> {
    const now = Date.now();
    if (this.cachedAt > 0 && now - this.cachedAt < this.cacheTtlMs) {
      const hit = kid ? this.cachedKeys.get(kid) : this.fallbackKey;
      if (hit) return hit;
    }

    await this.refresh();
    const key = kid ? this.cachedKeys.get(kid) : this.fallbackKey;
    if (!key) {
      throw shellError(401, 'unknown_signing_key', `未找到匹配的 JWKS 公钥${kid ? ` (${kid})` : ''}`);
    }
    return key;
  }

  private async refresh(): Promise<void> {
    let keySet: JwksKeySet;
    try {
      keySet = await this.provider();
    } catch (error) {
      throw shellError(503, 'jwks_unavailable', `获取 JWKS 公钥失败: ${(error as Error).message}`, {
        stage: 'jwks',
      });
    }
    const nextMap = new Map<string, KeyObject>();
    let firstKey: KeyObject | null = null;
    for (const jwk of keySet.keys || []) {
      if (jwk.use && jwk.use !== 'sig') continue;
      const keyObject = createPublicKey({ key: jwk, format: 'jwk' });
      if (!firstKey) firstKey = keyObject;
      if (jwk.kid) nextMap.set(jwk.kid, keyObject);
    }
    this.cachedKeys = nextMap;
    this.fallbackKey = firstKey;
    this.cachedAt = Date.now();
  }
}

export function createRemoteJwksProvider(jwksUri: string, allowInsecureHttp = false): JwksProvider {
  assertAllowedProtocol(jwksUri, allowInsecureHttp, 'jwks_uri');
  return async () => {
    const response = await fetch(jwksUri, { headers: { Accept: 'application/json' } });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    return (await response.json()) as JwksKeySet;
  };
}

export function assertAllowedProtocol(urlStr: string, allowInsecureHttp: boolean, label: string): URL {
  const parsed = new URL(urlStr);
  if (parsed.protocol === 'https:') return parsed;
  if (parsed.protocol === 'http:' && allowInsecureHttp) return parsed;
  throw shellError(500, 'insecure_http_disallowed', `${label} 必须使用 HTTPS（开发测试需显式开启 allowInsecureHttp）`);
}

function parseJsonSegment<T>(segment: string, errorMessage: string): T {
  try {
    return JSON.parse(Buffer.from(segment, 'base64url').toString('utf8')) as T;
  } catch {
    throw shellError(401, 'invalid_jwt', errorMessage);
  }
}

function matchesAudience(aud: string | string[] | undefined, expected: string): boolean {
  if (typeof aud === 'string') return aud === expected;
  if (Array.isArray(aud)) return aud.includes(expected);
  return false;
}
