import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import tailwindcss from '@tailwindcss/vite'
import { fileURLToPath, URL } from 'node:url'

// 前端源码在 web/，构建产物在 dist/（wrangler 的 assets 目录）。
// public/ 只放原样拷贝的静态文件（模拟器页、书源 Worker、游戏）。
export default defineConfig({
  root: 'web',
  base: '/',
  publicDir: '../public',
  plugins: [vue(), tailwindcss()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./web/src', import.meta.url)),
    },
  },
  build: {
    outDir: '../dist',
    emptyOutDir: true,
    chunkSizeWarningLimit: 900,
    rollupOptions: {
      output: {
        /**
         * 路由懒加载 + defineAsyncComponent 会让 Rollup 把「被多个异步 chunk 共用」的
         * 每个 lucide 图标单独切成一个 ~600B 的碎片，后台一个面板就扇出 10 个图标请求。
         * 碎片体积不是问题，请求数才是——中国大陆到 Cloudflare 每个往返都要几百毫秒。
         */
        manualChunks: undefined,
        // 其余小于 20KB 的碎片合并掉，不再为几百字节付一次往返
        experimentalMinChunkSize: 20_000,
      },
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://127.0.0.1:8787',
      '/proxy': 'http://127.0.0.1:8787',
    },
  },
})
