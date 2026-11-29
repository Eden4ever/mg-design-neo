import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import { viteSingleFile } from 'vite-plugin-singlefile';
import { resolve } from 'node:path';

const HERE = import.meta.dirname;

/**
 * MetaOS 窗口启动页构建。
 *
 * 独立跑一次 vite build，输出到 dist/embedded/launch/index.html，
 * 与 nginx 的 location = /token-one/embedded/launch 对齐。
 */
export default defineConfig({
  root: resolve(HERE, 'embedded/launch'),
  plugins: [vue(), viteSingleFile()],
  build: {
    outDir: resolve(HERE, 'dist/embedded/launch'),
    emptyOutDir: true,
    cssCodeSplit: false,
    assetsInlineLimit: 100 * 1024 * 1024,
    chunkSizeWarningLimit: 8000,
  },
});
