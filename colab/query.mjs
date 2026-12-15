// Execute the Vue query adapter without a browser or a second date implementation.
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'

const require = createRequire(new URL('../frontend/package.json', import.meta.url))
const { buildSync } = require('esbuild')
const { outputFiles } = buildSync({
  entryPoints: ['frontend/src/analytics-query.ts'], bundle: true, write: false,
  platform: 'node', format: 'esm', alias: { 'decimal.js': require.resolve('decimal.js') },
})
const { resolveTimeRange, analyticsQueryParams } = await import(
  'data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64')
)
const { query, today } = JSON.parse(readFileSync(0, 'utf8'))
console.log(JSON.stringify(analyticsQueryParams({ ...query, ...resolveTimeRange(query, today) })))
