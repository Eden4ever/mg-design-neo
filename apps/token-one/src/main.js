import { createApp } from 'vue';
import ElementPlus from 'element-plus';
import zhCn from 'element-plus/es/locale/lang/zh-cn.mjs';
import 'element-plus/dist/index.css';

// 公共壳的令牌与布局必须在 Element Plus 之后引入，才能覆盖 EP 变量
import '@mg/shell/styles/tokens.css';
import '@mg/shell/styles/layout.css';

import App from './App.vue';

createApp(App).use(ElementPlus, { locale: zhCn }).mount('#app');
