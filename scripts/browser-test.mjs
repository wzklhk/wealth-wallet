import { chromium, firefox } from 'playwright'
import { pathToFileURL } from 'node:url'
import { resolve, join } from 'node:path'
import { mkdtempSync,copyFileSync,existsSync,statSync,readFileSync } from 'node:fs'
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
        if (mode === 'file') await page.addInitScript(() => {
          window.showOpenFilePicker = window.showSaveFilePicker = undefined
          delete Map.groupBy
        })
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
          const downloads = []
          page.on('download', item => downloads.push(item))
          const fileButton = name => page.locator('.file-actions').getByRole('button',{name,exact:true})
          assert.equal(await fileButton('导出 Excel 副本').count(),0)
          assert.equal(await fileButton('保存').count(),1)
          const [saved] = await Promise.all([
            page.waitForEvent('download'), fileButton('保存').click(),
          ])
          const path = join(dir,channel+'-saved.xlsx')
          await saved.saveAs(path)
          assert.ok(statSync(path).size > 0)
          await el('.file-actions [role=status]').waitFor()
          await click('.download-notice button')
          await el('.file-actions [role=status]').waitFor({state:'hidden'})
          assert.equal(downloads.length,1)
          await click('.file-actions button[aria-label="关闭钱包"]')
          const [chooser] = await Promise.all([
            page.waitForEvent('filechooser'), click('.auth-form .auth-submit.primary'),
          ])
          await chooser.setFiles(path)
          await route('snapshots')
          assert.match(await el('.snapshot-card').innerText(),/-[¥￥]?123\.45/)
          if(channel==='chrome' && exchange)await saved.saveAs(join(exchange,'standalone.xlsx'))
          await fileButton('关闭钱包').click()
          // Exercise the native picker contract without touching user files.
          await page.evaluate(bytes => {
            const writes = []
            function handle(name) {
              let file = new File([new Uint8Array(bytes)],name)
              return {
                name, getFile: async () => file,
                requestPermission: async ({mode}) => mode === 'readwrite' ? 'granted' : 'denied',
                createWritable: async () => {
                  let data
                  return {
                    write: async value => { data = value },
                    close: async () => { file = new File([data],name); writes.push(name) },
                  }
                },
              }
            }
            const a = handle('A.xlsx'), b = handle('B.xlsx'), first = handle('First.xlsx')
            window.fileTest = {writes, picks:0}
            window.showOpenFilePicker = async () => [a]
            window.showSaveFilePicker = async () => window.fileTest.picks++ === 0 ? first : b
          }, Array.from(readFileSync(path)))
          const saveFile = async label => {
            await fileButton(label).click()
            await el('.file-actions button.primary:enabled').waitFor()
          }
          await click('.auth-form .auth-submit.secondary')
          await saveFile('保存')
          assert.equal(await el('.filename').innerText(),'First.xlsx')
          await saveFile('保存')
          assert.deepEqual(await page.evaluate(()=>window.fileTest),{writes:['First.xlsx','First.xlsx'],picks:1})
          await fileButton('关闭钱包').click()
          await page.evaluate(()=>{ window.fileTest.writes.length = 0 })
          await click('.auth-form .auth-submit.primary')
          await saveFile('保存')
          assert.deepEqual(await page.evaluate(()=>window.fileTest),{writes:['A.xlsx'],picks:1})
          await saveFile('另存为')
          assert.equal(await el('.filename').innerText(),'B.xlsx')
          await saveFile('保存')
          assert.deepEqual(await page.evaluate(()=>window.fileTest),{writes:['A.xlsx','B.xlsx','B.xlsx'],picks:2})
          await page.evaluate(()=>{
            window.showSaveFilePicker = async () => ({
              name:'blocked.xlsx',
              createWritable: async () => { throw new DOMException('Denied','NotAllowedError') },
            })
          })
          await saveFile('另存为')
          await page.getByRole('button',{name:'改用下载'}).waitFor()
          assert.equal(await el('.filename').innerText(),'B.xlsx')
          assert.equal(downloads.length,1)
          await saveFile('保存')
          assert.deepEqual(await page.evaluate(()=>window.fileTest.writes),['A.xlsx','B.xlsx','B.xlsx','B.xlsx'])
          await page.getByRole('button',{name:'改用下载'}).waitFor({state:'hidden'})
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
