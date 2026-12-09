import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

export default defineConfig({
  plugins: [vue()],
  server: { proxy: { '/api': process.env.WEALTH_API_ORIGIN || 'http://127.0.0.1:8888' } },
  build: {
    rollupOptions: {
      output: { manualChunks: id => id.includes('/node_modules/zrender/') ? 'chart-renderer' : undefined },
    },
  },
})
