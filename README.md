# mg-design-neo

MetaOS 前端公共壳（shell）与各应用前端。基于 **Vue 3 + Element Plus**，构建产物是**自包含单文件 HTML** —— 因为线上 nginx 就是 `alias` 一个 `index.html`。

```
packages/shell/     @mg/shell —— 公共壳：布局骨架、平台桥接、请求/会话、设计令牌
apps/token-one/     @mg/app-token-one —— 首个接入应用（生产在跑）
eslint.config.js    共享 lint 规则（Vue + 浏览器/Node 双环境）
```

## 快速开始

```bash
npm ci                  # 安装 workspace 依赖
npm run dev:token-one   # 本地开发，:5173，/token-one 透传到生产
npm run check           # lint + build + test
npm run build           # 只构建 token-one → apps/token-one/dist/
```

产物：

| 文件 | 体积 | 说明 |
|---|---|---|
| `apps/token-one/dist/index.html` | ~1.45 MB（gzip 403 KB） | 主界面，含 Element Plus |
| `apps/token-one/dist/embedded/launch/index.html` | ~72 KB（gzip 29 KB） | 窗口启动页，刻意不引 Element Plus |

## 壳的契约

应用只写业务，平台相关的四件事全部由壳提供：

```js
import { AppShell } from '@mg/shell/components';   // 布局骨架
import { createHttp, installShellBridge, useSession, fmtYuan } from '@mg/shell';  // 纯 JS，可在 Node 里导入

const http = createHttp({ basePath: '/token-one' });   // Cookie、401 → 通知宿主、错误归一
const { state, load } = useSession(http);              // me / loading / error / isAdmin
```

| 模块 | 职责 |
|---|---|
| `components/AppShell.vue` | 46px 顶栏、导航高亮、角色标签与用户胶囊、loading/error 态、内容插槽。props：`title` `tabs` `active` `user` `loading` `error`；emit：`select` `retry` |
| `components/PageCard.vue` | 统一卡片（标题 / 说明 / 右上操作插槽） |
| `platform/bridge.js` | `metaos:app-ready`、活动上报（15s 节流）、30s 会话心跳、`request-close → close-approved`。**平台契约，别在应用里重写** |
| `data/http.js` | `createHttp({basePath})`：`credentials: include`、`no-store`、401 处理、`HttpError` |
| `data/session.js` | `useSession(http)`：当前用户 + 角色 gate |
| `utils/format.js` | `fmtYuan`（微元 → 元）、`fmtNum`、`fmtPrice` |
| `styles/tokens.css` | 设计令牌 + Element Plus 变量映射，改这里全线生效 |
| `styles/layout.css` | `mg-` 前缀的布局与原子类（`.mg-card` `.mg-mono` `.mg-kpi-val` …） |

**刻意不做**：不引 vue-router（单窗口多页签，`state.tab` + 动态组件足够，引路由会让 nginx `try_files` 与 iframe history 复杂化）；不引 Pinia；不做业务组件库（KPI 卡这类只有两个应用用的东西留在应用里）。

## 接入新应用

1. `mkdir apps/<app>`，`package.json` 依赖 `@mg/shell: "*"` + `vue` + `element-plus` + `vite` + `@vitejs/plugin-vue` + `vite-plugin-singlefile`
2. `src/main.js` 依次引入 `element-plus/dist/index.css` → `@mg/shell/styles/tokens.css` → `@mg/shell/styles/layout.css`
3. `App.vue` 用 `<AppShell :tabs="TABS" :user="me" @select="..." />` 包住业务视图
4. 启动页直接复用 `embedded/launch` 的结构，把 `LaunchApp.vue` 里的 exchange 地址换成自己的前缀
5. 在根 `package.json` 的 `build` 脚本里加一行 workspace

## 版本与升级

- 壳与应用的版本都在各自 `package.json` 里，壳当前 `0.1.0`
- 壳改动会影响所有应用，因此**每次改动都要跑 `npm run check`**，并在 PR 里列出受影响的 app
- 将来应用数量变多、需要独立发布时，再把 `packages/shell` 发到内网 registry；现在用 workspace 链接即可

## 已知取舍

| 项 | 现状 | 后续 |
|---|---|---|
| 单文件体积 | Element Plus 全量内联 → 1.45 MB | P3 用 `unplugin-vue-components` 按需引入，目标 < 700 KB |
| 视觉回归 | 靠人工比对 | P2 接入 Playwright 截图对比 |
| 启动页 | 已独立（不引 EP），72 KB | — |

## 迁移背景

token-one 的界面原本是**手写的 843 行单文件 HTML**（内联 CSS + 一段经典 `<script>`，无框架、无构建），只存在于生产服务器的 `/data/metaos/apps/token-one/dist/`，没有任何版本控制，服务器上还留着 4 个互不相同的副本。

2026-11-30 完成迁移：先无损拆分成 `模板 + css + js` 并逐字节验证（SHA-256 与原文件一致），再重写为 Vue 3 + Element Plus，路径约定与 nginx alias 保持不变。
