import { fork } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { tmpdir } from 'node:os'
import { randomBytes } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import assert from 'node:assert/strict'
import contract from '../shared/contracts/openapi.json' with {type:'json'}

const dir = mkdtempSync(join(tmpdir(),'wallet-test-'))
const exchange = process.argv[2]
const secret = () => randomBytes(20).toString('hex')
const admin = secret(), key = secret()
const front = 'http://127.0.0.1:18887'
const back = 'http://127.0.0.1:18886'
const routes = spec => Object.entries(spec.paths).flatMap(([p, ops]) =>
  Object.keys(ops).map(method => method + ' ' + p.replace(/\{[^}]+\}/g,'{}'))).sort()
const snapshot = { account_id:1, snapshot_date:'2025-04-05', currency:'CNY', balance:'321.09' }

async function check(backend, encrypted, phase) {
  const env = {...process.env, APP_MODE:'server', BACKEND_TYPE:backend, APP_ENV:'production',DEFAULT_CURRENCY:'CNY',DEFAULT_LANGUAGE:'zh-CN',
    FRONTEND_HOST:'127.0.0.1', BACKEND_HOST:'127.0.0.1', FRONTEND_PORT:'18887', BACKEND_PORT:'18886',
    API_BASE_URL:back+'/api', ADMIN_PASSWORD:admin, SQLITE_PASSWORD:key, SQLITE_ENCRYPTION:String(encrypted),
    AUTO_OPEN_BROWSER:'false', BACKUP_DIR:dir, WEALTH_WALLET_ENV_FILE:join(dir,'.env'),
    DATABASE_URL:'sqlite:///'+join(dir,String(encrypted)+'.db').replaceAll('\\','/'), MIGRATION_DATABASE_URL:'' }
  const proc = fork(resolve('scripts/run.mjs'), ['start'], {env})
  const finished = once(proc,'exit')
  let cookie = ''
  async function call(method, path, body, status=200) {
    const form = body instanceof FormData
    const headers = {cookie, 'X-Wealth-Request':'1'}
    if (body && !form) headers['Content-Type']='application/json'
    const result = await fetch(front+'/api'+path, {method,headers,body:form ? body : JSON.stringify(body)})
    assert.equal(result.status,status,method+' '+path+' returned '+result.status)
    if (result.headers.has('set-cookie')) cookie=result.headers.get('set-cookie').split(';')[0]
    if (path.endsWith('xlsx')) return new Uint8Array(await result.arrayBuffer())
    if (status===204) return
    const data = await result.json()
    const endpoint = Object.keys(contract.paths).find(pattern =>
      new RegExp('^' + pattern.replace(/\{[^}]+\}/g, '[^/]+') + '$').test('/api' + path.split('?')[0]))
    const responses = contract.paths[endpoint][method.toLowerCase()].responses
    if (status>=400) assert.ok(data.detail)
    else {
      const schema = responses[status]?.content?.['application/json']?.schema
      assert.ok(schema, method + ' ' + path + ' is missing from OpenAPI')
      const ref = schema.items?.$ref ?? schema.$ref
      if (ref) {
        const required = contract.components.schemas[ref.split('/').at(-1)].required
        for (const item of schema.items ? data : [data])
          for (const field of required) assert.ok(field in item, endpoint + ' missing ' + field)
      }
    }
    return data
  }
  try {
    for(let i=0;i<180;i++) {
      assert.equal(proc.exitCode,null,'Launcher failed')
      if ((await fetch(front+'/api/health').catch(()=>null))?.ok) break
      await delay(300)
    }
    assert.match(await (await fetch(front+'/accounts')).text(), /id="app"/)
    assert.deepEqual(routes(await (await fetch(back+'/openapi.json')).json()),routes(contract))
    await call('GET','/ledgers',undefined,401)
    await call('POST','/auth/login',{username:'admin',password:admin})
    await call('POST','/ledgers',{name:''},422)
    if (phase===0) {
      await call('POST','/ledgers',{name:'Ledger'},201)
      await call('POST','/accounts',{ledger_id:1,name:'Cash'},201)
      await call('POST','/snapshots',snapshot,201)
    }
    assert.equal((await call('GET','/accounts'))[0].name, phase===2?'Updated':'Cash')
    assert.equal((await call('GET','/snapshots?paginate_by_date=true&limit=1&account_id=1'))[0].balance,'321.09')
    if(phase===1) await call('PUT','/accounts/1',{name:'Updated'})
    const report = await call('GET','/dashboard?day=2025-04-05&currency=CNY')
    assert.equal(report.net_worth,'321.09')
    const extra=await call('POST','/ledgers',{name:'Temporary'},201)
    assert.equal((await call('PUT','/ledgers/'+extra.id,{name:'Edited'})).name,'Edited')
    await call('DELETE','/ledgers/'+extra.id,undefined,204)
    await call('GET','/ledgers/'+extra.id,undefined,404)
    if (exchange && phase===0) {
      writeFileSync(join(exchange,backend+'.xlsx'),await call('GET','/exports/xlsx'))
      const source=join(exchange,'standalone.xlsx')
      if(existsSync(source)) {
        const form = new FormData()
        form.set('file',new Blob([readFileSync(source)]),'wallet.xlsx')
        form.set('preview','false')
        const imported=await call('POST','/imports',form)
        assert.equal(imported.saved,true,JSON.stringify(imported.errors))
        assert.ok((await call('GET','/snapshots')).some(r=>r.balance==='-123.45'))
      }
    }
    console.log('PASS',backend,'encrypted',encrypted,'phase',phase,routes(contract).length,'operations')
  } finally {
    if(proc.connected)proc.disconnect()
    await finished
    for (const url of [front,back]) assert.equal(await fetch(url+'/api/health').catch(()=>null),null)
  }
}
for (const encrypted of [true,false]) {
  const order = encrypted ? ['python','node','python'] : ['node','python','node']
  for(const [phase,backend] of order.entries())await check(backend,encrypted,phase)
}
