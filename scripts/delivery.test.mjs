import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'

function fixture(t) {
  const repo = mkdtempSync(join(tmpdir(),'wallet-delivery-'))
  t.after(()=>rmSync(repo,{recursive:true,force:true}))
  for (const dir of ['frontend','scripts','shared/domain']) mkdirSync(join(repo,dir),{recursive:true})
  for (const file of ['frontend/mode.mjs','frontend/package.json','scripts/delivery.mjs','scripts/run.mjs',
    'scripts/run-args.mjs','shared/domain/currencies.json']) copyFileSync(resolve(file),join(repo,file))
  function run(...args) {
    return spawnSync(process.execPath,[join(repo,'scripts/run.mjs'),...args],{
      cwd:tmpdir(), encoding:'utf8', env:{PATH:'',SystemRoot:process.env.SystemRoot, AUTO_OPEN_BROWSER:'false'}
    })
  }
  return {repo,run}
}

test('start without build fails before dependency preparation for each target', t=>{
  const {repo,run}=fixture(t)
  for (const mode of ['APP_MODE=standalone','BACKEND_TYPE=node','BACKEND_TYPE=python']) {
    const result=run('start',mode)
    assert.equal(result.status,1)
    assert.match(result.stderr,/Run build first/)
  }
  for (const file of ['dist','.venv','.env','frontend/node_modules']) assert.ok(!existsSync(join(repo,file)))
})

test('clean retains persistent state and refuses database files inside app', t=>{
  const {repo,run}=fixture(t)
  const dir=join(repo,'dist/runtime-node')
  for (const sub of ['app','data','config','logs','backups']) mkdirSync(join(dir,sub),{recursive:true})
  const files=['config/wallet.env','data/wallet.db','backups/old.db','logs/service.log']
  for (const name of files) writeFileSync(join(dir,name),'keep')
  writeFileSync(join(dir,'app/build.json'),JSON.stringify({backend:'node'}))
  writeFileSync(join(dir,'app/user.db'),'keep')
  assert.match(run('clean','BACKEND_TYPE=node').stderr,/Preserve user data/)
  assert.equal(readFileSync(join(dir,'app/user.db'),'utf8'),'keep')
  renameSync(join(dir,'app/user.db'),join(dir,'data/user.db'))
  const result = run('clean','BACKEND_TYPE=node')
  assert.equal(result.status,0,result.stderr)
  assert.ok(!existsSync(join(dir,'app')))
  for (const name of files) assert.equal(readFileSync(join(dir,name),'utf8'),'keep')
})
