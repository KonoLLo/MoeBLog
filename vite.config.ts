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
  },
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://127.0.0.1:8787',
      '/proxy': 'http://127.0.0.1:8787',
    },
  },
})
