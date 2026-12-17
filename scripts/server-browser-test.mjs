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
  await checkTransferSettings(page)
  await page.click('a.nav-item[href="/"]')
  await page.waitForSelector('.chart-grid canvas')
  await page.click('.query-toggle')
  await page.locator('.query-time-fields .el-select').last().click()
  await page.locator('.el-select-dropdown__item:visible').getByText('按日',{exact:true}).click()
  await page.click('.analytics-query-form .primary')
  await page.locator('.chart-grid .panel-heading').first().getByText(/按日/).waitFor()
  await page.locator('.chart-previous-frame').waitFor({state:'detached'})
  await page.waitForSelector('.chart-grid canvas')
  await page.click('a.nav-item[href="/ledgers"]')
  await page.reload()
  await page.click('.ledger-card button.danger')
  await page.click('.el-message-box__btns .el-button--primary')
  await page.waitForSelector('.ledger-card',{state:'hidden'})
  if (backend === 'node') await checkCharts(page)
  assert.deepEqual(errors,[])
  console.log('UI PASS',backend)
 }catch(e){console.error(backend,e.message,errors);process.exitCode=1}
 finally {await page.close(); if(proc.connected)proc.disconnect();await done}
}
}finally{await browser.close()}

async function checkTransferSettings(page) {
  await page.click('a.nav-item[href="/settings"]')
  await page.getByRole('button', { name: '导入导出', exact: true }).click()
  const grid = page.locator('.server-transfer')
  await grid.waitFor()
  const controls = grid.locator('.el-select__wrapper')
  const boxes = await controls.evaluateAll(nodes => nodes.map(node => {
    const { y, height, width } = node.getBoundingClientRect()
    return { y, height, width }
  }))
  assert.equal(boxes.length, 4)
  assert.deepEqual(boxes.slice(0, 2), boxes.slice(2))
  await controls.nth(2).click()
  await page.locator('.el-select-dropdown__item:visible').getByText('分析模板', { exact: true }).click()
  assert.equal(await grid.getByText('JSON', { exact: true }).count(), 0)
  assert.equal(await controls.count(), 3)
  const viewport = page.viewportSize()
  await page.setViewportSize({ width: 360, height: 640 })
  assert.ok(await grid.evaluate(el => el.scrollWidth <= el.clientWidth))
  await page.setViewportSize(viewport)
}

async function checkCharts(page) {
  const click = selector => page.locator(selector).first().click()
  const choose = async (selector, text) => {
    await click(selector)
    await page.locator('.el-select-dropdown__item:visible').getByText(text, {exact:true}).first().click()
  }
  let mode = 'normal'
  let requests = 0
  let release
  await page.route('**/api/analytics?*', async route => {
    requests++
    const current = mode
    const q = new URL(route.request().url()).searchParams
    if (current === 'delay') await new Promise(resolve => { release = resolve })
    if (current === 'error') return route.abort()
    const history = []
    for (let date = Date.parse(q.get('start')); date <= Date.parse(q.get('day')) && current !== 'empty';
      date += (q.get('granularity') === 'day' ? 1 : 30) * 86400000) {
      history.push({ date:new Date(date).toISOString().slice(0,10), account_count:1, complete:true,
        assets:String(history.length), liabilities:'0', net_worth:String(history.length), ledgers:[] })
    }
    await route.fulfill({json:{history, date:q.get('day'), currency:current === 'delay'?'USD':'CNY',
      history_granularity:q.get('granularity'), allocations:{}, accounts:[], ledgers:[]}})
  })
  await click('a.nav-item[href="/analytics"]')
  await click('.workspace-actions .primary')
  const save = '.analytics-editor .primary'
  await click('.styles summary')
  await click('.styles .el-collapse-item__header')
  await choose('.fields .el-select','不显示')
  assert.equal(await page.locator('.fields .el-input-number input').first().isDisabled(),true)
  await click('.fields label:has-text("数值标签") input')
  await click(save)
  const canvas = await page.waitForSelector('.analytics-chart canvas')
  await click('.analytics-chart [title="编辑图表"]')
  await page.setViewportSize({width:360,height:580})
  await page.evaluate(()=>document.documentElement.classList.add('dark'))
  await click('.styles summary')
  await click('.styles .el-collapse-item__header')
  await page.locator('.fields').first().waitFor()
  assert.match(await page.locator('.fields').first().innerText(),/不显示/)
  await click('.styles > .button')
  const bounds = await page.locator(save).boundingBox()
  assert.ok(bounds.y >= 0 && bounds.y + bounds.height <= 580)
  assert.ok(await page.locator('.analytics-editor').evaluate(el=>el.scrollWidth<=el.clientWidth))
  await click('.chart-dialog-actions .secondary')
  await page.setViewportSize({width:1280,height:800})
  await click('.analytics-chart [title="编辑图表"]')
  await click('.styles summary')
  await click('.styles .el-collapse-item__header')
  await page.locator('.fields').first().waitFor()
  assert.match(await page.locator('.fields').first().innerText(),/不显示/)
  await click('.styles > .button')
  await click(save)
  await click('.analytics-charts .layout-control button')
  for (const type of ['柱状图','面积图','折线图']) {
    await click('.analytics-chart [title="编辑图表"]')
    await choose('.analytics-editor .el-select', type)
    assert.equal(await page.locator('.styles').count(), type === '柱状图' ? 0 : 1)
    await click(save)
    await page.locator('.analytics-editor').waitFor({state:'hidden'})
    assert.ok(await canvas.evaluate(el=>el.isConnected))
  }
  assert.equal(requests,1)
  const query = async (count, unit) => {
    await click('.query-toggle')
    if (!await page.locator('.query-duration').count()) {
      await choose('.query-time-fields .el-select','相对时间 · 最近')
    }
    if (unit) await choose('.query-time-fields > label:last-child .el-select',unit)
    await page.fill('.query-duration input[type=number]',String(count))
    const pending = page.waitForRequest(r=>r.url().includes('/api/analytics?'))
    await click('.analytics-query-form .primary')
    await pending
    if (mode !== 'delay') await page.locator('.query-loading').waitFor({state:'hidden'})
  }
  for (const [n,unit] of [[7,'按日'],[365],[7],[30],[1826],[30,'按月']]) {
    await query(n,unit)
    assert.equal(await canvas.evaluate(el=>el.isConnected),true)
    assert.equal(await page.locator('.chart-previous-frame').count(),0)
  }
  mode = 'delay'
  await query(8,'按日')
  await page.locator('.query-loading').waitFor()
  assert.ok(await canvas.evaluate(el=>el.isConnected))
  mode = 'normal'
  await query(9)
  release()
  await delay(200)
  assert.match(await page.locator('.analytics-chart .panel-heading').innerText(),/CNY/)
  mode = 'empty'
  await query(10)
  await page.locator('.analytics-chart .chart-empty').waitFor()
  mode = 'normal'
  await query(11)
  await page.waitForSelector('.analytics-chart canvas')
  mode = 'error'
  await query(12)
  await page.waitForSelector('.notice.error[role=alert]')
  assert.equal(await page.locator('.analytics-chart canvas').count(),0)
}
