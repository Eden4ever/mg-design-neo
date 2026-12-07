import type { IncomingMessage } from 'node:http';
import { computeBusinessUserId, shellError, type RuntimeIdentityClaims } from './types.ts';
import type { ShellStore } from './store.ts';
import { createRemoteJwksProvider, JwksVerifier, type JwksProvider } from './jwt.ts';

export interface RuntimeIdentityVerifierConfig {
  /** MetaOS OIDC issuer，仅用于计算复合业务用户 ID：SHA256(oidcIssuer):tenantId:subjectId。 */
  oidcIssuer: string;
  /** 目标应用编码，对应 X-MetaOS-Identity 的 aud 校验。 */
  applicationCode: string;
  /** Runtime 签名断言 issuer，默认 'metaos-runtime'。 */
  gatewayIdentityIssuer?: string;
  /** Runtime 公钥 JWKS 地址（未提供 jwksProvider 时必填）。 */
  gatewayJwksUri?: string;
  /** 可选自定义 JWKS 提供器（便于测试注入）。 */
  jwksProvider?: JwksProvider;
  /** 可选部署租户约束；配置后拒绝跨租户断言（403）。 */
  expectedTenantId?: string;
  /** 显式允许开发/测试 HTTP 获取 JWKS。 */
  allowInsecureHttp?: boolean;
}

/**
 * 被调用方（/integration/metaos/**）平台签名身份验签器（规范第 5 节）。
 * - 校验 RS256 签名、固定 issuer（metaos-runtime）、audience、有效期
 * - 强制要求 USER 身份（收到 SERVICE 返 403）、校验租户（不匹配返 403）
 * - 校验 HTTP method 与业务 path 绑定，并以 jti 原子防重放（重放返 401）
 * - 使用原 OIDC issuer 计算稳定复合业务用户标识，不与 metaos-runtime 混用
 */
export class RuntimeIdentityVerifier {
  private readonly store: ShellStore;
  private readonly oidcIssuer: string;
  private readonly applicationCode: string;
  private readonly gatewayIdentityIssuer: string;
  private readonly expectedTenantId?: string;
  private readonly verifier: JwksVerifier;

  constructor(store: ShellStore, config: RuntimeIdentityVerifierConfig) {
    this.store = store;
    this.oidcIssuer = config.oidcIssuer.replace(/\/+$/, '');
    this.applicationCode = config.applicationCode;
    this.gatewayIdentityIssuer = config.gatewayIdentityIssuer || 'metaos-runtime';
    this.expectedTenantId = config.expectedTenantId;

    const provider =
      config.jwksProvider ||
      (config.gatewayJwksUri
        ? createRemoteJwksProvider(config.gatewayJwksUri, Boolean(config.allowInsecureHttp))
        : createRemoteJwksProvider(`${this.oidcIssuer}/oauth2/jwks`, Boolean(config.allowInsecureHttp)));
    this.verifier = new JwksVerifier(provider);
  }

  async verifyRequest(
    req: Pick<IncomingMessage, 'headers' | 'method' | 'url'>,
    businessPath?: string,
  ): Promise<RuntimeIdentityClaims> {
    const rawHeader = req.headers['x-metaos-identity'];
    const token = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;
    if (!token) {
      throw shellError(401, 'runtime_identity_missing', '缺少平台签名身份头 X-MetaOS-Identity', {
        stage: 'runtime_verify',
      });
    }

    const actualMethod = (req.method || 'GET').toUpperCase();
    const actualPath = businessPath ?? new URL(req.url || '/', 'http://127.0.0.1').pathname;
    return this.verifyToken(token, { method: actualMethod, path: actualPath });
  }

  async verifyToken(
    token: string,
    request: { method: string; path: string; nowSec?: number },
  ): Promise<RuntimeIdentityClaims> {
    const { payload } = await this.verifier.verifyRs256(token, {
      issuer: this.gatewayIdentityIssuer,
      audience: this.applicationCode,
      nowSec: request.nowSec,
    });

    const actorType = String(payload.actor_type || payload.metaos_actor_type || '');
    if (actorType !== 'USER') {
      throw shellError(403, 'service_identity_forbidden', '该接口仅允许 USER 身份，禁止 SERVICE 身份访问', {
        stage: 'runtime_verify',
      });
    }

    const tenantId = String(payload.tenant_id || '');
    if (!tenantId) {
      throw shellError(401, 'runtime_tenant_missing', '平台签名身份缺少 tenant_id', { stage: 'runtime_verify' });
    }
    if (this.expectedTenantId && tenantId !== this.expectedTenantId) {
      throw shellError(403, 'runtime_tenant_mismatch', '平台签名身份租户与当前部署租户不匹配', {
        stage: 'runtime_verify',
      });
    }

    const boundMethod = String(payload.method || payload.http_method || '').toUpperCase();
    const boundPath = String(payload.path || payload.http_path || '');
    if (!boundMethod || boundMethod !== request.method.toUpperCase() || !boundPath || boundPath !== request.path) {
      throw shellError(401, 'runtime_binding_mismatch', '平台签名身份与当前请求的 HTTP 方法或路径不匹配', {
        stage: 'runtime_verify',
      });
    }

    const jti = String(payload.jti || '');
    if (!jti) {
      throw shellError(401, 'runtime_jti_missing', '平台签名身份缺少 jti', { stage: 'runtime_verify' });
    }
    const expMs = typeof payload.exp === 'number' ? payload.exp * 1000 : Date.now() + 60_000;
    const nowMs = request.nowSec ? request.nowSec * 1000 : Date.now();
    if (!(await this.store.repo.claimRuntimeJti(jti, expMs, nowMs))) {
      throw shellError(401, 'runtime_identity_replayed', '检测到重放的平台签名身份', { stage: 'runtime_verify' });
    }

    const subjectId = String(payload.sub || payload.subject_id || '');
    if (!subjectId) {
      throw shellError(401, 'runtime_subject_missing', '平台签名身份缺少用户标识', { stage: 'runtime_verify' });
    }
    const username = String(payload.username || payload.preferred_username || subjectId);
    const displayName = String(payload.display_name || payload.name || username);
    const applicationRoleCodes = Array.isArray(payload.application_role_codes)
      ? payload.application_role_codes.map(String)
      : [];

    return {
      issuer: this.gatewayIdentityIssuer,
      oidcIssuer: this.oidcIssuer,
      tenantId,
      subjectId,
      businessUserId: computeBusinessUserId(this.oidcIssuer, tenantId, subjectId),
      username,
      displayName,
      actorType: 'USER',
      applicationRoleCodes,
      jti,
      method: boundMethod,
      path: boundPath,
    };
  }
}
