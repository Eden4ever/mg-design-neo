import { createApp } from 'vue';

// 启动页刻意不引入 Element Plus：它只需要显示一两行状态文字，
// 引入组件库会把单文件从 ~90KB 推到 1.4MB（实测）。
import '@mg/shell/styles/tokens.css';
import '@mg/shell/styles/layout.css';

import LaunchApp from './LaunchApp.vue';

createApp(LaunchApp).mount('#app');
