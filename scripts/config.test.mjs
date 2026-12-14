import test from 'node:test'
import assert from 'node:assert/strict'
import { runtime } from '../frontend/mode.mjs'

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
test('fail closed on invalid settings',()=>{
  for(const [name,value] of Object.entries({APP_MODE:'auto',BACKEND_TYPE:'java',APP_ENV:'staging',
    FRONTEND_PORT:'0',BACKEND_PORT:'12.3',API_BASE_URL:'ftp://example.com/api',DATABASE_URL:'foo',
    SQLITE_ENCRYPTION:'yes',AUTO_OPEN_BROWSER:'1'}))
    assert.throws(()=>runtime({APP_MODE:'server',[name]:value}))
  assert.throws(()=>runtime({APP_MODE:'standalone',STANDALONE_STORAGE:'localstorage'}))
  assert.throws(()=>runtime({APP_MODE:'standalone',STANDALONE_OUTPUT_DIR:'frontend'}))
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
