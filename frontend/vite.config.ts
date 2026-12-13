import { defineConfig } from 'vite'
import { resolve } from 'node:path'
import vue from '@vitejs/plugin-vue'
import { runtime, root } from './mode.mjs'
import { singleFile } from './single-file'

export default defineConfig(({ command }) => {
  const cfg = runtime(process.env, { dev: command === 'serve' })
  const standalone = cfg.local
  const adapter = standalone ? 'local' : 'api'
  return {
    envFile: false, envPrefix: [],
    base: standalone ? './' : '/',
    plugins: [vue(), standalone && singleFile()],
    define: {
      'import.meta.env.WALLET_LOCAL': JSON.stringify(String(standalone)),
      'import.meta.env.WALLET_STORAGE': JSON.stringify(cfg.local ? cfg.storage : ''),
    },
    resolve: { dedupe: ['decimal.js','exceljs','zod'],
      alias: { '#wallet-adapter': resolve(root, 'frontend/src/repositories/' + adapter + '.ts') } },
    server: {
      host: cfg.frontHost, port: cfg.frontPort, strictPort: true,
      fs: { allow: [resolve(root, 'frontend'), resolve(root, 'shared/domain')] },
      proxy: standalone ? undefined : { '/api': new URL(cfg.api!).origin },
    },
    build: {
      outDir: cfg.outDir, emptyOutDir: false,
      rollupOptions: standalone ? {} : {
        output: { manualChunks: id => id.includes('/node_modules/zrender/') ? 'chart-renderer' : undefined },
      },
    },
  }
})
