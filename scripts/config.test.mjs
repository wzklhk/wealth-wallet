import test from 'node:test'
import assert from 'node:assert/strict'
import { runtime } from '../frontend/mode.mjs'
import { parseRunArgs } from './run-args.mjs'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

test('temporary overrides work on either side of a command and preserve values', () => {
  const { command, args, overrides } = parseRunArgs([
    'APP_MODE=server', 'build', 'APP_MODE=standalone', 'APP_NAME=My Wallet=a=b', 'API_BASE_URL=',
  ])
  assert.equal(command, 'build')
  assert.deepEqual(args, [])
  assert.deepEqual({ ...overrides }, { APP_MODE:'standalone', APP_NAME:'My Wallet=a=b', API_BASE_URL:'' })
  assert.equal(parseRunArgs(['APP_MODE=standalone']).command, 'default')
  assert.equal(parseRunArgs([]).command, 'default')
  assert.equal(parseRunArgs(['dev']).command, 'dev')
  assert.deepEqual(parseRunArgs(['demo','--language','en','APP_MODE=server']).args, ['--language','en'])
  assert.deepEqual(parseRunArgs(['demo','--language=en']).args, ['--language=en'])
  for (const bad of ['=value','2BAD=value','BAD-KEY=value']) {
    assert.throws(() => parseRunArgs([bad]), /KEY=VALUE/)
  }
})

test('launcher overrides inherited settings before mode validation without leaking values', () => {
  const env = { ...process.env, APP_MODE:'android', ANDROID_BUILD_TYPE:'invalid', AUTO_OPEN_BROWSER:'false' }
  const run = (...args) => spawnSync(process.execPath, [fileURLToPath(new URL('./run.mjs', import.meta.url)), ...args],
    { env, encoding:'utf8' })
  for (const args of [['APP_MODE=standalone','migrate'], ['migrate','APP_MODE=standalone']]) {
    const result = run(...args)
    assert.equal(result.status, 1)
    assert.match(result.stderr, /Database commands require APP_MODE=server/)
  }
  const invalid = run('APP_MODE=invalid-value')
  assert.match(invalid.stderr, /APP_MODE must be/)
  assert.doesNotMatch(invalid.stderr, /invalid-value/)
  assert.match(run('build').stderr, /ANDROID_BUILD_TYPE must be/)
  assert.match(run('help').stdout, /KEY=VALUE/)
})

test('legacy and explicit modes',()=>{
  assert.ok(runtime({APP_MODE:undefined,VITE_EXCEL_MODE:'true'}).local)
  assert.equal(runtime({APP_MODE:'server',VITE_EXCEL_MODE:'true',BACKEND_TYPE:'node'}).backend,'node')
})
test('no server validation for standalone',()=>{
  assert.equal(runtime({APP_MODE:'standalone',BACKEND_TYPE:'bad',BACKEND_PORT:'bad',
    SQLITE_ENCRYPTION:'bad',DATABASE_URL:'bad',STANDALONE_STORAGE:'indexeddb'}).storage,'indexeddb')
})
test('standalone dev uses the frontend address and ignores backend settings',()=>{
  const env = { APP_MODE:'standalone', FRONTEND_HOST:'127.0.0.1', FRONTEND_PORT:'9108',
    BACKEND_PORT:'9108', DATABASE_URL:'bad', BACKEND_TYPE:'bad', AUTO_OPEN_BROWSER:'false' }
  const cfg = runtime(env, { dev:true })
  assert.equal(cfg.web,'http://127.0.0.1:9108')
  assert.equal(cfg.api,undefined)
  assert.equal(cfg.open,false)
  assert.throws(()=>runtime({...env, FRONTEND_PORT:'0'}, { dev:true }), /FRONTEND_PORT/)
  assert.equal(runtime({...env, FRONTEND_PORT:'0'}).web,undefined)
})
test('server shares the public address except in dev', () => {
  const env = { APP_MODE:'server', FRONTEND_HOST:'0.0.0.0', FRONTEND_PORT:'9108',
    BACKEND_HOST:'127.0.0.1', BACKEND_PORT:'9108', API_BASE_URL:'invalid' }
  const cfg = runtime(env)
  assert.equal(cfg.backHost, cfg.frontHost)
  assert.equal(cfg.backPort, 9108)
  assert.equal(cfg.api, 'http://127.0.0.1:9108/api')
  assert.throws(() => runtime(env, {dev:true}), /must differ/)
  const dev = runtime({...env, BACKEND_PORT:'9109', API_BASE_URL:undefined}, {dev:true})
  assert.equal(dev.api, 'http://127.0.0.1:9109/api')
})
test('fail closed on invalid settings',()=>{
  for(const [name,value] of Object.entries({APP_MODE:'auto',BACKEND_TYPE:'java',APP_ENV:'staging',
    FRONTEND_PORT:'0',BACKEND_PORT:'12.3',API_BASE_URL:'ftp://example.com/api',DATABASE_URL:'foo',
    SQLITE_ENCRYPTION:'yes',AUTO_OPEN_BROWSER:'1'}))
    assert.throws(()=>runtime({APP_MODE:'server',[name]:value}, {dev:true}))
  assert.throws(()=>runtime({APP_MODE:'standalone',STANDALONE_STORAGE:'localstorage'}))
  assert.throws(()=>runtime({APP_MODE:'standalone',STANDALONE_OUTPUT_DIR:'frontend'}))
  for (const folder of ['dist/runtime-node/app','dist/runtime-python/config','release','dist/android'])
    assert.throws(()=>runtime({APP_MODE:'standalone',STANDALONE_OUTPUT_DIR:folder}))
})

test('android uses explicit combinations and HTTPS origins only',async()=>{
  const {tasks}=await import('./android.mjs')
  const cfg={APP_MODE:'android',ANDROID_BUILD_TYPE:'debug',ANDROID_OUTPUT:'apk'}
  assert.equal(tasks(runtime(cfg))[0].task,'assembleDebug')
  assert.throws(()=>runtime({...cfg,ANDROID_OUTPUT:'both'}))
  assert.throws(()=>runtime({...cfg,ANDROID_DEFAULT_SERVER_URL:'https://user:pw@example.org'}))
  assert.deepEqual(tasks(runtime({...cfg,ANDROID_BUILD_TYPE:'release',ANDROID_OUTPUT:'both'})).map(x=>x.task),
    ['assembleRelease','bundleRelease'])
})
