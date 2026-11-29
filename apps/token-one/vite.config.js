import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import { viteSingleFile } from 'vite-plugin-singlefile';

/**
 * 主界面构建。
 *
 * 用 vite-plugin-singlefile 把所有 JS/CSS 内联进一个 index.html，
 * 因为线上 nginx 直接 alias 单文件：
 *   /data/metaos/apps/token-one/dist/index.html
 * 产物形态变了就要改 nginx，保持单文件可以把这次迁移的影响限制在前端。
 */
export default defineConfig({
  plugins: [vue(), viteSingleFile()],
  server: {
    port: 5173,
    // 本地开发时把接口透传到生产，避免为了看界面去起整套后端
    proxy: {
      '/token-one': {
        target: 'https://token.meta-gravity.com',
        changeOrigin: true,
        secure: true,
      },
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    cssCodeSplit: false,
    assetsInlineLimit: 100 * 1024 * 1024,
    chunkSizeWarningLimit: 8000,
  },
});
