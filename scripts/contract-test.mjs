import { workspaces } from './workspaces.mjs'
import { fork, spawn, execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { tmpdir } from 'node:os'
import { randomBytes } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import assert from 'node:assert/strict'
import contract from '../shared/contracts/openapi.json' with {type:'json'}

const dir = mkdtempSync(join(tmpdir(),'wallet-test-'))
const exchange = process.argv[1] === import.meta.filename && process.argv[2]
const secret = () => randomBytes(20).toString('hex')
const admin = secret(), key = secret()
export const testPort = process.argv[1] !== import.meta.filename && process.argv[2] === 'python' ? 18889 : 18887
const front = 'http://127.0.0.1:' + testPort
const back = 'http://127.0.0.1:18886'
const routes = spec => Object.entries(spec.paths).flatMap(([p, ops]) =>
  Object.keys(ops).map(method => method + ' ' + p.replace(/\{[^}]+\}/g,'{}'))).sort()
const snapshot = { account_id:1, snapshot_date:'2025-04-05', currency:'CNY', balance:'321.09' }

// Compare long Unicode descriptions separately so CI failures identify the affected field.
function assertTemplates(actual, expected) {
  const short = items => items.map(({description,...rest})=>rest)
  assert.deepEqual(short(actual),short(expected))
  for (const [i,item] of expected.entries())
    assert.ok(actual[i].description === item.description, 'Template description changed at index ' + i)
}

export async function check(backend, encrypted, phase, launch) {
  const env = {...process.env, APP_MODE:'server', BACKEND_TYPE:backend, APP_ENV:'production',DEFAULT_CURRENCY:'CNY',DEFAULT_LANGUAGE:'zh-CN',
    FRONTEND_HOST:'127.0.0.1', BACKEND_HOST:'127.0.0.1', FRONTEND_PORT:'18887', BACKEND_PORT:'18886',
    API_BASE_URL:back+'/api', ADMIN_PASSWORD:admin, SQLITE_PASSWORD:key, SQLITE_ENCRYPTION:String(encrypted),
    AUTO_OPEN_BROWSER:'false', BACKUP_DIR:dir, WEALTH_WALLET_ENV_FILE:join(dir,'.env'),
    DATABASE_URL:'sqlite:///'+join(dir,String(encrypted)+'.db').replaceAll('\\','/'), MIGRATION_DATABASE_URL:'' }
  const proc = launch ? launch(admin, key) : fork(resolve('scripts/run.mjs'), ['start'], {env})
  const finished = once(proc,'exit')
  let cookie = ''
  async function call(method, path, body, status=200) {
    const form = body instanceof FormData
    const headers = {connection:'close',cookie, 'X-Wealth-Request':'1'}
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
    assert.equal(await fetch(back+'/api/health').catch(()=>null),null)
    const page = await fetch(front+'/accounts')
    assert.equal(page.headers.get('cache-control'), 'no-cache')
    assert.ok(page.headers.has('content-security-policy'))
    const html = await page.text()
    assert.match(html, /id="app"/)
    assert.equal(await (await fetch(front)).text(), html)
    const js = html.match(/src="(\/assets\/[^"]+\.js)"/)[1]
    const asset = await fetch(front+js)
    assert.equal(asset.status, 200)
    assert.match(asset.headers.get('content-type'), /javascript/)
    assert.match(asset.headers.get('cache-control'), /immutable/)
    await asset.body.cancel()
    for (const path of ['/api/missing','/assets/missing.js'])
      assert.equal((await fetch(front+path)).status,404)
    assert.deepEqual(routes(await (await fetch(front+'/openapi.json')).json()),routes(contract))
    const docsRes = await fetch(front + '/docs')
    assert.equal(docsRes.status, 200, 'GET /docs failed')
    const docsHtml = await docsRes.text()
    assert.doesNotMatch(docsHtml, /https?:\/\/cdn\./i, 'Swagger UI must not depend on external CDN')
    assert.doesNotMatch(docsHtml, /<(?:script|link)\b[^>]*(?:src|href)=["']https?:\/\//i, 'Swagger UI must not load external scripts/styles')
    const swaggerAssets = [...docsHtml.matchAll(/(?:src|href)=["'](\.?\/?(?:swagger|docs)\/[^"']+\.(?:js|css))["']/g)]
      .map(m => m[1].startsWith('/') ? m[1] : '/docs/' + m[1].replace(/^\.\//, ''))
    assert.ok(swaggerAssets.length >= 2, 'Expected local Swagger JS and CSS assets in /docs')
    for (const assetPath of swaggerAssets) {
      const swRes = await fetch(front + assetPath)
      assert.equal(swRes.status, 200, 'Missing local Swagger asset: ' + assetPath)
      await swRes.body.cancel()
    }
    await call('GET','/ledgers',undefined,401)
    await call('POST','/auth/login',{username:'admin',password:admin})
    await call('POST','/ledgers',{name:''},422)
    if (phase===0) {
      await call('POST','/ledgers',{name:'Ledger'},201)
      await call('POST','/accounts',{ledger_id:1,name:'Cash'},201)
      await call('POST','/snapshots',snapshot,201)
      await call('POST','/exchange-rates',{base_currency:'KWD',quote_currency:'CNY',
        rate:'7.1234567890123456',rate_date:snapshot.snapshot_date,source:'Precision'},201)
      await call('POST','/financial-records',{ledger_id:1,record_date:snapshot.snapshot_date,
        record_type:'INVESTMENT_GAIN',granularity:'TRANSACTION',currency:'KWD',amount:'9007199254740.993'},201)
    }
    assert.equal((await call('GET','/accounts'))[0].name, phase===2?'Updated':'Cash')
    assert.equal((await call('GET','/snapshots?paginate_by_date=true&limit=1&account_id=1'))[0].balance,'321.09')
    const path='/analysis-templates'
    const items=workspaces()
    if (phase===0) {
      await call('PUT',path,{revision:0,items})
      await call('PUT',path,{revision:0,items:[]},409)
      await call('POST','/auth/logout',undefined,204)
      await call('GET',path,undefined,401)
      await call('POST','/auth/login',{username:'admin',password:admin})
      const workbook = await call('GET','/exports/xlsx')
      writeFileSync(join(dir,encrypted+'.xlsx'),workbook)
      if (launch) {
        const form = new FormData()
        form.set('file',new Blob([workbook]),'backup.xlsx')
        form.set('preview','false')
        const result = await call('POST','/imports',form)
        assert.equal(result.saved,true,JSON.stringify(result.errors))
      }
    }
    const saved=await call('GET',path)
    assertTemplates(saved.items,items)
    if (phase===1) {
      await call('PUT',path,{revision:saved.revision,items:[]})
      const input=join(dir,encrypted+'.xlsx')
      const output=join(dir,encrypted+'-local.xlsx')
      const codec=spawn(process.execPath,['node_modules/vitest/vitest.mjs','run','src/excel/templates.test.ts'],{
        cwd:resolve('frontend'),stdio:'inherit',
        env:{...process.env,APP_MODE:'standalone',WALLET_CONTRACT_INPUT:input,WALLET_CONTRACT_OUTPUT:output},
      })
      assert.equal((await once(codec,'exit'))[0],0)
      const form=new FormData()
      form.set('file',new Blob([readFileSync(input)]),'backup.xlsx')
      form.set('preview','true')
      const preview=await call('POST','/imports',form)
      assert.deepEqual(preview.errors,[])
      assert.deepEqual((await call('GET',path)).items,[])
      form.set('preview','false')
      assert.equal((await call('POST','/imports',form)).saved,true)
      const restored=await call('GET',path)
      assertTemplates(restored.items,items)
      await call('PUT',path,{revision:restored.revision,items:[]})
      form.set('file',new Blob([readFileSync(output)]),'local.xlsx')
      const local=await call('POST','/imports',form)
      assert.equal(local.saved,true,JSON.stringify(local.errors))
      assertTemplates((await call('GET',path)).items,items)
    }
    if(phase===1) await call('PUT','/accounts/1',{name:'Updated'})
    const report = await call('GET','/dashboard?day=2025-04-05&currency=CNY')
    assert.equal(report.net_worth,'321.09')
    assert.equal((await call('GET','/exchange-rates'))[0].rate,'7.1234567890123456')
    assert.equal((await call('GET','/financial-records'))[0].amount,'9007199254740.993')
    assert.equal(report.recorded_investment_pl,'64162394681171.67')
    const daily = await call('GET','/analytics?start=2025-04-05&day=2025-05-04&granularity=day&include_allocation_history=true')
    assert.deepEqual(daily.allocation_accounts, [{ id: 1, name: phase === 1 || phase === 2 ? 'Updated' : 'Cash' }])
    assert.equal(daily.history.length, 30)
    assert.ok(daily.history.every(point => point.net_worth !== null))
    const quarters=await call('GET','/analytics?start=2024-12-29&day=2025-04-05&granularity=quarter')
    assert.equal(quarters.history_granularity,'quarter')
    assert.deepEqual(quarters.history.map(h=>h.date),['2024-12-31','2025-03-31','2025-04-05'])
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
    else if (launch && proc.exitCode === null) {
      if (proc.stdin && !proc.stdin.destroyed) proc.stdin.end()
      await Promise.race([finished, delay(5000)])
      if (proc.exitCode === null) {
        if (process.platform === 'win32') {
          try { execFileSync('taskkill',['/PID',String(proc.pid),'/T','/F']) }
          catch { proc.kill() }
        } else proc.kill()
      }
    }
    await finished
    for (const url of [front,back]) assert.equal(await fetch(url+'/api/health').catch(()=>null),null)
  }
}
if (process.argv[1] === import.meta.filename) for (const encrypted of [true,false]) {
  const order = encrypted ? ['python','node','python'] : ['node','python','node']
  for(const [phase,backend] of order.entries())await check(backend,encrypted,phase)
}
