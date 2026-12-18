// Run in an offline VM or a loopback-only Linux network namespace.
// Only the test controller sees the checkout. Start the actual archive launchers.
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync,
  renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createServer } from 'node:net'
import { DatabaseSync } from 'node:sqlite'
import { check, testPort as port } from './contract-test.mjs'

const backend = process.argv[2]
assert.ok(['node','python'].includes(backend))
const win = process.platform === 'win32'
const temp = mkdtempSync(join(tmpdir(),'wallet-offline-'))
const version = JSON.parse(readFileSync('frontend/package.json')).version
const name = ['wealth-wallet',version,'server',backend,win?'windows':process.platform,process.arch].join('-')
const sums = readFileSync('release/SHA256SUMS','utf8').split('\n')
const system = win ? join(process.env.SystemRoot,'System32') : join(temp,'tools')
if (!win) {
  mkdirSync(system)
  symlinkSync('/usr/bin/dirname',join(system,'dirname'))
}

function extract(type) {
  const file = name+'-'+type+(win?'.zip':'.tar.gz')
  const path = resolve('release',file)
  assert.ok(sums.includes(createHash('sha256').update(readFileSync(path)).digest('hex')+'  '+file))
  const dir = join(temp,'财富 钱包 '+type)
  mkdirSync(dir)
  execFileSync('tar',[...win ? [] : ['--no-same-owner'],'-xf',path,'-C',dir])
  assert.equal(existsSync(join(dir,'runtime')),type==='self-contained')
  for (const file of ['data','backups','.env','config/wallet.env']) assert.ok(!existsSync(join(dir,file)))
  return dir
}

function launch(dir, bin, expectedFailure=false) {
  const env = {PATH:bin, TEMP:temp,TMP:temp,HOME:temp,LANG:'C.UTF-8',
    ...(win && {SystemRoot:process.env.SystemRoot,ComSpec:process.env.ComSpec, PATHEXT:process.env.PATHEXT})}
  const proc = spawn(win ? process.env.ComSpec : join(dir,'start.sh'),
    win ? ['/d','/c','"'+join(dir,'start.bat')+'"'] : [],
    {env,cwd:temp,windowsVerbatimArguments:win,stdio:expectedFailure?'pipe':'inherit',timeout:expectedFailure?18000:120000})
  return proc
}

async function rejectStart(dir, bin, pattern) {
  const proc = launch(dir,bin,true)
  let output = ''
  for (const stream of [proc.stdout,proc.stderr]) stream.on('data',b=>output+=b)
  const [code] = await once(proc,'close')
  assert.ok(code && !proc.killed,'Expected startup failure: '+pattern)
  assert.match(output,pattern)
  console.log('PASS rejected',pattern)
}

async function scenarios() {
  const self = extract('self-contained')
  const runtime = extract('runtime')
  const tools = join(temp,'external')
  // Temporarily move the matching bare runtime outside BOTH application directories.
  renameSync(join(self,'runtime'),tools)
  const external = (win ? tools : join(tools,'bin')) + (win?';':':') + system
  const config = join(runtime,'config/wallet.env')
  const template = readFileSync(config+'.example','utf8').replace('8888',String(port))
    .replace('data/wealth_wallet.db','用户 数据/wallet.db')
  await rejectStart(runtime,external,/wallet.env.example/)
  writeFileSync(config,'Invalid config line!')
  await rejectStart(runtime,external,/Invalid config/)
  writeFileSync(config,template+'\nBACKEND_PORT=99999\n')
  await rejectStart(runtime,external,/BACKEND_PORT/)
  const info = join(runtime,'app/build.json')
  const original = readFileSync(info)
  writeFileSync(info, JSON.stringify({...JSON.parse(original),runtime:'0.0.0'}))
  await rejectStart(runtime,external,/Incompatible runtime/)
  writeFileSync(info,original)
  const page = join(runtime,'app/dist/server/index.html')
  renameSync(page,page+'.hidden')
  await rejectStart(runtime,external,/Missing web build/)
  renameSync(page+'.hidden',page)
  if (!win) {
    writeFileSync(config,template.replace('用户 数据/wallet.db','/sys/wealth-wallet-test.db')+
      '\nSQLITE_PASSWORD=test-only-credential\n')
    await rejectStart(runtime,external,/readonly|read-only|unable to open|permission denied|CANTOPEN/i)
  }
  const data = join(runtime,'用户 数据')
  writeFileSync(data,'not a directory')
  writeFileSync(config,template+'\nSQLITE_PASSWORD=test-only-credential\n')
  await rejectStart(runtime,external,/EEXIST|ENOTDIR|FileExists|NotADirectory|directory|Error/)
  renameSync(data,data+'.file')
  mkdirSync(data)
  writeFileSync(join(data,'wallet.db'),'corrupt')
  await rejectStart(runtime,external,/database|SQLITE|Error/i)
  renameSync(data,data+'.broken')
  const server = createServer()
  server.listen(port,'127.0.0.1')
  await once(server,'listening')
  try {
    // A refused bind lets us inspect startup migration results without leaving a listener running.
    const conflict = /EADDRINUSE|10048|address already in use/i
    writeFileSync(config,template.replace('SQLITE_ENCRYPTION=true','SQLITE_ENCRYPTION=false'))
    await rejectStart(runtime,external,conflict)
    const file = join(data,'wallet.db')
    const old = new DatabaseSync(file)
    try {
      old.exec("ALTER TABLE users DROP COLUMN analysis_json; UPDATE users SET display_name='Legacy'; UPDATE alembic_version SET version_num='0007'")
    } finally { old.close() }
    await rejectStart(runtime,external,conflict)
    const backups = join(runtime,'backups')
    const before = readdirSync(backups).find(f=>f.startsWith('before-upgrade-'))
    assert.ok(before)
    for (const [path,revision] of [[file,'0008'],[join(backups,before),'0007']]) {
      const db = new DatabaseSync(path,{readOnly:true})
      try {
        assert.equal(db.prepare('SELECT version_num FROM alembic_version').get().version_num,revision)
        assert.equal(db.prepare('SELECT display_name FROM users').get().display_name,'Legacy')
        assert.equal(db.prepare('PRAGMA table_info(users)').all().some(c=>c.name==='analysis_json'),revision==='0008')
      } finally { db.close() }
    }
    console.log('PASS upgrade 0007 to 0008, retained user and verified backup')
  }
  finally { server.close() }
  // This database was initialized by the port-conflict probe.
  if (existsSync(data)) renameSync(data,data+'.probe')
  await check(backend,true,0,(admin,key)=>{
    writeFileSync(config,template+'\nADMIN_PASSWORD='+admin+'\nSQLITE_PASSWORD='+key+'\n')
    return launch(runtime,external)
  })
  await check(backend,true,3,()=>launch(runtime,external))
  console.log('Testing upgrade into self-contained archive')
  renameSync(tools,join(self,'runtime'))
  renameSync(data,join(self,'用户 数据'))
  copyFileSync(config,join(self,'config/wallet.env'))
  await check(backend,true,3,()=>launch(self,system))
  renameSync(join(self,'用户 数据'),join(self,'previous'))
  await check(backend,true,0,()=>launch(self,system))
  await check(backend,true,3,()=>launch(self,system))
  const native = join(self,backend==='node' ? 'app/backend/node/node_modules/better-sqlite3/prebuilds' :
    'app/packages/sqlcipher3')
  renameSync(native,native+'.disabled')
  await rejectStart(self,system,/sqlite|sqlcipher|binding/i)
  console.log('PASS',name,'runtime, upgrade, self-contained, restart')
}

try { await scenarios() }
finally { rmSync(temp,{recursive:true,force:true,maxRetries:4}) }
