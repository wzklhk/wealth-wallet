import { chromium } from 'playwright'
import { fork } from 'node:child_process'
import { once } from 'node:events'
import { join } from 'node:path'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import assert from 'node:assert/strict'
const dir=mkdtempSync(join(tmpdir(),'wallet-ui-'))
const password=randomUUID()
const browser=await chromium.launch({channel:'chrome'})
try {
for (const backend of ['python','node']) {
 const port=backend==='python'? 19882 : 19884
 const uri='http://127.0.0.1:'+port
 const env={...process.env,WEALTH_WALLET_ENV_FILE:join(dir,'.env'),AUTO_OPEN_BROWSER:'false',
   APP_ENV:'production',DEFAULT_LANGUAGE:'zh-CN',APP_MODE:'server',BACKEND_TYPE:backend,FRONTEND_PORT:String(port),BACKEND_PORT:String(port+1),
   FRONTEND_HOST:'127.0.0.1',BACKEND_HOST:'127.0.0.1',API_BASE_URL:'http://127.0.0.1:'+(port+1)+'/api',
   DATABASE_URL:'sqlite:///'+join(dir,backend+'.db').replaceAll('\\','/'),MIGRATION_DATABASE_URL:'',
   ADMIN_PASSWORD:password,SQLITE_ENCRYPTION:'false'}
 const proc=fork('scripts/run.mjs',['start'],{env})
 const done=once(proc,'exit')
 const page=await browser.newPage()
 page.setDefaultTimeout(12000)
 const errors=[]
 page.on('pageerror',e=>errors.push(e.message))
 page.on('response',r=>{if(r.status()>=400 && !(r.status()===401 && r.url().endsWith('/users/me')))errors.push([r.status(),r.url()])})
 try {
  for(let i=0;i<220;i++){
   assert.equal(proc.exitCode,null)
   if((await fetch(uri+'/api/health').catch(()=>null))?.ok)break
   await delay(350)
  }
  await page.goto(uri)
  await page.fill('input[autocomplete=username]','admin')
  await page.fill('input[type=password]',password)
  await page.click('.auth-submit')
  await page.click('a.nav-item[href="/ledgers"]')
  await page.click('.page-heading .primary')
  await page.fill('.el-dialog input[required][maxlength]','Created')
  await page.click('.el-dialog .form-submit')
  await page.click('.ledger-card .card-actions button[title="编辑"]')
  await page.fill('.el-dialog input[required][maxlength]','Edited')
  await page.click('.el-dialog .form-submit')
  await page.waitForSelector('.ledger-card:has-text("Edited")')
  await page.reload()
  await page.click('.ledger-card button.danger')
  await page.click('.el-message-box__btns .el-button--primary')
  await page.waitForSelector('.ledger-card',{state:'hidden'})
  assert.deepEqual(errors,[])
  console.log('UI PASS',backend)
 }catch(e){console.error(backend,e.message,errors);process.exitCode=1}
 finally {await page.close(); if(proc.connected)proc.disconnect();await done}
}
}finally{await browser.close()}
