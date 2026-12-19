import { spawn, spawnSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync, readdirSync, copyFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { resolve } from 'node:path'
import { createServer } from 'node:net'
import { once } from 'node:events'
import { pathToFileURL } from 'node:url'
import { runtime, root } from '../frontend/mode.mjs'
import { USAGE, parseCommandOptions, parseRunArgs } from './run-args.mjs'
import { clean, deliver, findNodeLicense, output, releaseVersionDir } from './delivery.mjs'
import { verifyReleaseDirectory } from './release-verify.mjs'
import { checkVersionConsistency, readVersion } from './version.mjs'

process.chdir(root)
const win = process.platform === 'win32'
const pyDir = 'backend/python'
const nodeDir = 'backend/node'
const cli = nodeDir + '/src/cli.js'

function run(program, argv, cwd = root, env = process.env) {
  const result = spawnSync(program, argv, { cwd, stdio: 'inherit', env })
  if (result.error) throw result.error
  if (result.status !== 0) throw Error(program + ' failed (' + (result.status ?? result.signal) + ')')
}

function makeNpm(env = process.env) {
  return function npm(cwd, ...argv) {
    // Only internal, constant npm arguments reach cmd.exe.
    if (win) run(process.env.ComSpec || 'cmd.exe', ['/d', '/c', 'npm.cmd', ...argv], cwd, env)
    else run('npm', argv, cwd, env)
  }
}

const npm = makeNpm()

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
  if (colab && spawnSync(exe, ['-c', 'import pip']).status !== 0) {
    run('python3', ['-m', 'pip', '--python', exe, 'install', 'pip'])
  }
  const probe = 'import sys; assert sys.version_info >= (3,11); import fastapi,uvicorn,sqlalchemy,alembic,argon2,multipart,openpyxl,dotenv,babel,defusedxml,sqlcipher3,pymysql,psycopg'
  if (spawnSync(exe, ['-c', probe + (test ? ',pytest,httpx' : '')]).status !== 0) {
    run(exe, ['-m', 'pip', 'install', test ? '.[test]' : '.'], pyDir)
  }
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
  const api = !dev ? spawn(py || process.execPath, py
    ? ['-I', '-S', '-B', resolve(built, 'server.py'), '--supervised']
    : ['--no-global-search-paths', resolve(built, 'server.mjs')], {
      stdio: py ? ['pipe', 'inherit', 'inherit'] : 'inherit',
      env: {
        ...process.env,
        WEALTH_WALLET_STATE_ROOT: root,
        WEALTH_WALLET_ENV_FILE: process.env.WEALTH_WALLET_ENV_FILE || resolve(root, '.env'),
      },
    }) : py
    ? spawn(py, ['-m', 'app.start', '--supervised'], { cwd: pyDir, stdio: ['pipe', 'inherit', 'inherit'] })
    : spawn(process.execPath, ['--experimental-strip-types', nodeDir + '/src/start.ts'], { stdio: 'inherit' })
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
  } finally {
    await stop()
  }
}

async function runRelease(opts, overrides) {
  const targets = opts.target !== 'all'
    ? [opts.target]
    : ['node', 'python', 'standalone', ...(opts.skipAndroid ? [] : ['android'])]

  // Pre-flight checks before starting long builds/tests
  if (existsSync(resolve(root, 'VERSION'))) {
    checkVersionConsistency(root)
  }

  const baseEnv = { ...process.env, AUTO_OPEN_BROWSER: 'false' }
  const targetConfigs = Object.create(null)

  if (targets.includes('node')) {
    if (!findNodeLicense()) {
      throw Error('Node self-contained release requires an official portable Node distribution with LICENSE file')
    }
    const env = { ...baseEnv, APP_MODE: 'server', BACKEND_TYPE: 'node', APP_ENV: 'production', WEALTH_WALLET_SERVE_WEB: '0' }
    targetConfigs.node = { env, cfg: runtime(env) }
  }
  if (targets.includes('python')) {
    const env = { ...baseEnv, APP_MODE: 'server', BACKEND_TYPE: 'python', APP_ENV: 'production', WEALTH_WALLET_SERVE_WEB: '0' }
    targetConfigs.python = { env, cfg: runtime(env) }
  }
  if (targets.includes('standalone')) {
    const env = { ...baseEnv, APP_MODE: 'standalone', STANDALONE_STORAGE: 'file', STANDALONE_OUTPUT_DIR: 'dist/standalone' }
    targetConfigs.standalone = { env, cfg: runtime(env) }
  }
  if (targets.includes('android')) {
    if ((overrides.ANDROID_BUILD_TYPE && overrides.ANDROID_BUILD_TYPE !== 'release') || overrides.ANDROID_OUTPUT === 'aab') {
      throw Error('Android release requires signed release APK (ANDROID_BUILD_TYPE=release ANDROID_OUTPUT=apk)')
    }
    const env = { ...baseEnv, APP_MODE: 'android', ANDROID_BUILD_TYPE: 'release', ANDROID_OUTPUT: 'apk' }
    const cfg = runtime(env)
    const { preflightAndroid } = await import('./android.mjs')
    preflightAndroid(cfg, env, root)
    targetConfigs.android = { env, cfg }
  }

  // Clean only dist build outputs when --clean is requested; existing valid release packages are preserved until verification succeeds
  if (opts.clean) {
    for (const t of targets) {
      clean(targetConfigs[t].cfg, { mode: 'target', includeReleaseInTarget: false })
    }
  }

  // Run automated tests for selected targets
  run(process.execPath, ['--test', 'scripts/config.test.mjs', 'scripts/delivery.test.mjs'])
  dependencies('frontend')

  let pyExe = null
  if (targets.includes('node')) {
    dependencies(nodeDir)
    const nodeNpm = makeNpm(targetConfigs.node.env)
    nodeNpm(nodeDir, 'run', 'build')
    nodeNpm(nodeDir, 'test')
  }
  if (targets.includes('python')) {
    pyExe = python(true)
    run(pyExe, ['-m', 'pytest', '-q'], pyDir, targetConfigs.python.env)
  }

  const frontTestEnv = targets.includes('standalone')
    ? targetConfigs.standalone.env
    : targets.includes('android')
      ? targetConfigs.android.env
      : (targetConfigs.node || targetConfigs.python).env
  makeNpm(frontTestEnv)('frontend', 'test')

  // Build, package into staging, verify in staging, and atomically commit each target
  for (const t of targets) {
    const { env, cfg } = targetConfigs[t]
    const scopedNpm = makeNpm(env)
    if (t === 'node') {
      await deliver(cfg, {
        npm: scopedNpm,
        pack: true,
        variant: 'all',
        verifyHook: ({ stageReleaseDir }) => {
          run(process.execPath, ['scripts/offline-test.mjs', 'node', stageReleaseDir], root, env)
        },
      })
    } else if (t === 'python') {
      dependencies(nodeDir) // pinned offline Swagger UI static assets
      await deliver(cfg, {
        py: pyExe || python(false),
        npm: scopedNpm,
        pack: true,
        variant: 'all',
        verifyHook: ({ stageReleaseDir }) => {
          run(process.execPath, ['scripts/offline-test.mjs', 'python', stageReleaseDir], root, env)
        },
      })
    } else if (t === 'standalone') {
      await deliver(cfg, {
        npm: scopedNpm,
        pack: true,
        variant: 'all',
        verifyHook: ({ stageReleaseDir }) => {
          verifyReleaseDirectory(stageReleaseDir, { expectedVersion: readVersion(root) })
        },
      })
    } else if (t === 'android') {
      const { buildAndroid } = await import('./android.mjs')
      await deliver(cfg, {
        npm: scopedNpm,
        pack: true,
        variant: 'all',
        buildAndroidFn: stagedOut => buildAndroid(cfg, () => scopedNpm('frontend', 'run', 'build'), stagedOut, env),
        verifyHook: ({ stageReleaseDir }) => {
          verifyReleaseDirectory(stageReleaseDir, { expectedVersion: readVersion(root) })
        },
      })
    }
  }

  verifyReleaseDirectory(releaseVersionDir(), { expectedVersion: readVersion(root) })
}

async function main() {
  const { command, args, overrides } = parseRunArgs(process.argv.slice(2))
  const opts = parseCommandOptions(command, args)
  if (opts.help) return console.log(USAGE)

  const [major, minor] = process.versions.node.split('.').map(Number)
  if (major < 22 || major === 22 && minor < 13) throw Error('Node.js 22.13+ required')

  // Both launchers start a fresh Node process. Its children inherit the same overrides without modifying .env.
  Object.assign(process.env, overrides)

  if (command === 'clean') {
    let cfg = null
    if (opts.mode === 'target') {
      cfg = runtime(process.env)
    } else {
      try { cfg = runtime(process.env) } catch (err) {
        if (overrides.APP_MODE || overrides.BACKEND_TYPE || overrides.STANDALONE_OUTPUT_DIR) throw err
      }
    }
    clean(cfg, { mode: opts.mode, version: opts.version, dryRun: opts.dryRun })
    return
  }

  if (command === 'release') {
    await runRelease(opts, overrides)
    return
  }

  const cfg = runtime(process.env, { dev: command === 'dev' })
  const pack = command === 'package'

  if (command === 'prepare') {
    dependencies('frontend')
    if (!cfg.local && !cfg.android) {
      if (cfg.backend === 'python' || process.env.APP_RUNTIME === 'colab') python()
      if (cfg.backend === 'node') dependencies(nodeDir)
    }
    return
  }

  if (cfg.android) {
    if (!pack && !['default', 'build', 'test'].includes(command)) throw Error('Use build, package or test in Android mode')
    if (command === 'test') {
      if (existsSync(resolve(root, 'VERSION'))) checkVersionConsistency(root)
      dependencies('frontend')
      return npm('frontend', 'test')
    }
    if (opts.clean) clean(cfg, { mode: 'target', includeReleaseInTarget: false })
    dependencies('frontend')
    const { buildAndroid } = await import('./android.mjs')
    await deliver(cfg, {
      npm,
      pack,
      variant: opts.variant || 'all',
      buildAndroidFn: stagedOut => buildAndroid(cfg, () => npm('frontend', 'run', 'build'), stagedOut, process.env),
    })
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
    if (command === 'test') {
      if (existsSync(resolve(root, 'VERSION'))) checkVersionConsistency(root)
      return npm('frontend', 'test')
    }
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
    if (opts.clean) clean(cfg, { mode: 'target', includeReleaseInTarget: false })
    await deliver(cfg, { npm, pack, variant: opts.variant || 'all' })
    console.log('请直接双击 index.html 使用，无需服务器，可关闭终端。')
    if (!pack && cfg.open) open(pathToFileURL(page).href)
    return
  }

  const dev = command === 'dev'
  const launch = ['default', 'start', 'dev'].includes(command)
  if (command === 'start') {
    const app = resolve(output(cfg.backend), 'app')
    for (const file of ['build.json', 'dist/server/index.html', cfg.backend === 'node' ? 'server.mjs' : 'server.py']) {
      if (!existsSync(resolve(app, file))) throw Error('Missing ' + file + '. Run build first for BACKEND_TYPE=' + cfg.backend)
    }
  }
  if (launch) {
    await checkPort(cfg.frontHost, cfg.frontPort)
    if (dev) await checkPort(cfg.backHost, cfg.backPort)
  }
  if (command !== 'start' && !['demo', 'migrate'].includes(command)) dependencies('frontend')
  Object.assign(process.env, {
    BACKEND_HOST: cfg.backHost,
    BACKEND_PORT: String(cfg.backPort),
    APP_ENV: cfg.environment,
    WEALTH_WALLET_SERVE_WEB: launch && !dev ? '1' : '0',
  })
  if (Object.keys(overrides).length && command !== 'test') process.env.WEALTH_WALLET_ENV_READONLY = '1'
  const installed = resolve('.venv', win ? 'Scripts/python.exe' : 'bin/python')
  const py = cfg.backend !== 'python'
    ? null
    : command !== 'start'
      ? python(command === 'test')
      : existsSync(installed) ? installed : win ? 'python' : 'python3'
  if (!py && command !== 'start') dependencies(nodeDir)

  if (pack || command === 'build' || command === 'default') {
    if (opts.clean) clean(cfg, { mode: 'target', includeReleaseInTarget: false })
    if (py) dependencies(nodeDir) // reuse pinned Swagger UI assets for offline FastAPI docs
    if (!py) npm(nodeDir, 'run', 'build')
    await deliver(cfg, { py, npm, pack, variant: opts.variant || 'all' })
    if (command !== 'default') return
  }

  if (launch && !dev) return serve(cfg, py, false)
  if (command === 'test') {
    if (existsSync(resolve(root, 'VERSION'))) checkVersionConsistency(root)
    run(process.execPath, ['--test', 'scripts/config.test.mjs', 'scripts/delivery.test.mjs'])
    if (py) run(py, ['-m', 'pytest', '-q'], pyDir)
    else npm(nodeDir, 'test')
    return npm('frontend', 'test')
  }
  if (command === 'demo') {
    return py
      ? run(py, ['-m', 'app.demo', ...opts.demoArgs], pyDir)
      : run(process.execPath, ['--experimental-strip-types', cli, 'demo', ...opts.demoArgs])
  }
  if (py) run(py, ['-m', 'alembic', 'upgrade', 'head'], pyDir)
  else run(process.execPath, ['--experimental-strip-types', cli, 'migrate'])
  if (!launch) return
  await serve(cfg, py, dev)
}

main().catch(error => { console.error('Wealth Wallet:', error.message); process.exitCode = 1 })
