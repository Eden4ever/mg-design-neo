# mg-design-neo

MetaOS 原生应用的**开箱即用全栈架构**（React + Node.js 版若依底座）。业务应用只需声明自己的业务菜单、权限和业务页面，即可直接获得 MetaOS 统一认证、多租户隔离、完整系统管理四件套（用户 / 角色与权限树 / 数据字典 / 操作审计日志）与跨应用用户委托能力。

技术栈：**TypeScript、React 19、Vite、Ant Design 5、Node.js >= 22、Drizzle ORM (PostgreSQL)**。完整 MetaOS 接入协议见 [docs/metaos-integration-guide.md](docs/metaos-integration-guide.md)。

## 开箱即用能力

- **多租户隔离与入口准入**：按 `tenant_id` 全表隔离，MetaOS 应用角色仅作入口；租户首位用户自动成为租户管理员，禁止移除或停用最后一名活跃管理员；复合业务用户标识遵循 `SHA256(oidcIssuer):tenantId:subjectId`。
- **完整系统管理四件套（前后端一体内置）**：
  - **用户管理**（`UsersPage`）：查询筛选、启用/停用、租户管理员转授、批量角色分配。
  - **角色管理**（`RolesPage`）：角色 CRUD + 按业务模块分组的 Ant Design 权限树勾选。
  - **数据字典**（`DictsPage`）：主从式字典类型 / 字典项 CRUD，配套 `useDict()` 与 `<DictTag />`。
  - **操作审计日志**（`AuditsPage`）：自动记录租户管理操作，支持关键词检索与服务端分页。
- **双模式持久化（内存即跑 + Drizzle PostgreSQL）**：
  - 开发与测试默认使用零配置 `MemoryShellRepository`。
  - 生产环境一行接入 `createDrizzleRepository(pool)`，通过 `drizzle-kit` 管理 8 张壳表迁移。
- **MetaOS 协议全对齐**：
  - 窗口票据登录（`EmbeddedLaunch` + 完整 10 类双向 `postMessage` + 30s 宿主复核 + `metaos:app-activity`）与独立 OIDC（PKCE S256 + 并发串行 Refresh 锁 + `form-urlencoded` Back-Channel Logout）。
  - 跨应用用户委托零前端凭据暴露（`shell.callRuntime`）与被调用方 `/integration/metaos/**` RS256 验签防重放（`RuntimeIdentityVerifier`）。
- **业务提效组件**：极简顶栏 + 下拉二级菜单 `AppShell`（自动渲染系统管理页）、`<Perm code="..." />`、`usePermission()`、`useDict()`、`<DictTag />`、`<EmbeddedLaunch />`。

## 目录

```text
docs/               MetaOS 接入与跨应用委托规范手册（含线上实测记录）
packages/server/    @mg-design/server（Drizzle PG Schema、RBAC/字典/审计/MetaOS 内核）
packages/ui/        @mg-design/ui（React 19 + AntD 5 顶栏壳、系统管理四件套与窗口桥接）
apps/demo/          只写业务页与 1 个委托接口的标准示例应用
```

## 快速接入

```ts
import { Pool } from 'pg';
import { createDrizzleRepository, createShell, HttpMetaosClient } from '@mg-design/server';

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const metaos = new HttpMetaosClient({
  issuer: 'http://metaos.meta-gravity.com',
  runtimeBaseUrl: 'http://metaos-runtime.meta-gravity.com',
  serviceClientId: 'metaos-demo-service',
  serviceClientSecret: process.env.METAOS_SERVICE_SECRET!,
  allowInsecureHttp: true, // 生产请使用 HTTPS 并关闭
});

const shell = createShell(
  {
    appId: 'demo',
    title: '示例应用',
    basePath: '/demo',
    entryRole: 'member',
    permissions: [{ code: 'demo:view', name: '查看业务', group: '业务中心' }],
    menus: [{ key: 'home', label: '首页', permission: 'demo:view' }],
  },
  metaos,
  {
    repository: createDrizzleRepository(pool), // 省略则使用内存仓储
    identity: {
      parentOrigin: 'http://metaos.meta-gravity.com',
      childOrigin: 'http://demo.meta-gravity.com',
    },
  },
);
```

## 常用命令

```bash
# 全量校验（TypeScript 类型检查 + 单元测试 + UI/Demo 构建）
npm run check

# 生成 / 推送 Drizzle PostgreSQL 迁移（需配置 DATABASE_URL）
npm run db:generate -w @mg-design/server
npm run db:push -w @mg-design/server

# 启动示例应用前后端
npm run server -w @mg-design/app-demo
npm run dev -w @mg-design/app-demo
```
