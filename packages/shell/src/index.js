/**
 * MetaOS 前端公共壳 —— 纯 JS 入口。
 *
 * 这里只导出不依赖 Vue 单文件组件的模块，保证 Node 侧（构建脚本、测试）可以直接引用。
 * Vue 组件请从 `@mg/shell/components` 引入。
 */
export { PARENT_ORIGIN, isEmbedded, postToShell, installShellBridge } from './platform/bridge.js';
export { createHttp, HttpError } from './data/http.js';
export { useSession } from './data/session.js';
export { fmtYuan, fmtNum, fmtPrice } from './utils/format.js';
