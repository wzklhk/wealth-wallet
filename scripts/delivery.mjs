import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createRequire, stripTypeScriptTypes } from 'node:module'
import { basename, dirname, join, resolve } from 'node:path'
import { copyFileSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync,
  readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { root } from '../frontend/mode.mjs'

const win = process.platform === 'win32'
const json = path => JSON.parse(readFileSync(path))
const version = json(resolve(root,'frontend/package.json')).version
const prefix = 'wealth-wallet-' + version
const capture = (cmd, args) => execFileSync(cmd, args, { encoding:'utf8' }).trim()
const write = (file, data) => writeFileSync(file, JSON.stringify(data, null, 2) + '\n')
const copy = (src, dest) => {
  mkdirSync(dirname(dest), {recursive:true})
  copyFileSync(src, dest)
}

export function output(backend) {
  return resolve(root, 'dist', 'runtime-' + backend)
}

function notices(dir) {
  let text = ''
  for (const [name, pkg] of Object.entries(json('frontend/package-lock.json').packages)) {
    const folder = join('frontend', name)
    if (!name || pkg.dev || !existsSync(folder)) continue
    text += '\n' + name + ' ' + pkg.version + ' ' + (pkg.license || '') + '\n'
    for (const file of readdirSync(folder)) {
      if (/^(licen[sc]e|notice|copying)(\..*)?$/i.test(file) && lstatSync(join(folder,file)).isFile())
        text += readFileSync(join(folder,file),'utf8') + '\n'
    }
  }
  writeFileSync(join(dir,'THIRD-PARTY.txt'), text)
  copy('LICENSE', join(dir,'LICENSE'))
}

function sourceFiles(app, backend) {
  const paths = ['shared/domain','shared/schemas', ...(backend === 'node' ?
    ['backend/node/src','backend/node/package.json','backend/node/package-lock.json'] :
    ['backend/python/app','backend/python/migrations','backend/python/alembic.ini'])]
  for (const path of capture('git', ['ls-files','-z','--', ...paths]).split('\0').filter(Boolean)) {
    if (!/\.(js|ts|json|py|ini|mako)$/.test(path) || lstatSync(path).isSymbolicLink()) continue
    const dest = join(app, path)
    if (path.startsWith('backend/node/src/')) {
      mkdirSync(dirname(dest), {recursive:true})
      const raw = readFileSync(path, 'utf8')
      const js = path.endsWith('.ts') ? stripTypeScriptTypes(raw) : raw
      writeFileSync(dest.replace(/\.ts$/, '.js'), js.replace(/(from ['"]\.\/[^'"]+)\.ts(['"])/g, '$1.js$2'))
    } else copy(path, dest)
  }
}

function launchers(dir, backend, bundled) {
  const node = backend === 'node'
  const exe = node ? 'node' : win ? 'python' : 'python3'
  const args = node ? '--no-global-search-paths' : '-I -S -B'
  const file = node ? 'server.mjs' : 'server.py'
  if (win) {
    const command = bundled ? '"%~dp0runtime\\' + exe + '.exe"' : exe
    writeFileSync(join(dir,'start.bat'), '@echo off\r\nsetlocal\r\nset "NODE_OPTIONS="\r\n' +
      command + ' ' + args + ' "%~dp0app\\' + file + '"\r\nexit /b %errorlevel%\r\n')
  } else {
    const command = bundled ? '"$base/runtime/bin/' + exe + '"' : exe
    writeFileSync(join(dir,'start.sh'), '#!/bin/sh\nset -eu\nunset NODE_OPTIONS\nbase=$(CDPATH= cd -P "$(dirname "$0")" && pwd)\n' +
      'exec ' + command + ' ' + args + ' "$base/app/' + file + '"\n', {mode:0o755})
  }
}

function metadata(backend, runtime) {
  return { version, commit:capture('git',['rev-parse','HEAD']), dirty:!!capture('git',['status','--porcelain']),
    builtAt:new Date().toISOString(), backend, runtime, nodeBuild:process.versions.node,
    platform:process.platform, arch:process.arch, glibc:process.report.getReport().header.glibcVersionRuntime }
}

function archive(dir, name, zip = win) {
  const file = resolve('release', prefix + '-' + name + (zip ? '.zip' : '.tar.gz'))
  const tmp = join(dirname(dir), basename(file))
  if (zip) {
    const { zipSync } = createRequire(resolve('frontend/package.json'))('fflate')
    const entries = Object.create(null)
    for (const path of readdirSync(dir,{recursive:true})) {
      const src = join(dir,path)
      const stat = lstatSync(src)
      if (stat.isSymbolicLink()) throw Error('Unexpected link in ZIP: '+path)
      if (stat.isFile()) entries[path.replaceAll('\\','/')] = readFileSync(src)
    }
    writeFileSync(tmp,zipSync(entries,{level:5}))
  } else execFileSync('tar',['-czf',tmp,'-C',dir,'.'],{stdio:'inherit'})
  renameSync(tmp,file)
  console.log(file)
}

export function checksums() {
  const sums = readdirSync('release').filter(f => /^wealth-wallet-.*\.(zip|tar\.gz|apk|aab|json|txt)$/.test(f))
    .sort().map(f => createHash('sha256').update(readFileSync(join('release', f))).digest('hex') + '  ' + f)
  writeFileSync('release/SHA256SUMS', sums.join('\n') + '\n')
}

function includeNode(dir) {
  const bin = resolve(process.execPath)
  copy(bin, join(dir, win ? 'runtime/node.exe' : 'runtime/bin/node'))
  const base = dirname(bin)
  const license = [join(base,'LICENSE'),resolve(base,'../LICENSE'),resolve(base,'../share/doc/node/LICENSE')]
    .find(existsSync)
  if (!license) throw Error('Use an official portable Node distribution with LICENSE')
  copy(license, join(dir,'runtime/LICENSE'))
}

export function deliver(cfg, {py, npm, pack}) {
  mkdirSync('dist',{recursive:true})
  const stage = mkdtempSync(resolve('dist','stage-'))
  const dir = join(stage,'wallet')
  mkdirSync(dir)
  if (pack) mkdirSync('release',{recursive:true})
  try {
    notices(dir)
    if (cfg.android || cfg.local) {
      const info = metadata(cfg.android ? 'android' : 'standalone', null)
      if (cfg.android) {
        for (const kind of cfg.output === 'both' ? ['apk','aab'] : [cfg.output]) {
          const name = join('release', prefix + '-android' + (cfg.buildType === 'debug' ? '-debug' : ''))
          copy('dist/android/wealth-wallet-' + cfg.buildType + '.' + kind, name + '.' + kind)
          copy(join(dir,'THIRD-PARTY.txt'),name+'-THIRD-PARTY.txt')
          write(name+'.json', {...info, buildType:cfg.buildType})
        }
      } else {
        copy(join(cfg.outDir,'index.html'), join(dir,'index.html'))
        write(join(dir,'build.json'), {...info, storage:cfg.storage})
        archive(dir,'standalone',true)
      }
      return checksums()
    }
    const app = join(dir,'app')
    const backend = cfg.backend
    const node = backend === 'node'
    sourceFiles(app, backend)
    // Build into a new empty directory. Never archive the user's dist or state.
    npm('frontend','run','build','--','--outDir','../dist/' + basename(stage) + '/wallet/app/dist/server')
    let runtime = process.versions.node
    if (node) {
      const target = join(app,'backend/node')
      npm(target,'ci','--omit=dev','--install-links','--ignore-scripts','--no-bin-links','--prefer-offline','--no-audit','--no-fund')
      // Its snowman fixture cannot be extracted by Windows bsdtar on some code pages.
      rmSync(join(target,'node_modules/@fastify/send/test'),{recursive:true,force:true})
      const prebuilds = join(target,'node_modules/better-sqlite3/prebuilds')
      for (const f of readdirSync(prebuilds))
        if (f !== process.platform + '-' + process.arch + '.node') rmSync(join(prebuilds,f))
      execFileSync(process.execPath,['--no-global-search-paths','-e',
        "require('@node-rs/argon2');new (require('better-sqlite3'))(':memory:').close()"],{cwd:target})
    } else {
      const swagger = 'backend/node/node_modules/@fastify/swagger-ui'
      for (const f of ['swagger-ui-bundle.js','swagger-ui.css','favicon-32x32.png'])
        copy(join(swagger,'static',f),join(app,'dist/server/swagger',f))
      copy(join(swagger,'LICENSE'),join(app,'swagger-LICENSE'))
      runtime = capture(py, ['scripts/collect.py','dependencies',app])
    }
    const info = metadata(backend, runtime)
    write(join(app,'build.json'), info)
    const entry = node ? 'server.mjs' : 'server.py'
    copy('deploy/offline/'+entry,join(app,entry))
    copy('deploy/offline/wallet.env.example',join(dir,'config/wallet.env.example'))
    copy('deploy/offline/README.md',join(dir,'README.md'))
    writeFileSync(join(dir,'VERSION'), version+'\n')
    launchers(dir,backend,false)
    const target = output(backend)
    mkdirSync(target,{recursive:true})
    if (lstatSync(target).isSymbolicLink()) throw Error('Unexpected link: '+target)
    if (pack) {
      const name = ['server',backend,win?'windows':process.platform,process.arch].join('-')
      archive(dir,name+'-runtime')
      if (node) includeNode(dir)
      else capture(py,['scripts/collect.py','runtime',join(dir,'runtime')])
      launchers(dir,backend,true)
      archive(dir,name+'-self-contained')
      checksums()
      launchers(dir,backend,false)
      renameSync(join(dir,'runtime'),join(stage,'runtime'))
    }
    // Only replace the immutable program, never config/wallet.env or state.
    const old = join(target,'app')
    if (existsSync(old)) {
      verifyOutput(target,backend)
      renameSync(old,join(stage,'previous'))
    }
    try { renameSync(app,old) }
    catch (error) {
      if (existsSync(join(stage,'previous'))) renameSync(join(stage,'previous'),old)
      throw error
    }
    cpSync(dir,target,{recursive:true})
    console.log(target)
  } finally { rmSync(stage,{recursive:true,force:true}) }
}

function verifyOutput(dir,backend) {
  const app = join(dir,'app')
  for (const path of [resolve(root,'dist'),dir,app,join(dir,'config')])
    if (lstatSync(path,{throwIfNoEntry:false})?.isSymbolicLink()) throw Error('Unexpected link: '+path)
  if (!existsSync(join(app,'build.json')) || json(join(app,'build.json')).backend !== backend)
    throw Error('Unexpected output directory: '+app)
  for (const file of readdirSync(app,{recursive:true})) {
    if (/(^|[\\/])(?:\.env|wallet\.env|[^\\/]+\.(?:db|sqlite3?|xlsx|wwx)(?:-.*)?)$/i.test(file))
      throw Error('Preserve user data before replacing app: '+file)
  }
}

export function clean(cfg) {
  if (cfg.local) {
    const page = join(cfg.outDir,'index.html')
    if (existsSync(page) && readFileSync(page,'utf8').includes('data-wallet-standalone')) rmSync(page)
  } else if (cfg.android) {
    for (const ext of ['debug.apk','release.apk','release.aab'])
      rmSync('dist/android/wealth-wallet-'+ext,{force:true})
  } else {
    const dir = output(cfg.backend)
    if (existsSync(join(dir,'app/build.json'))) {
      verifyOutput(dir,cfg.backend)
      const stage = mkdtempSync(resolve(root,'dist','clean-'))
      try { renameSync(join(dir,'app'),join(stage,'app')) }
      finally { rmSync(stage,{recursive:true,force:true,maxRetries:4}) }
      for (const f of ['VERSION','README.md','LICENSE','THIRD-PARTY.txt','start.sh','start.bat','config/wallet.env.example'])
        rmSync(join(dir,f),{force:true})
    }
  }
}
