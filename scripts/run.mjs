import { spawn, spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { once } from 'node:events'

const root = resolve(import.meta.dirname, '..')
process.chdir(root)
const [mode = 'default', ...args] = process.argv.slice(2)
const usage = 'Usage: node scripts/run.mjs [default|build|start|dev|test|migrate|demo|help]'
if (['help', '-h', '--help'].includes(mode)) {
  console.log(usage)
  process.exit(0)
}
if (
  !['default', 'build', 'start', 'dev', 'test', 'migrate', 'demo'].includes(mode) ||
  (args.length && mode !== 'demo')
) {
  console.error(usage)
  process.exit(2)
}

function npm(folder, ...command) {
  const windows = process.platform === 'win32'
  const options = { cwd: folder, stdio: 'inherit' }
  const result = process.env.npm_execpath
    ? spawnSync(process.execPath, [process.env.npm_execpath, ...command], options)
    : windows
      ? spawnSync('npm.cmd ' + command.join(' '), { ...options, shell: true })
      : spawnSync('npm', command, options)
  if (result.error) throw result.error
  if (result.status !== 0) process.exit(result.status || 1)
}
function install(folder, dependency) {
  if (!existsSync(resolve(folder, 'node_modules', dependency, 'package.json')))
    npm(folder, 'ci', '--no-audit', '--no-fund')
}
if (['build', 'default', 'dev', 'test'].includes(mode)) install('frontend', 'vite')
if (['default', 'build'].includes(mode)) npm('frontend', 'run', 'build')
if (mode === 'build') process.exit(0)
if (mode === 'start' && !existsSync('frontend/dist/index.html')) throw Error('Run npm run build first')
install('backend', 'fastify')
if (mode === 'test') {
  npm('backend', 'test')
  npm('frontend', 'test')
} else if (['migrate', 'demo'].includes(mode)) {
  process.argv = [process.execPath, 'backend/src/cli.js', mode, ...args]
  await import('../backend/src/cli.js')
} else if (mode === 'dev') {
  const { config } = await import('../backend/src/config.js')
  const { host, port } = config()
  const origin = process.env.WEALTH_API_ORIGIN || `http://${host === '0.0.0.0' ? '127.0.0.1' : host}:${port}`
  const api = spawn(process.execPath, ['--watch', 'backend/src/start.js'], { stdio: 'inherit' })
  const vite = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1'], {
    cwd: 'frontend',
    stdio: 'inherit',
    env: { ...process.env, WEALTH_API_ORIGIN: origin },
  })
  const stop = () => {
    api.kill()
    vite.kill()
  }
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, stop)
  try {
    const [code] = await Promise.race([once(api, 'exit'), once(vite, 'exit')])
    process.exitCode = code ?? 0
  } finally {
    stop()
  }
} else await import('../backend/src/start.js')
