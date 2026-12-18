import { spawn, spawnSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync, readdirSync, copyFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { resolve } from 'node:path'
import { createServer } from 'node:net'
import { once } from 'node:events'
import { pathToFileURL } from 'node:url'
import { runtime, root } from '../frontend/mode.mjs'
import { parseRunArgs } from './run-args.mjs'
import { clean, deliver, output } from './delivery.mjs'

process.chdir(root)
const usage = 'run.ps1 / bash run.sh [default|prepare|build|package|release|clean|start|dev|test|migrate|demo|help] [KEY=VALUE ...]\n' +
  'Overrides may precede or follow the command and apply to this run only. Example: run.ps1 APP_MODE=standalone'
const win = process.platform === 'win32'
const pyDir = 'backend/python'
const nodeDir = 'backend/node'
const cli = nodeDir + '/src/cli.js'
function run(program, argv, cwd = root) {
  const result = spawnSync(program, argv, { cwd, stdio: 'inherit' })
  if (result.error) throw result.error
  if (result.status !== 0) throw Error(program + ' failed (' + (result.status ?? result.signal) + ')')
}
function npm(cwd, ...argv) {
  // Only internal, constant npm arguments reach cmd.exe.
  if (win) run(process.env.ComSpec || 'cmd.exe', ['/d', '/c', 'npm.cmd', ...argv], cwd)
  else run('npm', argv, cwd)
}
function dependencies(dir) {
  const hash = createHash('sha256').update(readFileSync(dir + '/package-lock.json')).update(process.versions.modules)
  const digest = hash.digest('hex')
  const stamp = dir + '/node_modules/.wallet-lock'
  const pkg = JSON.parse(readFileSync(dir + '/package.json'))
  const installed = dir + '/node_modules/.package-lock.json'
  const versions = existsSync(installed) ? JSON.parse(readFileSync(installed)).packages : {}
  const locked = JSON.parse(readFileSync(dir + '/package-lock.json')).packages
  const current = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies }).every(name => {
    const key = 'node_modules/' + name
    return existsSync(dir + '/' + key + '/package.json') &&
      versions[key]?.version === locked[key]?.version
  })
  if (!current || existsSync(stamp) && readFileSync(stamp, 'utf8') !== digest) npm(dir, 'ci', '--include=dev', '--no-audit', '--no-fund')
  else if (dir === nodeDir) {
    // npm copies file: dependencies when install-links is enabled. Refresh only the local package.
    for (const name of readdirSync('shared/domain')) {
      const original = 'shared/domain/' + name
      const copy = dir + '/node_modules/@wallet/domain/' + name
      if (!existsSync(copy) || !readFileSync(copy).equals(readFileSync(original))) copyFileSync(original, copy)
    }
  }
  if (!existsSync(stamp) || readFileSync(stamp, 'utf8') !== digest) writeFileSync(stamp, digest)
}
function python(test = false) {
  const exe = resolve('.venv', win ? 'Scripts/python.exe' : 'bin/python')
  const colab = process.env.APP_RUNTIME === 'colab' && !win
  if (!existsSync(exe)) {
    const withoutPip = colab && spawnSync('python3', ['-c', 'import ensurepip']).status !== 0
    run(win ? 'python' : 'python3', ['-m', 'venv', ...(withoutPip ? ['--without-pip'] : []), '.venv'])
  }
  // Minimal Linux images can omit ensurepip. Only install into the isolated venv.
  if (colab && spawnSync(exe, ['-c', 'import pip']).status !== 0)
    run('python3', ['-m', 'pip', '--python', exe, 'install', 'pip'])
  const probe = 'import sys; assert sys.version_info >= (3,11); import fastapi,uvicorn,sqlalchemy,alembic,argon2,multipart,openpyxl,dotenv,babel,defusedxml,sqlcipher3,pymysql,psycopg'
  if (spawnSync(exe, ['-c', probe + (test ? ',pytest,httpx' : '')]).status !== 0)
    run(exe, ['-m', 'pip', 'install', test ? '.[test]' : '.'], pyDir)
  return exe
}
async function checkPort(host, port) {
  const probe = createServer()
  probe.listen(port, host)
  try { await once(probe, 'listening') }
  catch (error) { throw Error(host + ':' + port + ' ' + error.code) }
  await new Promise(done => probe.close(done))
}
function open(url) {
  const app = win ? 'rundll32.exe' : process.platform === 'darwin' ? 'open' : 'xdg-open'
  const child = spawn(app, win ? ['url.dll,FileProtocolHandler', url] : [url], { stdio: 'ignore', detached: true })
  child.on('error', () => console.warn('Please open ' + url))
  child.unref()
}
async function serve(cfg, py, dev) {
  const built = resolve(output(cfg.backend), 'app')
  const api = !dev ? spawn(py || process.execPath, py ?
    ['-I','-S','-B',resolve(built,'server.py'),'--supervised'] :
    ['--no-global-search-paths',resolve(built,'server.mjs')], {
      stdio: py ? ['pipe','inherit','inherit'] : 'inherit',
      env: {...process.env, WEALTH_WALLET_STATE_ROOT:root,
        WEALTH_WALLET_ENV_FILE:process.env.WEALTH_WALLET_ENV_FILE || resolve(root,'.env')}
    }) : py ? spawn(py, ['-m', 'app.start', '--supervised'], { cwd: pyDir, stdio: ['pipe', 'inherit', 'inherit'] }) :
    spawn(process.execPath, ['--experimental-strip-types', nodeDir + '/src/start.ts'], { stdio: 'inherit' })
  let web, stopping = false
  async function stop() {
    stopping = true
    if (api.exitCode === null && !api.killed) {
      if (py) api.stdin.end()
      else api.kill()
    }
    await web?.close()
  }
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, stop)
  if (process.send) process.once('disconnect', stop)
  const exited = once(api, 'exit')
  if (process.env.APP_RUNTIME === 'colab') {
    process.stdin.once('end', stop)
    process.stdin.resume()
    exited.finally(() => process.stdin.pause())
  }
  try {
    const health = 'http://' + (cfg.backHost === '0.0.0.0' ? '127.0.0.1' : cfg.backHost) + ':' + cfg.backPort + '/api/health'
    const deadline = Date.now() + 60000
    while (!stopping) {
      if (api.exitCode !== null || api.signalCode || Date.now() > deadline) throw Error('Backend failed health check')
      const response = await fetch(health, { signal: AbortSignal.timeout(1500) }).catch(() => null)
      if (response?.ok && (await response.json()).status === 'ok') break
      await new Promise(done => setTimeout(done, 250))
    }
    if (stopping) return
    if (dev) {
      const { frontend } = await import('../frontend/run.mjs')
      web = await frontend()
    }
    console.log('Frontend ' + cfg.web + '\nAPI ' + cfg.api)
    if (cfg.open) open(cfg.web)
    const [code] = await exited
    if (!stopping) process.exitCode = code ?? 1
  } finally { await stop() }
}
async function main() {
  const { command, args, overrides } = parseRunArgs(process.argv.slice(2))
  if (['help', '-h', '--help'].includes(command)) return console.log(usage)
  if (!['default', 'prepare', 'build', 'package', 'release', 'clean', 'start', 'dev', 'test', 'migrate', 'demo'].includes(command) ||
    (args.length && command !== 'demo')) throw Error(usage)
  const [major, minor] = process.versions.node.split('.').map(Number)
  if (major < 22 || major === 22 && minor < 13) throw Error('Node.js 22.13+ required')
  // Both launchers start a fresh Node process. Its children inherit the same overrides.
  Object.assign(process.env, overrides)
  const cfg = runtime(process.env, { dev: command === 'dev' })
  if (command === 'clean') return clean(cfg)
  const pack = ['package','release'].includes(command)
  if (command === 'release') {
    if (cfg.android && (cfg.buildType !== 'release' || cfg.output === 'aab'))
      throw Error('Android release requires signed release APK')
    run(process.execPath, ['scripts/run.mjs', 'test'])
  }
  if (command === 'prepare') {
    dependencies('frontend')
    if (!cfg.local && !cfg.android) {
      if (cfg.backend === 'python' || process.env.APP_RUNTIME === 'colab') python()
      if (cfg.backend === 'node') dependencies(nodeDir)
    }
    return
  }
  if (cfg.android) {
    if (!pack && !['default', 'build', 'test'].includes(command)) throw Error('Use build or test in Android mode')
    if (command === 'test') { dependencies('frontend'); return npm('frontend', 'test') }
    const { buildAndroid } = await import('./android.mjs')
    buildAndroid(cfg, () => { dependencies('frontend'); npm('frontend', 'run', 'build') })
    if (pack) deliver(cfg,{pack})
    return
  }
  const page = resolve(cfg.outDir, 'index.html')
  if (cfg.local) {
    if (['migrate', 'demo'].includes(command)) throw Error('Database commands require APP_MODE=server')
    if (command === 'start') {
      if (!existsSync(page)) throw Error('Missing index.html. Run build first')
      console.log(page)
      if (cfg.open) open(pathToFileURL(page).href)
      return
    }
    dependencies('frontend')
    if (command === 'test') return npm('frontend', 'test')
    if (command === 'dev') {
      const { frontend } = await import('../frontend/run.mjs')
      const web = await frontend()
      const stop = () => web.close()
      for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, stop)
      if (process.send) process.once('disconnect', stop)
      console.log('Wealth Wallet · Standalone (Vite)\nFrontend ' + cfg.web)
      if (cfg.open) open(cfg.web)
      return
    }
    npm('frontend', 'run', 'build')
    const html = readFileSync(page, 'utf8')
    if (!html.includes('<style>') || !html.includes('<script>') || /<script[^>]*\bsrc=|<link\b[^>]*href=/i.test(html))
      throw Error('Invalid standalone bundle')
    console.log('Wealth Wallet · Standalone\nBuild: Success\n' + page + '\n请直接双击 index.html 使用，无需服务器，可关闭终端。')
    if (pack) deliver(cfg,{pack})
    if (!pack && cfg.open) open(pathToFileURL(page).href)
    return
  }
  const dev = command === 'dev'
  const launch = ['default', 'start', 'dev'].includes(command)
  if (command === 'start') {
    const app = resolve(output(cfg.backend),'app')
    for (const file of ['build.json','dist/server/index.html',cfg.backend === 'node' ? 'server.mjs' : 'server.py'])
      if (!existsSync(resolve(app,file))) throw Error('Missing ' + file + '. Run build first for BACKEND_TYPE=' + cfg.backend)
  }
  if (launch) {
    await checkPort(cfg.frontHost, cfg.frontPort)
    if (dev) await checkPort(cfg.backHost, cfg.backPort)
  }
  if (command !== 'start' && !['demo', 'migrate'].includes(command)) dependencies('frontend')
  Object.assign(process.env, {
    BACKEND_HOST: cfg.backHost, BACKEND_PORT: String(cfg.backPort), APP_ENV: cfg.environment,
    WEALTH_WALLET_SERVE_WEB: launch && !dev ? '1' : '0'
  })
  if (Object.keys(overrides).length && command !== 'test') process.env.WEALTH_WALLET_ENV_READONLY = '1'
  const installed = resolve('.venv', win ? 'Scripts/python.exe' : 'bin/python')
  const py = cfg.backend !== 'python' ? null : command !== 'start' ? python(command === 'test') :
    existsSync(installed) ? installed : win ? 'python' : 'python3'
  if (!py && command !== 'start') dependencies(nodeDir)
  if (pack || command === 'build' || command === 'default') {
    if (py) dependencies(nodeDir) // reuse the pinned Swagger UI assets for offline FastAPI docs
    if (!py) npm(nodeDir,'run','build')
    deliver(cfg,{py,npm,pack})
    if (command === 'release') run(process.execPath,['scripts/offline-test.mjs',cfg.backend])
    if (command !== 'default') return
  }
  if (launch && !dev) return serve(cfg,py,false)
  if (command === 'test') {
    run(process.execPath, ['--test', 'scripts/config.test.mjs', 'scripts/delivery.test.mjs'])
    if (py) run(py, ['-m', 'pytest', '-q'], pyDir)
    else npm(nodeDir, 'test')
    return npm('frontend', 'test')
  }
  if (command === 'demo') return py ? run(py, ['-m', 'app.demo', ...args], pyDir) : run(process.execPath, ['--experimental-strip-types', cli, 'demo', ...args])
  if (py) run(py, ['-m', 'alembic', 'upgrade', 'head'], pyDir)
  else run(process.execPath, ['--experimental-strip-types', cli, 'migrate'])
  if (!launch) return
  await serve(cfg, py, dev)
}
main().catch(error => { console.error('Wealth Wallet:', error.message); process.exitCode = 1 })
