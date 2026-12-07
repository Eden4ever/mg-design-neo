import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  base: '/smrq/',
  plugins: [react()],
  server: {
    port: 5176,
    strictPort: true,
    proxy: {
      '/smrq/api': { target: 'http://127.0.0.1:5192', changeOrigin: false },
      '/smrq/shell': { target: 'http://127.0.0.1:5192', changeOrigin: false },
      '/smrq/sso': { target: 'http://127.0.0.1:5192', changeOrigin: false },
      '/smrq/oidc': { target: 'http://127.0.0.1:5192', changeOrigin: false },
    },
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/react') || id.includes('node_modules/scheduler')) return 'vendor-react';
          if (id.includes('node_modules/antd') || id.includes('node_modules/@ant-design') || id.includes('node_modules/rc-')) return 'vendor-antd';
          if (id.includes('node_modules/echarts') || id.includes('node_modules/zrender')) return 'vendor-echarts';
        },
      },
    },
  },
});
