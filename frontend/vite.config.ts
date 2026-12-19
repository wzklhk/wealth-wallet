import { defineConfig } from 'vite'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import vue from '@vitejs/plugin-vue'
import { runtime, root } from './mode.mjs'
import { singleFile } from './single-file'

const appVersion = existsSync(resolve(root, 'VERSION'))
  ? readFileSync(resolve(root, 'VERSION'), 'utf8').trim()
  : JSON.parse(readFileSync(resolve(root, 'frontend/package.json'), 'utf8')).version

export default defineConfig(({ command }) => {
  const cfg = runtime(process.env, { dev: command === 'serve' && !process.env.VITEST })
  const standalone = cfg.local
  const adapter = cfg.android ? 'android' : standalone ? 'local' : 'api'
  return {
    envFile: false, envPrefix: [],
    base: standalone ? './' : '/',
    plugins: [vue(), standalone && singleFile()],
    define: {
      'import.meta.env.WALLET_VERSION': JSON.stringify(appVersion),
      'import.meta.env.WALLET_ANDROID': JSON.stringify(String(!!cfg.android)),
      'import.meta.env.WALLET_SOURCE': JSON.stringify(cfg.source || ''),
      'import.meta.env.WALLET_SERVER': JSON.stringify(cfg.server || ''),
      'import.meta.env.WALLET_LOCAL': JSON.stringify(String(standalone)),
      'import.meta.env.WALLET_STORAGE': JSON.stringify('storage' in cfg ? cfg.storage : ''),
    },
    resolve: { dedupe: ['decimal.js','exceljs','zod'],
      alias: { '#wallet-adapter': resolve(root, 'frontend/src/repositories/' + adapter + '.ts') } },
    server: {
      host: cfg.frontHost, port: cfg.frontPort, strictPort: true,
      fs: { allow: [resolve(root, 'frontend'), resolve(root, 'shared/domain')] },
      proxy: standalone || cfg.android ? undefined : { '/api': new URL(cfg.api!).origin },
    },
    build: {
      outDir: cfg.outDir, emptyOutDir: !!cfg.android,
      rollupOptions: standalone ? {} : {
        output: { manualChunks: id => id.includes('/node_modules/zrender/') ? 'chart-renderer' : undefined },
      },
    },
  }
})
