import type { Plugin } from 'vite'

// The Excel build has one HTML entry. Fail the build if a new dependency needs a sidecar file.
export function singleFile(): Plugin {
  return {
    name: 'wallet-single-file',
    apply: 'build',
    enforce: 'post',
    config: () => ({
      build: {
        assetsInlineLimit: () => true,
        copyPublicDir: false,
        cssCodeSplit: false,
        modulePreload: false,
        rollupOptions: { output: { inlineDynamicImports: true, format: "iife" } },
      },
    }),
    generateBundle: {
      order: 'post',
      handler(_, bundle) {
        const page = bundle['index.html']
        const files = Object.values(bundle)
        const script = files.find(file => file.type === 'chunk' && file.isEntry)
        const style = files.find(file => file.fileName.endsWith('.css'))
        if (files.length !== 3 || page?.type !== 'asset' || script?.type !== 'chunk' ||
            style?.type !== 'asset' || script.imports.length || script.dynamicImports.length) {
          this.error('Expected a self-contained Excel entry, stylesheet and HTML page')
        }
        const html = String(page.source)
        const jsTag = html.match(/<script\b[^>]*\bsrc="[^"]+"[^>]*><\/script>/)?.[0]
        const cssTag = html.match(/<link\b[^>]*\brel="stylesheet"[^>]*>/)?.[0]
        if (!jsTag?.includes(script.fileName) || !cssTag?.includes(style.fileName)) {
          this.error('Cannot locate the generated Excel script or stylesheet in index.html')
        }
        // A literal <script> following "<!--" in library code puts the HTML parser in double-escaped mode.
        // Escape both tag directions, and use callback replacements to keep literal $ sequences intact.
        const js = script.code.replace(/<\/?script(?=[\s/>])/gi, tag => '\\x3c' + tag.slice(1))
        const css = String(style.source).replace(/<\/style/gi, tag => '<\\/' + tag.slice(2))
        page.source = html
          .replace('<html ', '<html data-wallet-standalone="1" ')
          .replace(cssTag, () => `<style>${css}</style>`)
          .replace(jsTag, '')
          .replace('</body>', () => '<script>' + js + '</script></body>')
        delete bundle[script.fileName]
        delete bundle[style.fileName]
      },
    },
  }
}
