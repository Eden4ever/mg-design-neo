# MetaOS 应用接入与跨应用用户委托调用参考手册

> 本文档整理并归档了 MetaOS 平台两份核心接入规范：
> 1. **第一部分：MetaOS 应用接入 API 参考**（OIDC/OAuth2、用户上下文与目录集成、窗口启动协议、可选跨应用委托）
> 2. **第二部分：MetaOS 跨应用用户委托调用指南**（架构职责、双入口凭据策略、完整时序、数据中台验签、Postman 联调与独立 OIDC 调试）
> 3. **附录：与当前 `mg-design-neo` 公共壳实现的对照分析**
>
> **说明**：实际部署域名、网关路径和已发布版本以目标环境为准；路径以 MetaOS Issuer 根路径为基准，文中示例域名与凭据均为占位值。

---

## 目录

- [第一部分：MetaOS 应用接入 API 参考](#第一部分metaos-应用接入-api-参考)
  - [1. 接入边界](#1-接入边界)
  - [2. 通用约定与认证方式总览](#2-通用约定与认证方式总览)
  - [3. OAuth2 / OIDC 标准端点](#3-oauth2--oidc-标准端点)
  - [4. MetaOS 用户上下文与目录集成 API](#4-metaos-用户上下文与目录集成-api)
  - [5. Scope 与应用准入矩阵](#5-scope-与应用准入矩阵)
  - [6. 应用需要提供的回调端点](#6-应用需要提供的回调端点)
  - [7. 建议调用顺序](#7-建议调用顺序)
  - [8. SDK 与非 Java 实现](#8-sdk-与非-java-实现)
  - [9. 应用窗口启动 API](#9-应用窗口启动-api)
  - [10. 跨应用用户委托调用可选扩展](#10-跨应用用户委托调用可选扩展)
- [第二部分：MetaOS 跨应用用户委托调用指南](#第二部分metaos-跨应用用户委托调用指南)
  - [1. 身份和职责](#1-身份和职责)
  - [2. 两种入口与 Token 区分](#2-两种入口与-token-区分)
  - [3. 应用和用户授权](#3-应用和用户授权)
  - [4. 窗口用户委托流程](#4-窗口用户委托流程)
  - [5. 目标应用（数据中台）统一接收身份](#5-目标应用数据中台统一接收身份)
  - [6. 错误处理与按阶段定位](#6-错误处理与按阶段定位)
  - [7. 更新与验收清单](#7-更新与验收清单)
  - [8. 完整调用时序与接口职责](#8-完整调用时序与接口职责)
  - [9. Postman 模拟窗口委托链路](#9-postman-模拟窗口委托链路)
  - [10. 独立 OIDC 用户调用调试](#10-独立-oidc-用户调用调试)
- [附录：与当前 `mg-design-neo` 实现的差异对照](#附录与当前-mg-design-neo-实现的差异对照)

---

# 第一部分：MetaOS 应用接入 API 参考

本文供 Java、非 Java 和前后端分离应用查阅。“应用接入 API”包括：MetaOS 提供的 OIDC/OAuth2 协议端点、MetaOS 身份与目录集成端点、应用窗口服务端点，以及由接入应用自行提供、供 MetaOS 或浏览器调用的回调端点。

## 1. 接入边界

当前原生应用接入模型中：

- **MetaOS 负责**：用户、组织、登录、租户应用授权和用户应用角色分配。
- **接入应用负责**：角色定义、页面菜单、操作权限、接口权限及业务数据范围。

独立访问应用时通过 OIDC 取得用户身份，应用后端按需调用用户集成 API；从 MetaOS 完整身份窗口启动时，可消费一次性票据并绑定宿主会话，使用服务接口复核身份和查询目录。

```text
浏览器       -- OIDC 授权/退出导航 ----------> MetaOS Auth
应用后端     -- OIDC Token、UserInfo、集成 API -> MetaOS Auth
MetaOS Auth  -- Back-Channel Logout POST ----> 应用后端
浏览器       -- 应用自身登录/退出回调 ----------> 应用后端
```

**关键隔离约束**：

- MetaOS 用户 Access Token、ID Token、应用本地 JWT、MetaOS 管理员会话、服务端 Client Credentials Token 和 APISIX Runtime 身份断言各有用途，**不可互换**。
- 浏览器不得保存应用调用 MetaOS 的 Access Token 或 Refresh Token。
- `/api/v1/integration/*` 使用 MetaOS 用户 Access Token，不接受应用本地 JWT 或 `client_credentials` Token。
- `/api/v1/admin/*` 是 MetaOS 自身的管理 API，不是应用用户目录 API；应用读取目录须使用 `/api/v1/integration/directory/*`。

## 2. 通用约定与认证方式总览

| 项目 | 约定 |
| :--- | :--- |
| `issuer` | 如 `http://metaos.meta-gravity.com`，从环境配置获得；必须与 OIDC Discovery 的 `issuer` 完全一致 |
| 协议端点 | 先读取 `GET {issuer}/.well-known/openid-configuration`，不要把环境专属主机名写死在客户端 |
| 应用 Client ID | 从 MetaOS 应用中心的认证客户端配置取得；受管客户端通常为 `metaos-{application-code}` |
| 用户 Flow | Authorization Code + PKCE S256；机密客户端通过 HTTP Basic 认证 |
| 用户 Access Token | 当前外部应用为 Opaque/Reference Token；仅放应用后端，以 `Authorization: Bearer` 调用受保护接口 |
| ID Token | RS256 签名 JWT；用于验证一次 OIDC 登录及发起退出，不是 API Bearer Token |
| Refresh Token | 仅应用后端持有；当前外部客户端有效期 8 小时并轮换，**刷新必须串行** |
| 应用授权 Scope | Scope 先由 MetaOS 客户端批准，再由应用申请；有 Scope 不代表用户有应用入口资格或业务权限 |
| HTTP 方法 | GET 请求使用 URL 查询参数；Token 端点使用 `application/x-www-form-urlencoded` |
| 缓存 | 集成身份和目录响应为 `Cache-Control: no-store`；不应在共享缓存中保存 |
| 安全传输 | 生产环境使用 HTTPS；开发 HTTP 放行须为显式环境配置，不可作生产默认值 |

### 2.1 集成 API 的 Token 要求

- 必须使用已完成 Authorization Code 用户授权的 MetaOS 用户 Access Token。Auth 根据 Token 推导客户端对应的应用编码；调用方不能在请求中指定 `application_code` 或 `tenant_id` 来提升权限。
- 授权必须包含 `openid`，且账号与所属租户有效、用户对该应用仍有入口资格。
- 目录列表/详情另要求 `metaos.directory.read`；联系方式查询另要求 `metaos.directory.contact.read`。

### 2.2 接口认证方式总览

> HTTP Bearer 只是携带凭据的方式，不能据此判断凭据代表用户还是应用；服务 Token 不包含当前操作用户的身份。

| 接口或交互 | 调用方 | 认证或验证方式 |
| :--- | :--- | :--- |
| Discovery、JWKS | 应用后端或 OIDC 库 | 无需登录；核对固定 Issuer 与公钥来源 |
| `/oauth2/authorize` | 浏览器导航 | MetaOS 当前浏览器登录会话；结合 `state`、`nonce`、PKCE |
| `/oauth2/token`、`/oauth2/introspect`、`/oauth2/revoke` | 应用后端 | 客户端认证（HTTP Basic）；Token 请求另提交 `grant_type` |
| `/userinfo`、`/api/v1/integration/me`、`/api/v1/integration/directory/*` | 应用后端 | `Authorization: Bearer <用户 Access Token>` |
| `/api/v1/application-runtime/application-launch/consume`、`context`、`directory` | 应用后端 | `Authorization: Bearer <服务 Token>`；另校验票据或绑定的 `username` 与 `metaos_sid` |
| `/api/v1/application-runtime/user-delegation/token` | 应用后端 | 服务 Bearer + 服务端保存的 `delegation_grant`（见第 10 节） |
| `/api/v1/runtime/{target_application}/**` | 应用后端 | USER API 使用用户 Access Token 或单次 `mdu`；SERVICE Token 仅用于允许 SERVICE 的 API，不代表当前用户 |
| 桌面启动应用与宿主活动上报 | MetaOS Shell 浏览器 | BFF 或 Auth 浏览器会话 Cookie；写请求携带对应 CSRF Token |
| `/connect/logout` | 浏览器导航 | 已登记的 OIDC 退出参数、`id_token_hint` 与退出 `state` |
| 应用后台登出通知地址 | MetaOS Auth → 应用后端 | 表单中的签名 `logout_token`，应用验签；不要求服务 Bearer |
| iframe 与 Shell 的 `postMessage` | 父子窗口 | 固定 Origin、具体窗口 Source、协议版本与对应 `nonce`/`request_id`；不传服务 Token |

应用 OIDC 客户端通常为 `metaos-<application-code>`，SERVICE 客户端通常为 `metaos-<application-code>-service`，两者凭据分别管理。

## 3. OAuth2 / OIDC 标准端点

准确路径优先使用 Discovery 字段。当前常见发布路径：

| 方法 | 路径 / Discovery 字段 | 认证 | 用途 |
| :--- | :--- | :--- | :--- |
| `GET` | `/.well-known/openid-configuration` | 无 | 发现授权、Token、JWKS、UserInfo、退出等端点 |
| `GET` | `/oauth2/jwks` (`jwks_uri`) | 无 | 获取公钥；按缓存策略拉取，不应每次请求都重拉 |
| `GET` | `/oauth2/authorize` (`authorization_endpoint`) | 浏览器用户会话 | 认证用户并完成授权码流程 |
| `POST` | `/oauth2/token` (`token_endpoint`) | Client Basic | 授权码换用户 Token、Refresh Token 续期、或 `client_credentials` 获取服务 Token |
| `GET` | `/userinfo` (`userinfo_endpoint`) | 用户 Access Token | 获取 OIDC 标准用户信息 |
| `POST` | `/oauth2/introspect` | Client Basic | 后端内省自身客户端持有的 Opaque Token |
| `POST` | `/oauth2/revoke` | 客户端认证 | 撤销 Token（以环境实际 Discovery 为准） |
| `GET` | `/connect/logout` (`end_session_endpoint`) | 浏览器导航 + `id_token_hint` | 应用发起 OIDC RP-Initiated Logout |

### 3.1 Discovery

```http
GET /.well-known/openid-configuration
Accept: application/json
```

至少读取并校验 `issuer`、`authorization_endpoint`、`token_endpoint`、`jwks_uri`、`userinfo_endpoint`（使用 OIDC 退出时另读 `end_session_endpoint`）。当前 SDK 校验协议端点与 Issuer 同源。

### 3.2 获取授权码

应用后端创建一次性登录事务，保存 `state`、`nonce`、PKCE `code_verifier`、回调地址和过期时间。浏览器顶层导航：

```http
GET {authorization_endpoint}?
  response_type=code&
  client_id={client_id}&
  redirect_uri={url_encoded_registered_redirect_uri}&
  scope=openid%20profile%20metaos.directory.read&
  state={random_state}&
  nonce={random_nonce}&
  code_challenge={base64url_sha256_verifier}&
  code_challenge_method=S256
```

要点：

- `redirect_uri` 须与客户端登记地址完全匹配。
- `code_challenge` 是 `code_verifier` 的 SHA-256 无填充 Base64URL 编码。
- `state` 和 `nonce` 每次随机生成，绑定服务端一次性事务。
- 正常 SSO 不附加 `prompt=login`，仅明确重新认证时使用。
- 不可由 `profile` Scope 推断租户目录、邮箱或应用角色已授权。
- 回调携带协议 `error` 时不得继续兑换 Token。

### 3.3 授权码兑换 Token

回调先原子读取并消费登录事务，校验 `state`、过期时间与回调上下文：

```http
POST {token_endpoint}
Authorization: Basic BASE64(client_id:client_secret)
Content-Type: application/x-www-form-urlencoded

grant_type=authorization_code&code={code}&redirect_uri={registered_redirect_uri}&code_verifier={original_code_verifier}
```

典型响应：

```json
{
  "access_token": "<opaque-user-access-token>",
  "token_type": "Bearer",
  "expires_in": 300,
  "refresh_token": "<server-side-only-refresh-token>",
  "scope": "openid profile metaos.directory.read",
  "id_token": "<signed-id-token>"
}
```

**同一 `/oauth2/token` 端点下的用户 Token 与服务 Token 区别**：

| 流程 | `grant_type` | 返回凭据 | 后续用途与复用 |
| :--- | :--- | :--- | :--- |
| 用户 OIDC 登录 | `authorization_code` | 用户 Access Token（按配置含 ID Token、Refresh Token） | 后端缓存，调用 UserInfo 与集成 API；临近到期按需刷新 |
| 用户 Token 刷新 | `refresh_token` | 新用户 Access Token + 轮换后的 Refresh Token | 服务端串行刷新并原子保存，不重放旧 Refresh Token |
| 窗口应用服务认证 | `client_credentials` | 服务 Access Token | 调用票据消费、窗口上下文、目录代理及可选委托兑换；按 `expires_in` 缓存复用，无 Refresh Token |

### 3.4 ID Token 验证

使用 Discovery 的 JWKS 验签，检查预期算法（当前 RS256）、`iss`、`aud`（必要时 `azp`）、`exp`、`iat`、`nonce`（有 `at_hash` 时同步校验）。业务侧以 `(issuer, sub)` 作为外部身份映射键，不可用 `preferred_username` 或 `name` 作主键。

| 声明 | 含义 | 使用约束 |
| :--- | :--- | :--- |
| `iss` | MetaOS Issuer | 精确匹配已配置 Issuer |
| `sub` | 不可变的用户 ID | 与 `/userinfo.sub`、`/integration/me.user.id`、`consume.subject_id` 一致 |
| `aud` | OIDC 客户端受众 | 应包含本应用 Client ID |
| `azp` | 授权方客户端 | 多受众场景应校验 |
| `nonce` | 本次登录随机值 | 须与服务端事务一致 |
| `sid` | MetaOS 会话标识 | 用于单会话退出关联，不可当作用户 ID |
| `auth_time` | 用户最近认证时间 | 用于限制认证新鲜度或计算绝对会话期限 |
| `exp` / `iat` | 到期与签发时间 | 限制时钟偏差并保持服务器时钟同步 |

### 3.5 UserInfo

```http
GET {userinfo_endpoint}
Authorization: Bearer {user_access_token}
Accept: application/json
```

```json
{
  "sub": "<immutable-user-id>",
  "preferred_username": "alice",
  "name": "Alice"
}
```

须核对 `UserInfo.sub === ID Token.sub`。平台上下文走 `/api/v1/integration/me`，联系信息走 `contacts` 接口。

### 3.6 内省 Opaque Token

```http
POST /oauth2/introspect
Authorization: Basic BASE64(client_id:client_secret)
Content-Type: application/x-www-form-urlencoded

token={opaque_token}
```

须检查 `active=true` 及客户端、主体类型、Scope、Audience、租户等约束。

### 3.7 Refresh Token

Access Token（通常 5 分钟）临近到期且确有受保护请求时，串行加锁刷新（Refresh Token 通常 8 小时并轮换）：

```http
POST {token_endpoint}
Authorization: Basic BASE64(client_id:client_secret)
Content-Type: application/x-www-form-urlencoded

grant_type=refresh_token&refresh_token={current_refresh_token}
```

成功后原子保存新 Access Token、过期时间及轮换后的 Refresh Token；失败（过期或撤销）时清除应用会话并要求重新 OIDC 登录。

### 3.8 撤销 Token

以 Discovery 实际公开的 `revocation_endpoint` 为准，不可硬编码 `/oauth2/revoke`：

```http
POST {revocation_endpoint}
Authorization: Basic BASE64(client_id:client_secret)
Content-Type: application/x-www-form-urlencoded

token={token_to_revoke}&token_type_hint=refresh_token
```

撤销单个 Token 不等于结束 MetaOS 浏览器会话。

### 3.9 RP-Initiated Logout

应用普通退出默认仅清理本地会话；窗口内不自行导航平台登录/退出页。仅明确需要平台联动退出的独立流程中，先清本地会话再顶层导航：

```http
GET {end_session_endpoint}?
  id_token_hint={url_encoded_id_token}&
  post_logout_redirect_uri={url_encoded_registered_logout_uri}&
  state={random_logout_state}
```

`post_logout_redirect_uri` 须为已登记地址；`state` 须服务端一次性校验消费。OIDC 退出仅影响 `sid` 关联的平台会话，不影响其他浏览器的独立会话。

## 4. MetaOS 用户上下文与目录集成 API

统一由应用后端以 `Authorization: Bearer {user_access_token}` 调用，响应带 `Cache-Control: no-store`。

### 4.1 获取当前用户、租户、组织、角色和权限

```http
GET /api/v1/integration/me
Authorization: Bearer {user_access_token}
Accept: application/json
```

响应结构：

```json
{
  "user": {
    "id": "<immutable-user-id>",
    "username": "alice",
    "display_name": "Alice"
  },
  "principal_scope": "TENANT",
  "tenant": {
    "id": "<tenant-id>",
    "code": "tenant-a",
    "name": "Tenant A"
  },
  "active_organization": {
    "id": "<organization-id>",
    "organization_id": "<organization-id>",
    "name": "Operations",
    "tenant_id": "<tenant-id>"
  },
  "roles": [
    {
      "id": "<role-id>",
      "code": "operator",
      "name": "Operator",
      "role_type": "APPLICATION",
      "application_code": "orders-service",
      "effective": true
    }
  ],
  "applications": ["orders-service"],
  "pages": ["page:orders-service:orders"],
  "actions": ["action:orders-service:orders:read"],
  "apis": ["api:orders-service:orders:read"],
  "permissions": [
    "app:orders-service",
    "page:orders-service:orders",
    "action:orders-service:orders:read",
    "api:orders-service:orders:read"
  ],
  "session_policy": { "idle_minutes": 30, "max_hours": 8 },
  "context_version": "<version>"
}
```

关键字段约束：

- `user.id`：不可变用户 ID，作身份映射主键；`username`/`display_name` 可变。
- `principal_scope`：`TENANT` 或 `PLATFORM`（平台主体 `tenant` 可能为 `null`）。
- `roles[].effective`：**必须为 `true`** 才可作有效角色；注意平台角色可能被投影，不可假设所有项 `role_type` 均为 `APPLICATION`。
- 常见状态码：`200`（正常）、`401`（清本地会话重登）、`403`（停用/无入口，展示无权而非死循环重登）、`5xx`（提示服务不可用，**不得 fail-open**）。

### 4.2 用户目录列表与详情

```http
GET /api/v1/integration/directory/users?keyword=ali&pageNum=1&pageSize=20
GET /api/v1/integration/directory/users/{user_id}
Authorization: Bearer {user_access_token}
```

需 `metaos.directory.read`。租户范围自动从当前用户推导，列表响应：

```json
{
  "items": [
    {
      "id": "<immutable-user-id>",
      "username": "alice",
      "name": "Alice",
      "org_id": "<default-organization-id>",
      "active_org_id": "<active-organization-id>",
      "enabled": true
    }
  ],
  "total": 1,
  "pageNum": 1,
  "pageSize": 20
}
```

详情返回单个对象（不包在 `items` 中），不含密码、邮箱、电话等敏感字段。

### 4.3 组织目录列表与详情

```http
GET /api/v1/integration/directory/organizations?keyword=oper&pageNum=1&pageSize=20
GET /api/v1/integration/directory/organizations/{organization_id}
Authorization: Bearer {user_access_token}
```

需 `metaos.directory.read`。列表项含 `id`、`parent_id`、`code`、`name`、`display_name`；注意**组织详情当前仅返回 `id` 和 `parent_id`**（不含 `code`/`name`/`display_name`），展示名称需从列表查找或本地受控缓存。

### 4.4 用户联系方式

```http
GET /api/v1/integration/directory/contacts/{user_id}
Authorization: Bearer {user_access_token}
```

须同时获批并申请 `metaos.directory.read` 和 `metaos.directory.contact.read`，仅支持按 `user_id` 单查，返回 `{ "id", "name", "email" }`，不应批量缓存或长期保留。

### 4.5 目录通用参数与错误

| 参数 | 类型 | 默认值 | 约束 |
| :--- | :--- | :--- | :--- |
| `keyword` | string | `""` | 最大长度 100 |
| `pageNum` | integer | `1` | `1` – `100000` |
| `pageSize` | integer | `20` | `1` – `100` |

错误码：`400` 参数不合法；`401` Token 无效；`403` 缺 Scope/准入/租户不可用；`404` 未知资源或租户内不存在。以 HTTP 状态码为准，不解析 Spring 异常文本。

## 5. Scope 与应用准入矩阵

| 能力 | 客户端允许 Scope | 请求申请 Scope | 用户准入条件 |
| :--- | :--- | :--- | :--- |
| OIDC 登录 | `openid` | `openid` | 客户端有效；用户通过登录并获准该应用 |
| UserInfo | `openid` | `openid`（可带 `profile`） | 该客户端签发的有效用户 Access Token |
| 当前集成上下文 `/integration/me` | `openid` | `openid` | 用户当前可进入 Token 所属应用 |
| 用户/组织目录 | `metaos.directory.read` | `openid metaos.directory.read` | 同上，且用户属于有效租户 |
| 用户邮箱 | `metaos.directory.contact.read` | `openid metaos.directory.read metaos.directory.contact.read` | 同上，且有联系方式额外授权 |

## 6. 应用需要提供的回调端点

以下端点由**接入应用实现**：

| 应用端点 | 调用方 | 用途与安全责任 |
| :--- | :--- | :--- |
| `GET {redirect_uri}`（如 `/login/oauth2/code/metaos`） | 浏览器携带授权码返回 | 原子消费登录事务与 `state`；后端用 `code` + PKCE `verifier` 换 Token；验签 ID Token 后建本地会话 |
| `POST {backchannel_logout_uri}`（如 `/oidc/backchannel-logout`） | MetaOS Auth 服务器 | 接收 `application/x-www-form-urlencoded` 的 `logout_token`；验签与声明校验，按 `sid` 幂等撤销本地会话 |
| `GET {logout_uri}`（如 `/signed-out`） | 浏览器从退出端点返回 | 校验消费一次性退出 `state`，跳转到固定本地页（禁止开放重定向） |

Back-Channel Logout 请求形态：

```http
POST /oidc/backchannel-logout
Content-Type: application/x-www-form-urlencoded

logout_token={signed_logout_jwt}
```

- RS256 签名，含 `iss`、`aud`、短时 `iat`/`exp`、`jti`、`sid` 和标准 `events` 声明，**不含 `nonce`**。
- 应用需把 `sid` 映射到本地会话，**持久记录已处理 `jti`**，确保重复通知不会注销更新后的新会话。
- 成功/重复返回 `2xx`；校验失败返回 `4xx`；暂时不可用返回 `5xx` 供重试；禁止把原文写入日志。

## 7. 建议调用顺序

1. 应用服务端读取 Discovery 和 JWKS。
2. 浏览器导航到 `authorize`（带 `state` + `nonce` + PKCE）。
3. MetaOS 登录/准入后浏览器回到应用 callback。
4. 服务端校验并一次性消费事务，以 `code` + `verifier` 调用 `token`。
5. 验证 ID Token，调用 UserInfo 核对 `sub`，调用 `/api/v1/integration/me` 获取平台上下文。
6. 应用签发本地会话/JWT；后续业务 API 使用本地凭据与本地授权。
7. 需要目录时，服务端以用户 Access Token 调用目录 API。
8. Token 临近到期时按需串行刷新；应用退出清本地会话，仅明确需要时发起平台 OIDC 退出。
9. 收到 Back-Channel Logout 时按 `sid` 撤销本地会话。

> MetaOS Access Token 和 Refresh Token 只在应用后端使用，不得进入 URL、`localStorage`/`sessionStorage` 或应用签发给浏览器的本地 JWT。

## 8. SDK 与非 Java 实现

- **Java OIDC SDK/Starter**：处理 Discovery、PKCE、换 Token、验签 ID Token、UserInfo、刷新、构造退出 URL、验签 Back-Channel Logout；不自动做 `/integration/me`、目录查询及本地 RBAC。
- **Java Runtime SDK**：`ApplicationRuntimeClient` / `MetaosGatewayClient` 与目标应用验签 Starter：
  - Boot 3 / Java 17 调用方：`com.metaos:metaos-runtime-spring-boot-3-starter:0.1.0`
  - Boot 3 / Java 17 被调用方：`com.metaos:metaos-application-spring-boot-3-starter:0.1.0`
  - Boot 4 调用方：`metaos-runtime-spring-boot-starter`（不可与 Boot 3 模块混装）
- **非 Java 应用（如 Node.js / TypeScript）**：使用成熟 OIDC/OAuth2 库实现标准协议，并按第 9、10 节 HTTP 契约直接实现窗口启动与跨应用委托。

## 9. 应用窗口启动 API

仅适用于已上线且获准的 **`NATIVE + OIDC + WINDOW`** 应用（可与独立 OIDC 登录并存）。以下接口返回原始 JSON，不套业务外层。

### 9.1 桌面启动应用（MetaOS Shell 发起）

```http
POST /api/v1/applications/{id}/launch
Cookie: <METAOS_BFF_SESSION>
X-CSRF-TOKEN: <同一BFF会话的CSRF令牌>
```

满足 `NATIVE + OIDC + WINDOW` 时响应增加：

```json
{
  "launch_protocol_version": 1,
  "launch_ticket": "<43字符票据>",
  "launch_ticket_nonce": "<43字符 nonce>",
  "launch_ticket_expires_at": 1762760000000
}
```

### 9.2 获取应用服务 Token

独立 SERVICE 客户端（通常为 `metaos-<application-code>-service`），不可复用用户 OIDC 客户端密钥：

```http
POST /oauth2/token
Authorization: Basic BASE64(service_client_id:service_client_secret)
Content-Type: application/x-www-form-urlencoded

grant_type=client_credentials&scope=metaos.application-launch.ticket%20metaos.application-launch.directory&tenant_id=default
```

```json
{
  "access_token": "<service-access-token>",
  "token_type": "Bearer",
  "expires_in": 300,
  "scope": "metaos.application-launch.ticket metaos.application-launch.directory"
}
```

- 按 `(client, tenant_id, scope)` 在服务端缓存复用，参考实现提前 30 秒续取，无 Refresh Token。
- `consume` / `context` / 委托兑换需 `metaos.application-launch.ticket` Scope；`directory` 需 `metaos.application-launch.directory` Scope；Audience 均含 `metaos-platform`。

### 9.3 消费一次性启动票据

应用后端使用服务 Token 调用（Scope: `metaos.application-launch.ticket`）：

```http
POST /api/v1/application-runtime/application-launch/consume
Authorization: Bearer <service-access-token>
Content-Type: application/json

{
  "ticket": "<ticket>",
  "nonce": "<nonce>",
  "parent_origin": "http://metaos.meta-gravity.com",
  "child_origin": "http://test.data.meta-gravity.com"
}
```

关键响应字段：

```json
{
  "application_id": "<应用不可变ID>",
  "application_code": "data-governance",
  "tenant_id": "default",
  "subject_id": "<用户不可变ID>",
  "username": "develop001",
  "metaos_sid": "<启动本窗口的宿主SID>",
  "application_role_codes": ["report-reader"],
  "active_organization_id": "<活动组织ID>",
  "session_policy": { "idle_minutes": 30, "max_hours": 8 },
  "host_session": {
    "active": true,
    "created_at": 1794876000000,
    "last_activity": 1794876060000,
    "expires_at": 1794877860000,
    "absolute_deadline": 1794904800000
  },
  "delegation_grant": "<仅保存在应用后端>"
}
```

要点：

- 票据默认 45 秒有效、只能消费一次；顶层 `expires_at` 是票据到期时间，`host_session.expires_at` 才是宿主空闲截止时间。
- 身份等式：`consume.subject_id == context.user.id == /api/v1/integration/me.user.id == ID Token.sub == /userinfo.sub`。应用须以 `(issuer, tenant_id, subject_id)` 识别用户，不得按 `username` 关联。
- `parent_origin` / `child_origin` 须由后端固定配置，不含路径。
- 不可将 `delegation_grant` 或完整上游响应透传浏览器。

### 9.4 运行期身份与宿主会话复核

```http
POST /api/v1/application-runtime/application-launch/context
Authorization: Bearer <service-access-token>
Content-Type: application/json

{
  "username": "<username>",
  "metaos_sid": "<metaos_sid>"
}
```

平台同步校验：应用仍为 `PUBLISHED` 且为 `NATIVE + OIDC + WINDOW`、用户和租户有效、用户仍有入口权限、且**启动该窗口的具体 Auth 浏览器会话**（SID、会话版本、空闲时间、绝对上限）仍有效。参考实现可缓存不超过 30 秒。

### 9.5 窗口目录代理

```http
POST /api/v1/application-runtime/application-launch/directory
Authorization: Bearer <service-access-token>
Content-Type: application/json

{
  "username": "<服务端会话中的username>",
  "metaos_sid": "<服务端会话中的宿主SID>",
  "resource": "users",
  "keyword": "",
  "pageNum": 1,
  "pageSize": 20
}
```

需 `metaos.application-launch.directory` Scope。`resource` 支持 `users`、`organizations`、`contacts`；单查传 `id`，`contacts` 必传用户 ID。

### 9.6 错误与重试规则

- 服务接口 `401` 可能是服务 Token 过期，也可能是宿主会话失效；`403` 可能是 Scope/Audience/租户或准入问题。**不能仅凭单个状态码把所有用户踢下线**。
- 服务 Token 过期 → 重新获取服务 Token；宿主明确撤销/准入失败 → 终止对应用户会话；超时/网络错误/`503` → 按暂时不可用处理。
- 票据具一次性语义，超时不可假定可重试，应由 Shell 重新启动签发新票据。

### 9.7 应用自行提供的交换与会话接口

```http
POST /sso/embedded/exchange
Content-Type: application/json

{ "ticket": "<同次启动的ticket>", "nonce": "<同次启动的nonce>" }
```

由浏览器调用应用后端，后端持服务 Token 调 `consume`，校验后签发本地 Session/JWT，不返回任何 MetaOS Token 或 `delegation_grant`。

### 9.8 父子窗口 `postMessage` 协议与嵌入限制

| 方向 | 消息类型 | 用途 |
| :--- | :--- | :--- |
| Shell → iframe | `metaos:window-context` | 告知窗口上下文 |
| iframe → Shell | `metaos:app-ready` | 子应用协议已就绪 |
| Shell → iframe | `metaos:launch-ticket` | 下发同次启动的票据与 `nonce` |
| iframe → Shell | `metaos:app-authenticated` / `metaos:app-auth-failed` | 报告本地会话建立结果 |
| iframe → Shell | `metaos:app-dirty` | 报告未保存状态 |
| iframe → Shell | `metaos:app-session-ended` / `metaos:session-expired` | 报告应用退出或身份失效 |
| Shell → iframe | `metaos:request-close` | 请求子应用确认是否允许关闭 |
| iframe → Shell | `metaos:close-approved` / `metaos:close-denied` | 携带对应 `nonce` 与 `request_id` 回应关闭请求 |
| iframe → Shell | `metaos:app-activity` | 真实用户操作的节流活动上报 |
| Shell → iframe | `metaos:host-visibility` | 控制显示/隐藏时的轮询（不代表授权） |

安全要求：

- 严格校验固定 `Origin`、具体窗口 `source`、`version: 1` 及 `nonce`/`request_id`，**禁止 `targetOrigin='*'`**。
- 票据仅存于内存消息与本地交换请求，不进 URL、`localStorage` 或日志。
- 应用响应头须配置固定 MetaOS Origin 的 CSP `frame-ancestors`，并移除冲突的 `X-Frame-Options`。

### 9.9 窗口会话与退出规则

- 窗口会话以 `host_session` 为准，不使用独立应用空闲计时提前结束；参考实现约每 30 秒探测，页面隐藏时暂停、恢复时立即检查。
- 轮询与服务 Token 刷新不续期用户活动，须通过 `metaos:app-activity` 节流上报真实用户操作。
- 应用普通退出只清本地会话并发送 `metaos:app-session-ended`，不结束宿主会话、不自动重连。
- 仅由窗口票据建立的会话可能无 OIDC 授权记录，不保证收到 Back-Channel Logout，因此不能只依赖后台登出通知，必须结合宿主会话复核。

## 10. 跨应用用户委托调用可选扩展

详细规范、架构、验签与调试步骤见下方第二部分。核心调用契约如下：

- **兑换单次调用凭据**：`POST /api/v1/application-runtime/user-delegation/token`（Bearer `<service-access-token>` + `{ delegation_grant, target_application, method, path }`）→ 返回 `mdu_...`（最长 30 秒、一次性、`single_use: true`）。
- **调用目标受治理 API**：`GET/POST ... {{metaos_runtime}}/api/v1/runtime/{target_application}{path}`（Bearer `<mdu_... 或 独立 OIDC user_access_token>`）。

---

# 第二部分：MetaOS 跨应用用户委托调用指南

> **适用场景**：用户在应用 A 点击查询，A 后端代表当前用户调用数据中台等目标应用，并按当前用户过滤结果。

## 1. 身份和职责

```text
用户 → 应用 A 本地登录校验
     → A 后端取得当前用户调用凭据
     → MetaOS APISIX Runtime 校验用户、调用应用、租户与接口权限
     → 签名 X-MetaOS-Identity
     → 目标应用（数据中台）验签、防重放、建立本次请求的当前用户上下文
     → 检查本地菜单权限，以可信所属用户 ID 查询
```

- 当前用户来自 A 后端已验证的登录会话；浏览器和 A 传来的 `userId`、`ownerUserId`、用户名请求头**绝不能**作为身份依据。
- 目标应用无需建立浏览器登录会话，也无需用户先打开目标应用。
- 平台检查 `USER` 调用许可；目标应用按本地角色定义检查业务权限并落实数据过滤。`SERVICE` Token 只代表调用应用，不能作为用户级接口的最终调用身份。

## 2. 两种入口与 Token 区分

| 应用 A 的登录方式 | 发起用户调用的凭据 |
| :--- | :--- |
| **标准 OIDC**（`embedded=false`） | 后端保存并按需串行刷新的用户 Access Token；Scope / Audience 须满足目标 API |
| **NATIVE + OIDC + WINDOW**（`embedded=true`） | 票据消费成功后后端保存 `delegation_grant`，每次用服务 Token 兑换一次性 `mdu_...` |

> 窗口用户委托是 MetaOS 的应用运行时协议扩展，不是标准 OAuth2 Token Exchange Grant，也不改变 `/oauth2/token` 现有授权类型，且不会给 iframe 暴露 MetaOS 用户 Token。

### 2.1 `/oauth2/token` 的三类授权与复用规则

| 请求场景 | `grant_type` | Token 身份 | 有效期与复用规则 |
| :--- | :--- | :--- | :--- |
| 应用打开后的 OIDC 登录 | `authorization_code` | 当前用户 Access Token | 通常 5 分钟；有效期内复用，临近到期且有请求时用 Refresh Token 刷新 |
| OIDC 登录续期 | `refresh_token` | 新的用户 Access Token | 轮换后的 Refresh Token 原子保存，**禁止并发重复刷新** |
| 窗口票据消费及委托服务认证 | `client_credentials` | 应用服务 Access Token | 通常 5 分钟；后端缓存复用，仅代表调用应用，不代表当前用户 |

### 2.2 服务端识别登录方式

后端根据实际登录成功后写入服务端会话（如 Redis）的 `embedded` 标记路由凭据分支，**不依据**应用中心当前配置、前端自报参数或是否位于 iframe 中判断：

| 会话建立方式 | 保存的凭据 | 跨应用调用分支 |
| :--- | :--- | :--- |
| OIDC 回调成功（`embedded=false`） | 用户 Access Token + Refresh Token | 校验会话，必要时串行刷新，复用当前用户 Access Token |
| 消费窗口票据（`embedded=true`） | 宿主 SID + `delegation_grant` | 用服务 Token + `grant` 为本次 `(target, method, path)` 兑换 `mdu_...` |

- 仅把 OIDC 页面放入 iframe 仍属于 OIDC 分支；无 MetaOS 身份绑定的本地账号密码登录不能用于跨应用用户调用。
- 窗口会话缺少 `delegation_grant` 时提示重新打开应用，不得凭用户名补发。

## 3. 应用和用户授权

以数据中台试点接口为例：

| 配置位置 | 值或要求 |
| :--- | :--- |
| 目标应用编码 | `data-governance` |
| API 基地址 | 后端可达地址，可含 `/api`、`/dev-api` 部署前缀 |
| API 业务路径 | `/integration/metaos/datasources`（不要重复部署前缀） |
| HTTP 方法 | `GET` |
| API 允许身份 | `USER` |
| API 权限点 | `datasource.read`（平台规范化为 `api:data-governance:datasource.read`） |
| 应用 A 出站调用授权 | 目标 `data-governance`、目标权限 `api:data-governance:datasource.read`、身份 `USER` |
| 用户平台权限 | 具备应用 A 与数据中台入口，以及上述数据中台 API 权限 |
| 用户目标应用本地权限 | MetaOS 应用角色映射的本地角色包含 `dg:datasource:list` 菜单权限，或配置的本地应用管理员 |

> 服务中心第一期的 `SERVICE` 订阅**不能代替**上述 `USER` 授权；两端应用均需上架且在当前租户可用。

## 4. 窗口用户委托流程

### 4.1 保存后端委托凭据

服务 Token 调用 `POST /api/v1/application-runtime/application-launch/consume` 成功后，响应中附带随机不透明凭据 `delegation_grant`（前缀 `mdg_`），绑定原始应用 ID、应用编码、租户、用户 ID、用户名、宿主 SID 和最长登录截止时间（删除应用后以同编码重建亦不可复用）。

- 仅存应用后端 Session/Redis，**不返回前端、不进 URL、不写日志**。
- 旧静态服务密钥兼容入口不发放此凭据，须使用服务客户端 Bearer 接口；升级前旧窗口需重新打开。

### 4.2 换取单次调用凭据

```http
POST /api/v1/application-runtime/user-delegation/token
Authorization: Bearer <应用 A 服务 Token>
Content-Type: application/json

{
  "delegation_grant": "<应用 A 后端会话保存的 mdg_...>",
  "target_application": "data-governance",
  "method": "GET",
  "path": "/integration/metaos/datasources"
}
```

响应：

```json
{
  "access_token": "mdu_<随机值>",
  "token_type": "Bearer",
  "expires_in": 29,
  "single_use": true
}
```

约束：

- 最长 30 秒、一次性使用，严格绑定 `(target_application, method, path)`。
- 仅被 MetaOS Runtime 数据面接受，不能调管理 API、目录 API 或再换其他凭据；无 Refresh Token，不缓存复用，重试须重新兑换。
- 签发及使用时均复核宿主 SID、用户/租户、来源应用窗口模式与准入及出站授权；后台取服务 Token、换委托凭据和查询**不会续期** MetaOS 用户活动时钟。

### 4.3 请求 Runtime

```http
GET {{metaos_runtime}}/api/v1/runtime/data-governance/integration/metaos/datasources?name=订单&pageNum=1&pageSize=20
Authorization: Bearer <上一步 mdu_...>
```

须使用 Runtime Bearer 入口（如本地 `http://192.168.195.181:9081`，测试环境按实际配置），不要假定前端或 BFF 入口可接受这类 Bearer 调用。

## 5. 目标应用（数据中台）统一接收身份

- 验签过滤器**仅处理 `/integration/metaos/**`**，不自动开放全部管理接口；该命名空间必须携带平台签名身份 `X-MetaOS-Identity`，直连本地 JWT 或伪造头一律拒绝。
- 验签校验项：RS256 签名（基于可信 JWKS）、固定 `issuer`（默认 `metaos-runtime`）/`audience`、有效期、HTTP 方法与路径绑定、`USER` 身份、部署租户、Redis 原子登记 `jti` 防重放，以及签名中携带的 `application_role_codes`。
- **复合业务用户标识**：
  ```text
  SHA256(配置的 MetaOS OIDC issuer):租户ID:MetaOS用户ID
  ```
  > 注意：Runtime 断言发行者 `metaos-runtime` 仅用于验签；计算业务用户 ID 时仍须使用原有 OIDC `issuer`，不可混用。

参考配置：

```yaml
metaos:
  identity:
    gateway-user-enabled: true
    gateway-identity-issuer: metaos-runtime
    gateway-jwks-uri: http://metaos.meta-gravity.com/oauth2/jwks
```

试点接口契约（`GET /integration/metaos/datasources`）：

| 项目 | 契约 |
| :--- | :--- |
| 输入 | 可选 `name`、`pageNum`、`pageSize` |
| 用户条件 | 从验签身份计算复合业务用户 ID |
| 所属范围 | `owner_user_id` 等于当前可信用户；**管理员也不越过此限制** |
| 本地权限 | `dg:datasource:list` |
| 返回 | 分页 `total`、`rows`（含 `id`、`name`、`type`、`databaseName`、`status`、`tableCount`） |
| 禁止返回/接受 | 不返回连接密码、SSH 密码等；不接受请求指定其他用户替换所属条件 |

## 6. 错误处理与按阶段定位

### 6.1 预期行为矩阵

| 情况 | 预期 |
| :--- | :--- |
| 委托凭据被其他应用/租户使用 | 拒绝 |
| 无用户出站授权、缺用户 API 权限、API 仅允许 SERVICE | 拒绝 |
| 同一 `mdu` 二次使用、过期或换目标方法/路径 | 拒绝；重新发起合法调用须兑换新凭据 |
| 用户退出绑定宿主、来源应用下线、准入撤销 | 停止委托调用 |
| 目标应用收到 SERVICE 身份或租户不匹配 | `403` |
| 目标应用收到伪造、过期、错误目标、重放身份 | `401` |
| MetaOS 会话校验、Redis、公钥获取暂不可用 | `503`；不放行，不自动降级为 SERVICE 身份 |
| 旧窗口没有 `delegation_grant` | 重新打开窗口；不能凭用户名补发 |

> 应用 A 只向浏览器返回业务结果与适当错误提示，严禁把 `delegation_grant`、签名身份、Token 或上游原始堆栈返回前端。

### 6.2 按阶段定位错误

| 发生阶段 | 响应与处理 |
| :--- | :--- |
| 取得服务 Token | `401`：核查服务客户端 ID/Secret/认证方式；**不能据此认定操作用户已退出** |
| 兑换委托凭据 | `403`“目标 API 未声明”→ 核对目标应用、方法、业务路径；`403`“无权委托调用”→ 核对 USER 身份、出站授权与用户权限 |
| Runtime 授权 | `404` / `API_NOT_DECLARED` → API 未声明；`401` → 查凭据有效性；`403` → 查 Scope、Audience、入口与 USER 授权 |
| 目标业务接口 | 区分 Runtime 拒绝与业务接口拒绝；核对本地角色、菜单权限与数据范围（`404` 也可能为业务资源不存在） |
| 超时或基础服务故障 | 报告暂时失败，不降级为 SERVICE 身份，不仅凭状态码强制退出；写操作须确认结果并配合业务幂等 |

服务端诊断日志记录：调用阶段、上游端点、HTTP 状态、错误码与 Trace ID，隐藏一切凭据。

## 7. 更新与验收清单

1. 更新 MetaOS Platform（含新 Redis 状态适配器、委托服务、Runtime 鉴权及签名角色字段），保持 Auth 宿主会话校验已部署。
2. 更新目标应用后端（配置可信 Runtime 公钥与租户）及调用方 Runtime SDK。
3. 在应用中心声明目标 `USER` API、配置出站授权及用户权限，在目标应用本地角色配置菜单权限。
4. 关闭旧窗口重新打开，A 后端保存 `delegation_grant` 并接入查询按钮的后端调用。
5. 用两个不同用户验收数据隔离，并覆盖负面用例：伪造所属用户、跨租户、过期、重放、错误方法/路径、宿主退出、应用下线、撤权及 Redis 故障。

## 8. 完整调用时序与接口职责

### 8.1 窗口启动时建立用户绑定

```mermaid
sequenceDiagram
    autonumber
    actor User as 用户
    participant Shell as MetaOS桌面Shell
    participant BFF as MetaOS BFF
    participant Platform as MetaOS Platform
    participant AppFE as 应用A窗口前端
    participant AppBE as 应用A后端
    participant Auth as MetaOS Auth

    User->>Shell: 登录后点击应用A
    Shell->>BFF: POST /api/v1/applications/{id}/launch (桌面Cookie及CSRF)
    BFF->>Platform: 携带桌面用户Token转发启动请求
    Platform->>Platform: 检查用户准入，签发绑定用户及宿主SID的票据
    Platform-->>BFF: 应用信息、launch_ticket、launch_ticket_nonce
    BFF-->>Shell: 返回启动信息
    Shell->>AppFE: 创建iframe，握手后postMessage发送票据
    AppFE->>AppBE: 将ticket、nonce交给本应用后端交换
    opt 服务Token未缓存或即将过期
        AppBE->>Auth: POST /oauth2/token (本应用服务客户端)
        Auth-->>AppBE: SERVICE Token
    end
    AppBE->>Platform: POST /api/v1/application-runtime/application-launch/consume
    Platform->>Platform: 原子消费票据，校验应用、Origin、身份和宿主会话
    Platform-->>AppBE: 用户上下文、角色、SID、delegation_grant
    AppBE->>AppBE: 保存本地用户会话及后端grant
    AppBE-->>AppFE: 返回本应用登录结果，隐藏grant和服务Token
```

### 8.2 用户点击查询时调用数据中台

```mermaid
sequenceDiagram
    autonumber
    actor User as 用户
    participant AppFE as 应用A前端
    participant AppBE as 应用A后端
    participant Platform as MetaOS Platform
    participant Runtime as MetaOS APISIX Runtime
    participant DG as 数据中台后端

    User->>AppFE: 点击查询
    AppFE->>AppBE: 请求A自己的查询接口
    AppBE->>AppBE: 校验本地登录态，读取当前会话的grant
    AppBE->>Platform: POST /api/v1/application-runtime/user-delegation/token (SERVICE Token和grant)
    Platform->>Platform: 检查宿主会话、来源应用、目标USER API及用户和出站权限
    Platform-->>AppBE: mdu单次Token (最长30秒)
    AppBE->>Runtime: GET /api/v1/runtime/data-governance/integration/metaos/datasources
    Runtime->>Platform: GET /internal/v1/runtime/authorize (网关内部调用)
    Platform->>Platform: 消费单次Token，复核会话、路径、方法及权限
    Platform-->>Runtime: 签名的X-MetaOS-Identity
    Runtime->>DG: GET /integration/metaos/datasources (签名身份)
    DG->>DG: 验签、防重放，建立本次请求的用户及本地权限
    DG->>DG: 使用可信owner_user_id查询数据源概要
    DG-->>Runtime: 仅返回当前用户所属数据源
    Runtime-->>AppBE: 查询结果
    AppBE-->>AppFE: 页面需要的业务结果
    AppFE->>User: 展示结果
```

> `/internal/v1/runtime/authorize` 仅由网关内部调用，接入应用与 Postman 不直接调用；网关会清理外部用户身份头及原始 Token 再注入签名 `X-MetaOS-Identity`。

### 8.3 凭据复用规则总览

| 凭据 | 代表什么 | 获取与复用规则 |
| :--- | :--- | :--- |
| `METAOS_BFF_SESSION` + BFF CSRF | MetaOS 桌面已登录用户会话 | 用于桌面启动接口；手动验证可临时复用有效会话 |
| `SERVICE Token` | 调用方应用 A | 后端缓存、有效期内复用；过期前重新申请，不与用户 Token 混用 |
| 启动 `ticket` + `nonce` | 本次窗口启动的用户、应用及宿主绑定 | 默认 45 秒（以 `launch_ticket_expires_at` 为准），只能消费一次 |
| `delegation_grant` | A 中已验证用户会话的委托资格 | 随窗口启动取得、仅存后端；会话与准入有效期内复用 |
| `mdu_...` 单次调用 Token | A 代表该用户访问指定目标、方法和路径 | 每次业务调用重新兑换，最长 30 秒、仅用一次、无 Refresh Token |
| 应用本地登录 Token | 浏览器在应用内的本地登录态 | 不能代替 MetaOS 服务 Token 或用户调用 Token |

## 9. Postman 模拟窗口委托链路

### 9.1 环境变量与前置条件

> 以下 4 个基础地址必须属于同一套 MetaOS 环境，禁止跨环境混用 Token、Cookie、票据或 grant。敏感变量仅保存在本地私有环境或 Vault。

| Postman 变量 | 示例 / 来源 |
| :--- | :--- |
| `metaos_browser` | `http://metaos.meta-gravity.com` |
| `metaos_platform` | `http://metaos.meta-gravity.com` |
| `token_endpoint` | `http://metaos.meta-gravity.com/oauth2/token` |
| `metaos_runtime` | `http://metaos-runtime.meta-gravity.com`（本地示例 `http://192.168.195.181:9081`） |
| `source_application_id` | 应用 A 记录 ID（非应用编码） |
| `source_client_id` / `source_client_secret` | 应用 A 的服务客户端凭据（如 `metaos-demo-app-service`） |
| `tenant_id` | 当前用户所属租户 ID（如 `default`） |
| `parent_origin` | 宿主 Origin（如 `http://metaos.meta-gravity.com`，与平台配置一致） |
| `child_origin` | 应用 A 页面入口 Origin（不含路径，如 `http://a.meta-gravity.com`） |
| `bff_session` | 浏览器有效 `METAOS_BFF_SESSION` Cookie 值（不含 Cookie 名） |
| `bff_csrf`、`service_token`、`launch_ticket`、`launch_nonce`、`delegation_grant`、`user_call_token` | 初始留空，按步骤自动写入 |

### 9.2 请求一：取得应用 A 的服务 Token

```http
POST {{token_endpoint}}
Authorization: Basic BASE64({{source_client_id}}:{{source_client_secret}})
Content-Type: application/x-www-form-urlencoded

grant_type=client_credentials&scope=metaos.application-launch.ticket&tenant_id={{tenant_id}}
```

Post-response 脚本：

```javascript
pm.environment.unset('service_token');
pm.response.to.have.status(200);
const body = pm.response.json();
pm.expect(body.access_token).to.be.a('string').and.not.empty;
pm.environment.set('service_token', body.access_token);
```

### 9.3 请求二：校验浏览器 MetaOS 桌面登录态

```http
GET {{metaos_browser}}/bff/session
Cookie: METAOS_BFF_SESSION={{bff_session}}
```

须返回 `200`（`401` 则重新登录浏览器并更新 `bff_session`；注意避免 Cookie 管理器与手工 Header 重复发送同名旧值）。

### 9.4 请求三：取得同一 BFF 会话的 CSRF

```http
GET {{metaos_browser}}/bff/csrf
Cookie: METAOS_BFF_SESSION={{bff_session}}
```

Post-response 脚本（须用 `/bff/csrf`，不可与 `/api/v1/auth/csrf` 混用）：

```javascript
pm.environment.unset('bff_csrf');
pm.response.to.have.status(200);
const body = pm.response.json();
pm.expect(body.token).to.be.a('string').and.not.empty;
pm.environment.set('bff_csrf', body.token);
```

### 9.5 请求四：签发新启动票据

```http
POST {{metaos_browser}}/api/v1/applications/{{source_application_id}}/launch
Cookie: METAOS_BFF_SESSION={{bff_session}}
X-CSRF-TOKEN: {{bff_csrf}}
```

Post-response 脚本（不复用浏览器打开窗口时已被消费的旧票据）：

```javascript
pm.environment.unset('launch_ticket');
pm.environment.unset('launch_nonce');
pm.response.to.have.status(200);
const body = pm.response.json();
pm.expect(body.launch_ticket).to.match(/^[A-Za-z0-9_-]{43}$/);
pm.expect(body.launch_ticket_nonce).to.match(/^[A-Za-z0-9_-]{43}$/);
pm.environment.set('launch_ticket', body.launch_ticket);
pm.environment.set('launch_nonce', body.launch_ticket_nonce);
```

### 9.6 请求五：消费票据，取得 `delegation_grant`

```http
POST {{metaos_platform}}/api/v1/application-runtime/application-launch/consume
Authorization: Bearer {{service_token}}
Content-Type: application/json

{
  "ticket": "{{launch_ticket}}",
  "nonce": "{{launch_nonce}}",
  "parent_origin": "{{parent_origin}}",
  "child_origin": "{{child_origin}}"
}
```

Post-response 脚本（须在 45 秒内立即执行）：

```javascript
pm.environment.unset('delegation_grant');
pm.response.to.have.status(200);
const body = pm.response.json();
pm.expect(body.delegation_grant).to.match(/^mdg_[A-Za-z0-9_-]{43}$/);
pm.environment.set('delegation_grant', body.delegation_grant);
```

### 9.7 请求六：兑换一次性用户调用 Token

```http
POST {{metaos_platform}}/api/v1/application-runtime/user-delegation/token
Authorization: Bearer {{service_token}}
Content-Type: application/json

{
  "delegation_grant": "{{delegation_grant}}",
  "target_application": "data-governance",
  "method": "GET",
  "path": "/integration/metaos/datasources"
}
```

> `path` 不含域名、Runtime 前缀、`/api`/`/dev-api` 部署前缀或查询参数。

Post-response 脚本：

```javascript
pm.environment.unset('user_call_token');
pm.response.to.have.status(200);
const body = pm.response.json();
pm.expect(body.access_token).to.match(/^mdu_[A-Za-z0-9_-]{43}$/);
pm.environment.set('user_call_token', body.access_token);
```

### 9.8 请求七：经 Runtime 查询数据中台

```http
GET {{metaos_runtime}}/api/v1/runtime/data-governance/integration/metaos/datasources?pageNum=1&pageSize=20
Authorization: Bearer {{user_call_token}}
Accept: application/json
```

> 后续查询只需重复执行请求六、七；服务 Token 过期时重执行请求一；宿主会话退出后须重新登录并重建 `delegation_grant`。

## 10. 独立 OIDC 用户调用调试

不要求窗口票据改造。应用后端完成 Authorization Code + PKCE 后直接复用用户 Access Token 调用 Runtime（无需服务 Token、`consume`、`delegation_grant` 或 `mdu`）：

- 前置条件：用户客户端允许目标 Scope（如 `api:data-governance:datasource.read` 对应 OAuth Scope `datasource.read`），Audience 含目标应用编码或 `metaos-runtime`，登录时实际申请该 Scope；同时具备目标 USER API 声明、USER 出站授权、入口权限与目标应用本地角色。
- 更新客户端 Scope 后需重新授权，不能通过刷新旧 Token 提权。

```http
GET {{metaos_runtime}}/api/v1/runtime/data-governance/integration/metaos/datasources?pageNum=1&pageSize=20
Authorization: Bearer {{user_access_token}}
Accept: application/json
```

### 10.1 数据中台调用数字报告示例

调用方 `data-governance` → 目标应用 `digital-report`，目标 `GET /digitalReport/reports/shared/**`（权限点 `app:digital-report`）：

- **窗口分支**：兑换时 `target_application=digital-report`、`method=GET`、`path=/digitalReport/reports/shared/<真实分享ID>`（填具体业务路径，不填通配符）。
- **OIDC 分支**：用户 Token 须具备 `app:digital-report` Scope，Audience 含 `digital-report` 或 `metaos-runtime`。
- **统一调用地址**（受治理 API 路径支持精确匹配及尾部 `/**`，不支持把 `/*` 当作等价规则）：

```http
GET {{metaos_runtime}}/api/v1/runtime/digital-report/digitalReport/reports/shared/{{share_id}}
Authorization: Bearer <当前用户 OIDC Token 或本次 mdu 凭据>
```

---

# 附录：与 `mg-design-neo` 的对齐状态与线上实测记录

## A. 规范对齐改造清单（已完成）

| 规范要求 | 改造后 `mg-design-neo` 实现 |
| :--- | :--- |
| **`mdu` 与用户 Token 严禁暴露给浏览器** | 移除原 `/shell/call` 端点，改为服务端 `shell.callRuntime(sessionId, input)` 代理，业务路由仅向前端返回业务数据（见 `apps/demo/src/dev-server.ts`） |
| **`consume` 传固定 `parent_origin`/`child_origin`，保存 `host_session` 期限** | `IdentityService` 透传服务端固定 `parentOrigin`/`childOrigin`，持久化 `hostSession` 与 `sessionPolicy`，Session ID 采用 256-bit `crypto.randomBytes(32)` |
| **服务 Token 缓存与 401/403/503 错误隔离** | `HttpMetaosClient` 按 `(tenantId, scope)` 缓存服务 Token（提前 30 秒续取、401 单次刷新重试）；`recheck()` 30 秒缓存、503 暂不可用不踢人、仅明确失效时撤销 |
| **独立 OIDC 闭环与串行加锁刷新** | 支持 Discovery/JWKS 验签、PKCE S256、一次性登录/退出事务、单会话串行 Refresh Token 轮换锁、`/api/v1/integration/me` 仅认 `effective=true` 角色 |
| **Back-Channel Logout 表单解析与幂等防重放** | `http.ts` 优先解析 `application/x-www-form-urlencoded` 的 `logout_token`（同时兼容 JSON），校验 RS256 + `events` 且无 `nonce`，带 TTL 的 `jti` 幂等防重放 |
| **iframe 双向 `postMessage` 完整协议 + CSP** | `createMetaosWindowBridge` 严格校验 `origin`/`source`/`version=1`，全量对齐线上 Shell 校验器（`app-dirty`/`app-activity`/`app-session-ended`/`session-expired`/`close-*` 均携带 `nonce`，`app-auth-failed` 精确映射 4 种枚举码）；响应头输出 `Content-Security-Policy: frame-ancestors 'self' <parentOrigin>` |
| **目录代理与被调用方 Runtime 验签** | `queryDirectory` 自动按 `embedded` 路由窗口目录代理或 OIDC 目录；`RuntimeIdentityVerifier` 实现 `/integration/metaos/**` 的 RS256 验签、禁 `SERVICE`、跨租户拦截、method/path 绑定、`jti` 原子防重放及 `SHA256(oidcIssuer):tenantId:subjectId` |

## B. 线上 MetaOS 服务器实测核验（`metaos.meta-gravity.com` / `106.53.102.147`）

- **OIDC Discovery & JWKS**：
  - `GET http://metaos.meta-gravity.com/.well-known/openid-configuration` → `200 OK`（`issuer`、`authorization_endpoint`、`token_endpoint`、`jwks_uri`、`userinfo_endpoint`、`end_session_endpoint`、`revocation_endpoint`、`introspection_endpoint`、`backchannel_logout_supported: true` 均同源发布）。
  - `GET http://metaos.meta-gravity.com/oauth2/jwks` → `200 OK`，1 把 3072-bit RSA 公钥（`kty: "RSA"`，未显式附带 `use`/`alg` 字段）；`HttpMetaosClient` 与 `JwksVerifier` 已实测成功拉取、导入并验签。
- **Platform & APISIX Runtime 路由分工**：
  - `metaos.meta-gravity.com`（APISIX `127.0.0.1:9080`）：`/api/v1/application-runtime/application-launch/{consume,context,directory}` 与 `/api/v1/application-runtime/user-delegation/token` 均在线并直达 `metaos-platform.jar`（未认证返回 `401`）；浏览器入口误打 `/api/v1/runtime/*` 会进 BFF 返回 `401 {"message":"Authentication required"}`。
  - `metaos-runtime.meta-gravity.com`（APISIX Runtime Bearer 入口 `127.0.0.1:9081`）：`/api/v1/runtime/data-governance/integration/metaos/datasources` 直达 Runtime 数据面（未带 Bearer 返回 `401 {"code":"TOKEN_REQUIRED"}`）。
- **线上 MetaOS Shell 实测校验器细节**：
  - `metaos:app-auth-failed` 的 `code` 仅接受 4 个枚举值：`invalid_ticket`、`expired_ticket`、`admission_denied`、`identity_unavailable`。
  - `metaos:app-dirty`、`metaos:app-activity`、`metaos:app-session-ended`、`metaos:session-expired`、`metaos:close-approved`、`metaos:close-denied` 均严格校验 `version === 1` 与同次启动 `nonce`（不超过 128 字符）。
