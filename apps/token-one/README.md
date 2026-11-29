# frontend — Token One 用户界面

MetaOS 窗口内运行的界面。**零运行时依赖**：没有框架、没有打包器、没有外部静态资源，构建产物是两个自包含的单文件 HTML。

## 目录

```
frontend/
├── src/                      源码（唯一事实来源）
│   ├── index.html            主界面模板，含 /*__STYLES__*/ 与 //__APP__ 标记
│   ├── styles.css            样式（87 行）
│   ├── app.js                交互逻辑（713 行，原生 JS）
│   └── embedded/launch/      MetaOS iframe 启动页（同结构，三件套）
├── scripts/
│   ├── build.mjs             组装 src -> dist（导出的 buildPage 是纯函数）
│   ├── serve.mjs             本地静态预览
│   ├── split-from-live.mjs   一次性迁移工具：线上单文件 -> src 片段
│   └── verify-prod.mjs       产物与线上指纹比对
├── test/
│   ├── build.test.mjs        构建函数单测 + 产物结构契约
│   └── prod-baseline.json    线上产物的 bytes/sha256 指纹
└── dist/                     构建产物（不入库）
```

## 命令

```bash
npm ci            # 安装 devDependencies（eslint + prettier）
npm run build     # src -> dist 单文件
npm run dev       # 本地预览 http://127.0.0.1:5173
npm run lint      # ESLint
npm test          # node:test
npm run verify:prod   # 构建后与线上指纹比对
npm run format    # Prettier 格式化
```

Node ≥ 20。CI 跑 `lint + test`。

## 构建模型

两个页面各自是「模板 + CSS + JS」三件套。模板里的标记行会被整体替换：

| 标记 | 替换为 |
|---|---|
| `/*__STYLES__*/` | 同目录 `styles.css` 全文 |
| `//__APP__` | 同目录 `app.js` 全文 |

不引入 Vite/webpack 的原因是刻意的：界面是原生 JS，拼装即可；换来的是**构建可复现** —— `npm run build` 的产物能与线上文件做 SHA-256 逐字节比对，任何重构失误都会被 `npm run verify:prod` 挡住。

当前基线（2026-11-29 线上）：

| 产物 | 大小 | SHA-256 |
|---|---|---|
| `dist/index.html` | 53,692 | `4d0ff0bd…ace6d` |
| `dist/embedded/launch/index.html` | 4,686 | `f6bfc6ca…5da5a` |

## 发布

产物路径与线上 nginx alias 一一对应：

```bash
npm run verify:prod   # 先确认产物符合预期
scp dist/index.html                    root@106.53.102.147:/data/metaos/apps/token-one/dist/index.html
scp dist/embedded/launch/index.html    root@106.53.102.147:/data/metaos/apps/token-one/dist/embedded/launch/index.html
```

改动界面后，把新的 bytes/sha256 写回 `test/prod-baseline.json` 再提交。

## 页面说明

- **主界面**：顶部 5 个页签 —— 我的工作台、模型与单价、用量明细、模型管理、用户管理。数据来自 `/portal/*`（网关）、`/manage/*`（管理 API）、`/token-one/sso/session`（会话）。
- **启动页**：向 MetaOS Shell 上报 `metaos:app-ready`、接收 `launch-ticket` 并跳转主界面。

## 历史

此前这个界面只以单文件形式存在于生产服务器的 `/data/metaos/apps/token-one/dist/`，没有版本控制，服务器上还留着 4 个互不相同的副本（含 `modified-by-mistake` 之类的手工备份）。`split-from-live.mjs` 把线上文件无损拆成现在的 `src/`，并当场验证了重构结果与原文件逐字节一致。
