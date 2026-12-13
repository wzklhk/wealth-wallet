import { chromium, firefox } from 'playwright'
import { pathToFileURL } from 'node:url'
import { resolve, join } from 'node:path'
import { mkdtempSync,copyFileSync,existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'

const [file, indexed, exchange] = process.argv.slice(2)
const dir = mkdtempSync(join(tmpdir(), '财务 回归 '))
const moved = join(dir,'钱包 file.html')
copyFileSync(file, moved)
for (const channel of ['chrome','msedge','firefox']) {
  const browser = channel === 'firefox' ? await firefox.launch() : await chromium.launch({channel})
  try {
    for (const mode of ['file','indexed']) {
      const ctx = await browser.newContext({offline:true,acceptDownloads:true,viewport:{width:1550,height:960}})
      const page = await ctx.newPage()
      const errors=[]
      page.setDefaultTimeout(15000)
      page.on('pageerror', e=>errors.push(e.stack))
      page.on('console', m=>{if(m.type()==='error')errors.push(m.text())})
      page.on('request', r=>{if(/^https?:/.test(r.url()))errors.push(r.url())})
      page.on('dialog',d=>d.accept())
      const el = s=>page.locator(s).first()
      const click = s=>el(s).click()
      const route = async path=>{
        await click('a.nav-item[href="#/'+path+'"]')
        await page.waitForURL(url => url.hash === '#/' + path)
        await el('.page-content h1').waitFor()
      }
      const submit = async()=> {
        await click('.el-dialog:visible button.button.primary')
        await el('.el-dialog:visible').waitFor({state:'hidden'})
      }
      const pass = async value=>{
        await el('dialog[open] input').fill(value)
        const confirm=page.locator('dialog[open] input')
        if(await confirm.count()===2)await confirm.last().fill(value)
        await click('dialog[open] button.primary')
      }
      const upload=path=>el('input[type=file]').setInputFiles(path)
      try {
        await page.goto(pathToFileURL(resolve(mode==='file'?moved:indexed)).href)
        await click('.auth-form .auth-submit.secondary')
        await click('.page-heading button.primary')
        await el('.el-dialog input[required][maxlength]').fill('TestLedger')
        await submit()
        await click('.ledger-card .card-actions button:not(.danger)')
        await el('.el-dialog input[required][maxlength]').fill('EditedLedger')
        await submit()
        await page.getByText('EditedLedger',{exact:true}).first().waitFor()
        await route('accounts')
        await click('.page-heading button.primary')
        await el('.el-dialog input[required][maxlength]').fill('TestCash')
        await submit()
        await route('snapshots')
        await click('.page-heading button.primary')
        await click('.el-dialog .el-select')
        await click('.el-select-dropdown__item:visible')
        await el('.el-dialog input[inputmode=decimal]').fill('-123.45')
        await submit()
        await el('.snapshot-card').waitFor()
        for(const path of ['finance','analytics','settings','','ledgers']) await route(path)
        if(mode==='file'){
          const xlsx = page.waitForEvent('download').catch(e => {errors.push(e.message)})
          await click('.file-actions button[aria-label="导出 Excel 副本"]')
          await (await xlsx).saveAs(join(dir,channel+'.xlsx'))
          if(channel==='chrome' && exchange)await (await xlsx).saveAs(join(exchange,'standalone.xlsx'))
          // Exercise fallback independently of native save dialogs.
          await page.evaluate(()=>{ window.showSaveFilePicker=undefined })
          const encrypted = page.waitForEvent('download').catch(e => {errors.push(e.message)})
          await page.getByRole('button',{name:'加密备份'}).click()
          await pass('sample-passphrase')
          const backup = join(dir,channel+'.wwx')
          await (await encrypted).saveAs(backup)
          await click('.download-notice button')
          await page.reload()
          await upload(backup)
          await pass('wrong-password')
          await el('.notice.error').waitFor()
          await upload(backup)
          await pass('sample-passphrase')
          await route('ledgers')
        } else await page.reload()
        await el('.ledger-card').waitFor()
        assert.match(await el('.ledger-card').innerText(),/EditedLedger/)
        await route('snapshots')
        assert.match(await el('.snapshot-card').innerText(),/123.45/)
        await click('.snapshot-card button.danger')
        await click('.el-message-box__btns .el-button--primary')
        await el('.snapshot-card').waitFor({state:'hidden'})
        if(mode==='indexed'){
          await page.reload()
          await el('.panel.empty').waitFor()
          await click('.file-actions button[aria-label="清空数据"]')
          await click('.el-message-box__btns .el-button--primary')
          await el('.auth-submit').waitFor()
        } else if (exchange) for (const name of ['python.xlsx','node.xlsx']) {
          if (!existsSync(join(exchange,name))) continue
          await page.reload()
          await upload(join(exchange,name))
          await route('snapshots')
          assert.match(await el('.snapshot-card').innerText(),/321.09/)
          console.log(channel, name, 'import PASS')
        }
        assert.deepEqual(errors,[])
        console.log(channel,browser.version(),mode,'PASS')
      } catch(e) {
        console.error(channel,mode,e.message,errors,(await el('body').innerText()).slice(0,650))
        process.exitCode=1
      } finally {await ctx.close()}
    }
  } finally { await browser.close() }
}