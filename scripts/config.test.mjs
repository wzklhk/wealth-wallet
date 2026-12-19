import test from 'node:test'
import assert from 'node:assert/strict'
import { runtime } from '../frontend/mode.mjs'
import { parseCommandOptions, parseRunArgs } from './run-args.mjs'
import { computeAndroidVersionCode, isValidSemver, parseGitTag, parseSemver } from './version.mjs'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync, copyFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

test('temporary overrides work on either side of a command and preserve values', () => {
  const { command, args, overrides } = parseRunArgs([
    'APP_MODE=server', 'build', 'APP_MODE=standalone', 'APP_NAME=My Wallet=a=b', 'API_BASE_URL=',
  ])
  assert.equal(command, 'build')
  assert.deepEqual(args, [])
  assert.deepEqual({ ...overrides }, { APP_MODE: 'standalone', APP_NAME: 'My Wallet=a=b', API_BASE_URL: '' })
  assert.equal(parseRunArgs(['APP_MODE=standalone']).command, 'default')
  assert.equal(parseRunArgs([]).command, 'default')
  assert.equal(parseRunArgs(['dev']).command, 'dev')
  assert.deepEqual(parseRunArgs(['demo', '--language', 'en', 'APP_MODE=server']).args, ['--language', 'en'])
  assert.deepEqual(parseRunArgs(['demo', '--language=en']).args, ['--language=en'])
  for (const bad of ['=value', '2BAD=value', 'BAD-KEY=value']) {
    assert.throws(() => parseRunArgs([bad]), /KEY=VALUE/)
  }
})

test('command option parser covers build, package, release, clean, help, and rejects illegal commands/options', () => {
  // Help commands
  assert.equal(parseCommandOptions('help', []).help, true)
  assert.equal(parseCommandOptions('-h', []).help, true)
  assert.equal(parseCommandOptions('--help', []).help, true)
  assert.equal(parseCommandOptions('release', ['--help']).help, true)

  // build
  assert.deepEqual(parseCommandOptions('build', []), { help: false, clean: false })
  assert.deepEqual(parseCommandOptions('build', ['--clean']), { help: false, clean: true })
  assert.throws(() => parseCommandOptions('build', ['--variant', 'runtime']), /Invalid option for build/)

  // package
  assert.deepEqual(parseCommandOptions('package', []), { help: false, clean: false, variant: 'all' })
  assert.deepEqual(parseCommandOptions('package', ['--variant', 'runtime', '--clean']), { help: false, clean: true, variant: 'runtime' })
  assert.deepEqual(parseCommandOptions('package', ['--variant=self-contained']), { help: false, clean: false, variant: 'self-contained' })
  assert.throws(() => parseCommandOptions('package', ['--variant']), /Missing value for --variant/)
  assert.throws(() => parseCommandOptions('package', ['--variant', 'docker']), /--variant must be/)
  assert.throws(() => parseCommandOptions('package', ['--skip-android']), /Invalid option for package/)

  // release
  assert.deepEqual(parseCommandOptions('release', []), { help: false, clean: false, skipAndroid: false, target: 'all' })
  assert.deepEqual(parseCommandOptions('release', ['--clean', '--skip-android']), { help: false, clean: true, skipAndroid: true, target: 'all' })
  for (const target of ['node', 'python', 'standalone', 'android', 'all']) {
    assert.equal(parseCommandOptions('release', ['--target', target]).target, target)
    assert.equal(parseCommandOptions('release', [`--target=${target}`]).target, target)
  }
  assert.throws(() => parseCommandOptions('release', ['--target', 'android', '--skip-android']), /Cannot combine --target android with --skip-android/)
  assert.throws(() => parseCommandOptions('release', ['--target', 'rust']), /--target must be/)
  assert.throws(() => parseCommandOptions('release', ['--target']), /Missing value for --target/)
  assert.throws(() => parseCommandOptions('release', ['--unknown']), /Invalid option for release/)

  // clean
  assert.deepEqual(parseCommandOptions('clean', []), { help: false, mode: 'target', version: null, dryRun: false })
  assert.deepEqual(parseCommandOptions('clean', ['--build']), { help: false, mode: 'build', version: null, dryRun: false })
  assert.deepEqual(parseCommandOptions('clean', ['--release']), { help: false, mode: 'release', version: null, dryRun: false })
  assert.deepEqual(parseCommandOptions('clean', ['--all', '--dry-run']), { help: false, mode: 'all', version: null, dryRun: true })
  assert.deepEqual(parseCommandOptions('clean', ['--release', '--version', '0.1.0']), { help: false, mode: 'release', version: '0.1.0', dryRun: false })
  assert.deepEqual(parseCommandOptions('clean', ['--release', '--version=1.0.0-rc.1', '--dry-run']), { help: false, mode: 'release', version: '1.0.0-rc.1', dryRun: true })

  // illegal clean arguments
  assert.throws(() => parseCommandOptions('clean', ['--version', '0.1.0']), /--version requires --release/)
  assert.throws(() => parseCommandOptions('clean', ['--all', '--version', '0.1.0']), /--version requires --release/)
  assert.throws(() => parseCommandOptions('clean', ['--build', '--version', '0.1.0']), /--version requires --release/)
  for (const badVer of ['../0.1.0', '0.1', 'v0.1.0', '01.1.0', '0.1.0/../../data', '']) {
    assert.throws(() => parseCommandOptions('clean', ['--release', '--version', badVer]))
  }

  // illegal commands & unexpected args on parameterless commands
  for (const badCmd of ['deploy', 'publish', 'rm', ' drop']) {
    assert.throws(() => parseCommandOptions(badCmd, []), /Unknown command/)
  }
  for (const cmd of ['dev', 'prepare', 'start', 'test', 'migrate', 'default']) {
    assert.throws(() => parseCommandOptions(cmd, ['--extra']), /Unexpected option/)
  }
})

test('launcher overrides inherited settings before mode validation without leaking values or modifying .env', () => {
  const env = { ...process.env, APP_MODE: 'android', ANDROID_BUILD_TYPE: 'invalid', AUTO_OPEN_BROWSER: 'false' }
  const run = (...args) => spawnSync(process.execPath, [fileURLToPath(new URL('./run.mjs', import.meta.url)), ...args],
    { env, encoding: 'utf8' })
  for (const args of [['APP_MODE=standalone', 'migrate'], ['migrate', 'APP_MODE=standalone']]) {
    const result = run(...args)
    assert.equal(result.status, 1)
    assert.match(result.stderr, /Database commands require APP_MODE=server/)
  }
  const invalid = run('APP_MODE=invalid-value')
  assert.match(invalid.stderr, /APP_MODE must be/)
  assert.doesNotMatch(invalid.stderr, /invalid-value/)
  assert.match(run('build').stderr, /ANDROID_BUILD_TYPE must be/)
  assert.match(run('help').stdout, /KEY=VALUE/)
  assert.equal(run('unknown-cmd').status, 1)
  assert.match(run('unknown-cmd').stderr, /Unknown command/)
  assert.equal(run('build', '--illegal-flag').status, 1)
  assert.match(run('build', '--illegal-flag').stderr, /Invalid option for build/)
})

test('configuration priority: CLI KEY=VALUE > process.env > .env > defaults and .env remains untouched', t => {
  const tempRepo = mkdtempSync(join(tmpdir(), 'wallet-cfg-prio-'))
  t.after(() => rmSync(tempRepo, { recursive: true, force: true }))
  for (const dir of ['frontend', 'scripts', 'shared/domain']) mkdirSync(join(tempRepo, dir), { recursive: true })
  for (const file of ['VERSION', 'frontend/mode.mjs', 'frontend/package.json', 'scripts/version.mjs',
    'scripts/delivery.mjs', 'scripts/release-verify.mjs', 'scripts/run.mjs', 'scripts/run-args.mjs',
    'shared/domain/currencies.json']) {
    copyFileSync(resolve(file), join(tempRepo, file))
  }
  const dotEnvContent = 'APP_MODE=server\nBACKEND_TYPE=python\nFRONTEND_PORT=8111\n'
  writeFileSync(join(tempRepo, '.env'), dotEnvContent)

  // .env has BACKEND_TYPE=python, process.env sets BACKEND_TYPE=node, CLI sets APP_MODE=standalone
  const resEnvWinsOverDotEnv = spawnSync(
    process.execPath,
    [join(tempRepo, 'scripts/run.mjs'), 'start'],
    { encoding: 'utf8', env: { PATH: '', SystemRoot: process.env.SystemRoot, BACKEND_TYPE: 'node', AUTO_OPEN_BROWSER: 'false' } }
  )
  assert.equal(resEnvWinsOverDotEnv.status, 1)
  assert.match(resEnvWinsOverDotEnv.stderr, /BACKEND_TYPE=node/)

  const resCliWinsOverEnv = spawnSync(
    process.execPath,
    [join(tempRepo, 'scripts/run.mjs'), 'start', 'BACKEND_TYPE=python'],
    { encoding: 'utf8', env: { PATH: '', SystemRoot: process.env.SystemRoot, BACKEND_TYPE: 'node', AUTO_OPEN_BROWSER: 'false' } }
  )
  assert.equal(resCliWinsOverEnv.status, 1)
  assert.match(resCliWinsOverEnv.stderr, /BACKEND_TYPE=python/)

  // Ensure .env was never modified by CLI or env overrides
  assert.equal(readFileSync(join(tempRepo, '.env'), 'utf8'), dotEnvContent)
})

test('semantic versioning, git tags, and monotonic Android versionCode', () => {
  for (const valid of ['0.1.0', '0.1.1', '0.2.0', '1.0.0', '1.0.0-rc.1', '2.3.4-beta.2']) {
    assert.equal(isValidSemver(valid), true)
    assert.equal(parseSemver(valid).version, valid)
  }
  assert.equal(parseSemver('1.0.0-rc.1').isPrerelease, true)
  assert.equal(parseSemver('1.0.0').isPrerelease, false)
  assert.equal(parseGitTag('v1.0.0-rc.1').version, '1.0.0-rc.1')
  assert.equal(parseGitTag('v0.1.0').isPrerelease, false)

  for (const badTag of ['0.1.0', 'v01.0.0', 'v1.0', 'v1.0.0-', 'release-1.0.0']) {
    assert.throws(() => parseGitTag(badTag))
  }

  const ordered = [
    '0.1.0-alpha.1', '0.1.0-beta.1', '0.1.0-rc.1', '0.1.0-rc.2', '0.1.0',
    '0.1.1-rc.1', '0.1.1', '0.2.0', '1.0.0-rc.1', '1.0.0', '1.0.1',
  ]
  const codes = ordered.map(computeAndroidVersionCode)
  for (let i = 1; i < codes.length; i++) {
    assert.ok(codes[i] > codes[i - 1], `Expected versionCode(${ordered[i]})=${codes[i]} > versionCode(${ordered[i - 1]})=${codes[i - 1]}`)
    assert.ok(codes[i] <= 2100000000)
  }
})

test('legacy and explicit modes', () => {
  assert.ok(runtime({ APP_MODE: undefined, VITE_EXCEL_MODE: 'true' }).local)
  assert.equal(runtime({ APP_MODE: 'server', VITE_EXCEL_MODE: 'true', BACKEND_TYPE: 'node' }).backend, 'node')
})

test('no server validation for standalone', () => {
  assert.equal(runtime({
    APP_MODE: 'standalone', BACKEND_TYPE: 'bad', BACKEND_PORT: 'bad',
    SQLITE_ENCRYPTION: 'bad', DATABASE_URL: 'bad', STANDALONE_STORAGE: 'indexeddb',
  }).storage, 'indexeddb')
})

test('standalone dev uses the frontend address and ignores backend settings', () => {
  const env = {
    APP_MODE: 'standalone', FRONTEND_HOST: '127.0.0.1', FRONTEND_PORT: '9108',
    BACKEND_PORT: '9108', DATABASE_URL: 'bad', BACKEND_TYPE: 'bad', AUTO_OPEN_BROWSER: 'false',
  }
  const cfg = runtime(env, { dev: true })
  assert.equal(cfg.web, 'http://127.0.0.1:9108')
  assert.equal(cfg.api, undefined)
  assert.equal(cfg.open, false)
  assert.throws(() => runtime({ ...env, FRONTEND_PORT: '0' }, { dev: true }), /FRONTEND_PORT/)
  assert.equal(runtime({ ...env, FRONTEND_PORT: '0' }).web, undefined)
})

test('server shares the public address except in dev', () => {
  const env = {
    APP_MODE: 'server', FRONTEND_HOST: '0.0.0.0', FRONTEND_PORT: '9108',
    BACKEND_HOST: '127.0.0.1', BACKEND_PORT: '9108', API_BASE_URL: 'invalid',
  }
  const cfg = runtime(env)
  assert.equal(cfg.backHost, cfg.frontHost)
  assert.equal(cfg.backPort, 9108)
  assert.equal(cfg.api, 'http://127.0.0.1:9108/api')
  assert.throws(() => runtime(env, { dev: true }), /must differ/)
  const dev = runtime({ ...env, BACKEND_PORT: '9109', API_BASE_URL: undefined }, { dev: true })
  assert.equal(dev.api, 'http://127.0.0.1:9109/api')
})

test('fail closed on invalid settings', () => {
  for (const [name, value] of Object.entries({
    APP_MODE: 'auto', BACKEND_TYPE: 'java', APP_ENV: 'staging',
    FRONTEND_PORT: '0', BACKEND_PORT: '12.3', API_BASE_URL: 'ftp://example.com/api', DATABASE_URL: 'foo',
    SQLITE_ENCRYPTION: 'yes', AUTO_OPEN_BROWSER: '1',
  })) {
    assert.throws(() => runtime({ APP_MODE: 'server', [name]: value }, { dev: true }))
  }
  assert.throws(() => runtime({ APP_MODE: 'standalone', STANDALONE_STORAGE: 'localstorage' }))
  assert.throws(() => runtime({ APP_MODE: 'standalone', STANDALONE_OUTPUT_DIR: 'frontend' }))
  for (const folder of ['dist/runtime-node/app', 'dist/runtime-python/config', 'dist/.tmp', 'release', 'dist/android', 'deploy', 'colab']) {
    assert.throws(() => runtime({ APP_MODE: 'standalone', STANDALONE_OUTPUT_DIR: folder }))
  }
})

test('android uses explicit combinations and HTTPS origins only', async () => {
  const { tasks } = await import('./android.mjs')
  const cfg = { APP_MODE: 'android', ANDROID_BUILD_TYPE: 'debug', ANDROID_OUTPUT: 'apk' }
  assert.equal(tasks(runtime(cfg))[0].task, 'assembleDebug')
  assert.throws(() => runtime({ ...cfg, ANDROID_OUTPUT: 'both' }))
  assert.throws(() => runtime({ ...cfg, ANDROID_DEFAULT_SERVER_URL: 'https://user:pw@example.org' }))
  assert.deepEqual(tasks(runtime({ ...cfg, ANDROID_BUILD_TYPE: 'release', ANDROID_OUTPUT: 'both' })).map(x => x.task),
    ['assembleRelease', 'bundleRelease'])
})
