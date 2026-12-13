import { build } from 'vite'
import { expect, it } from 'vitest'
import { singleFile } from '../../single-file'

it('embeds the entry, lazy imports and stylesheet without corrupting HTML-like strings', async () => {
  // Exercise the real Vite HTML pipeline against a small entry, without writing to dist.
  const result = await build({
    configFile: false,
    logLevel: 'silent',
    build: { write: false, minify: false },
    plugins: [singleFile(), {
      name: 'wallet-fixture',
      enforce: 'pre',
      load(id) {
        if (id.endsWith('/src/main.ts')) return `
          import './style.css'
          window.message = '<!--<script>literal $&</script>'
          window.load = () => import('./format.ts')
        `
        if (id.endsWith('/src/style.css')) return '.wallet { color: gold }'
        if (id.endsWith('/src/format.ts')) return 'export const label = "lazy-wallet-feature"'
      },
    }],
  })
  if (Array.isArray(result) || !('output' in result)) throw Error('Expected a single build')
  expect(result.output.map(file => file.fileName)).toEqual(['index.html'])
  const page = result.output.find(file => file.type === 'asset')
  if (!page) throw Error('Expected HTML')
  const html = String(page.source)
  expect(html).toContain('<style>')
  expect(html).toContain('.wallet')
  expect(html).toContain('lazy-wallet-feature')
  expect(html).toContain('literal $&')
  expect(html.match(/<\/?script\b/gi)).toHaveLength(2)
  expect(html).not.toMatch(/<link\b|<script[^>]*\bsrc=|\bimport\s*\(/i)
})
