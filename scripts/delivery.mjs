import { execFileSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { createRequire, stripTypeScriptTypes } from 'node:module'
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path'
import {
  copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync,
  readFileSync, readdirSync, realpathSync, renameSync, rmSync, rmdirSync, statSync, writeFileSync,
} from 'node:fs'
import { parseEnv } from 'node:util'
import { root } from '../frontend/mode.mjs'
import { isValidSemver, parseSemver, readVersion } from './version.mjs'

const win = process.platform === 'win32'
const json = path => JSON.parse(readFileSync(path, 'utf8'))
const writeJson = (file, data) => writeFileSync(file, JSON.stringify(data, null, 2) + '\n')
const copy = (src, dest) => {
  mkdirSync(dirname(dest), { recursive: true })
  copyFileSync(src, dest)
}

function copyTreeSync(srcDir, destDir) {
  mkdirSync(destDir, { recursive: true })
  for (const entry of readdirSync(srcDir, { withFileTypes: true })) {
    const srcPath = join(srcDir, entry.name)
    const destPath = join(destDir, entry.name)
    if (entry.isSymbolicLink()) {
      throw Error('Unexpected symbolic link during tree copy: ' + srcPath)
    }
    if (entry.isDirectory()) {
      copyTreeSync(srcPath, destPath)
    } else if (entry.isFile()) {
      copyFileSync(srcPath, destPath)
    }
  }
}

export const PROJECT_NAME = 'wealth-wallet'
const MANAGED_MARKER = '.wallet-managed.json'

const PROTECTED_TOP_DIRS = new Set([
  'data', 'backups', '.git', '.github', '.venv', 'venv', 'node_modules',
  'backend', 'shared', 'scripts', 'docs', 'deploy', 'colab',
])

const PROTECTED_FILE_RE = /(?:^|[\\/])(?:\.env(?:\.[^\\/]+)?|wallet\.env|local\.properties|(?:keystore|signing)\.properties|[^\\/]+\.(?:db|sqlite|sqlite3)(?:-(?:wal|shm|journal))?|[^\\/]+\.(?:xlsx|xls|wwx|csv|jks|keystore|p12|pfx|key|pem))$/i

const MANAGED_SERVER_ROOT_FILES = [
  'VERSION', 'README.md', 'LICENSE', 'THIRD-PARTY.txt',
  'start.sh', 'start.bat', 'config/wallet.env.example', MANAGED_MARKER,
]

const MANAGED_ANDROID_DIST_FILES = [
  'wealth-wallet-debug.apk', 'wealth-wallet-release.apk', 'wealth-wallet-release.aab', MANAGED_MARKER,
]

const MANAGED_RELEASE_PATH_RE = /^(?:(?:windows|linux)\/wealth-wallet-[0-9A-Za-z.-]+-server-(?:node|python)-(?:windows|linux)-[a-z0-9]+-(?:runtime|self-contained)\.(?:zip|tar\.gz)|standalone\/(?:wealth-wallet-[0-9A-Za-z.-]+-standalone\.zip|wealth-wallet\.html)|android\/wealth-wallet-[0-9A-Za-z.-]+-android(?:-debug)?\.(?:apk|aab)|manifest\.json|SHA256SUMS)$/

export function isProtectedUserFile(pathLike) {
  const norm = String(pathLike).replaceAll('\\', '/')
  if (norm.endsWith('/wallet.env.example') || norm === 'wallet.env.example' || norm.endsWith('/.env.example') || norm === '.env.example') {
    return false
  }
  return PROTECTED_FILE_RE.test(norm)
}

export function platformName(plat = process.platform) {
  if (plat === 'win32' || plat === 'windows') return 'windows'
  if (plat === 'linux') return 'linux'
  return plat
}

export function output(backend, repoRoot = root) {
  return resolve(repoRoot, 'dist', 'runtime-' + backend)
}

export function releaseVersionDir(ver, repoRoot = root) {
  const resolvedVer = parseSemver(ver ?? readVersion(repoRoot)).version
  return resolve(repoRoot, 'release', resolvedVer)
}

export function sha256File(filePath) {
  return createHash('sha256').update(readFileSync(filePath)).digest('hex')
}

function configuredProtectedPaths(repoRoot) {
  const extra = []
  const envFile = resolve(repoRoot, '.env')
  const merged = { ...(existsSync(envFile) ? parseEnv(readFileSync(envFile, 'utf8')) : {}), ...process.env }
  if (merged.BACKUP_DIR && merged.BACKUP_DIR.trim()) {
    extra.push(resolve(repoRoot, merged.BACKUP_DIR.trim()))
  }
  if (merged.ANDROID_KEYSTORE_PATH && merged.ANDROID_KEYSTORE_PATH.trim()) {
    extra.push(resolve(repoRoot, merged.ANDROID_KEYSTORE_PATH.trim()))
  }
  if (merged.DATABASE_URL && /^sqlite:\/\/\/.+/.test(merged.DATABASE_URL) && !merged.DATABASE_URL.endsWith(':memory:')) {
    const dbFile = resolve(repoRoot, merged.DATABASE_URL.slice(10))
    extra.push(dbFile)
  }
  return extra
}

export function assertSafeManagedPath(repoRoot, targetPath, extraProtected = [], fsOps = { lstatSync, realpathSync }) {
  if (typeof targetPath !== 'string' || !targetPath.trim()) {
    throw Error('Refusing empty clean/output path')
  }
  if (targetPath.includes('\0')) throw Error('Invalid null byte in path')
  const absRoot = resolve(repoRoot)
  const rootStat = fsOps.lstatSync(absRoot)
  if (rootStat.isSymbolicLink()) throw Error('Repository root must not be a symbolic link or junction')
  const realRoot = fsOps.realpathSync(absRoot)

  const absTarget = resolve(absRoot, targetPath)
  if (absTarget === absRoot) throw Error('Refusing to operate on project root directory')

  const rel = relative(absRoot, absTarget)
  if (!rel || rel === '.' || rel.startsWith('..') || isAbsolute(rel)) {
    throw Error('Path escapes project root: ' + targetPath)
  }

  const segments = rel.split(/[\\/]/).filter(Boolean)
  const top = segments[0].toLowerCase()
  if (PROTECTED_TOP_DIRS.has(top) || top.startsWith('.env')) {
    throw Error('Refusing protected project path: ' + rel)
  }
  if (top === 'frontend') {
    if (segments.length < 2 || segments[1].toLowerCase() !== 'dist-android') {
      throw Error('Refusing protected frontend path: ' + rel)
    }
  }

  const protectedAbs = [...configuredProtectedPaths(absRoot), ...extraProtected.map(p => resolve(absRoot, p))]
  for (const prot of protectedAbs) {
    const relToProt = relative(prot, absTarget)
    const relFromTarget = relative(absTarget, prot)
    if (prot === absTarget || (!relToProt.startsWith('..') && !isAbsolute(relToProt)) ||
        (!relFromTarget.startsWith('..') && !isAbsolute(relFromTarget))) {
      throw Error(`Path overlaps protected data/credential path (${relative(absRoot, prot) || prot}): ${rel}`)
    }
  }

  let cursor = absRoot
  for (const seg of segments) {
    cursor = resolve(cursor, seg)
    const st = fsOps.lstatSync(cursor, { throwIfNoEntry: false })
    if (!st) continue
    if (st.isSymbolicLink()) {
      throw Error('Refusing symbolic link or Windows junction: ' + relative(absRoot, cursor))
    }
    const rp = fsOps.realpathSync(cursor)
    const rpRel = relative(realRoot, rp)
    if (rpRel && (rpRel.startsWith('..') || isAbsolute(rpRel))) {
      throw Error('Refusing path resolving outside repository root: ' + relative(absRoot, cursor))
    }
  }
  return absTarget
}

function captureGit(repoRoot, args, fallback = '') {
  try {
    return execFileSync('git', args, { cwd: repoRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  } catch {
    return fallback
  }
}

export function gitMetadata(repoRoot = root) {
  const commit = captureGit(repoRoot, ['rev-parse', 'HEAD'], 'unknown')
  const envBranch = process.env.GITHUB_HEAD_REF || (process.env.GITHUB_REF?.startsWith('refs/heads/') ? process.env.GITHUB_REF_NAME : '')
  const branch = envBranch || captureGit(repoRoot, ['symbolic-ref', '--short', '-q', 'HEAD']) ||
    process.env.GITHUB_REF_NAME || 'HEAD'
  const dirty = Boolean(captureGit(repoRoot, ['status', '--porcelain']))
  return { gitCommit: commit, gitBranch: branch, gitDirty: dirty }
}

function renameWithRetry(src, dest, retries = 5) {
  let lastErr
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      renameSync(src, dest)
      return
    } catch (err) {
      lastErr = err
      if (!['EBUSY', 'EPERM', 'EACCES'].includes(err?.code) || attempt === retries) throw err
      const end = Date.now() + 50 * (attempt + 1)
      while (Date.now() < end) { /* short synchronous backoff for transient Windows AV/indexer locks */ }
    }
  }
  throw lastErr
}

export function commitFiles(replacements, backupDir, repoRoot = root) {
  mkdirSync(backupDir, { recursive: true })
  const applied = []
  try {
    for (const [index, { staged, dest }] of replacements.entries()) {
      assertSafeManagedPath(repoRoot, dest)
      if (!existsSync(staged)) throw Error('Missing staged artifact: ' + staged)
      mkdirSync(dirname(dest), { recursive: true })
      let backup = null
      if (existsSync(dest)) {
        if (lstatSync(dest).isSymbolicLink()) throw Error('Unexpected link at destination: ' + dest)
        backup = join(backupDir, `${index}-${basename(dest)}`)
        renameWithRetry(dest, backup)
      }
      try {
        renameWithRetry(staged, dest)
      } catch (moveErr) {
        if (backup && existsSync(backup) && !existsSync(dest)) {
          try { renameWithRetry(backup, dest) } catch { /* handled below */ }
        }
        throw moveErr
      }
      applied.push({ dest, backup })
    }
  } catch (error) {
    for (const item of applied.reverse()) {
      try {
        if (existsSync(item.dest)) rmSync(item.dest, { force: true })
        if (item.backup && existsSync(item.backup)) renameWithRetry(item.backup, item.dest)
      } catch (rollbackErr) {
        console.error('Rollback warning for ' + item.dest + ':', rollbackErr.message)
      }
    }
    throw error
  }
}

export function verifyStandaloneHtml(pagePath) {
  if (!existsSync(pagePath)) throw Error('Missing standalone HTML: ' + pagePath)
  const html = readFileSync(pagePath, 'utf8')
  if (!html.includes('<style>') || !html.includes('<script>') ||
      /<script[^>]*\bsrc=/i.test(html) || /<link\b[^>]*\bhref=/i.test(html)) {
    throw Error('Invalid standalone bundle (external script/stylesheet or missing inline assets)')
  }
  return html
}

function notices(dir, repoRoot = root) {
  let text = ''
  const lockPath = resolve(repoRoot, 'frontend/package-lock.json')
  if (existsSync(lockPath)) {
    for (const [name, pkg] of Object.entries(json(lockPath).packages)) {
      const folder = resolve(repoRoot, 'frontend', name)
      if (!name || pkg.dev || !existsSync(folder)) continue
      text += '\n' + name + ' ' + pkg.version + ' ' + (pkg.license || '') + '\n'
      for (const file of readdirSync(folder)) {
        const full = join(folder, file)
        if (/^(licen[sc]e|notice|copying)(\..*)?$/i.test(file) && lstatSync(full).isFile()) {
          text += readFileSync(full, 'utf8') + '\n'
        }
      }
    }
  }
  writeFileSync(join(dir, 'THIRD-PARTY.txt'), text)
  const lic = resolve(repoRoot, 'LICENSE')
  if (existsSync(lic)) copy(lic, join(dir, 'LICENSE'))
}

function sourceFiles(app, backend, repoRoot = root) {
  const paths = [
    'shared/domain', 'shared/schemas',
    ...(backend === 'node'
      ? ['backend/node/src', 'backend/node/package.json', 'backend/node/package-lock.json']
      : ['backend/python/app', 'backend/python/migrations', 'backend/python/alembic.ini']),
  ]
  const tracked = execFileSync('git', ['ls-files', '-z', '--', ...paths], { cwd: repoRoot, encoding: 'utf8' })
    .split('\0').filter(Boolean)
  for (const relPath of tracked) {
    const src = resolve(repoRoot, relPath)
    if (!/\.(js|ts|json|py|ini|mako)$/.test(relPath) || lstatSync(src).isSymbolicLink()) continue
    const dest = join(app, relPath)
    if (relPath.startsWith('backend/node/src/')) {
      mkdirSync(dirname(dest), { recursive: true })
      const raw = readFileSync(src, 'utf8')
      const js = relPath.endsWith('.ts') ? stripTypeScriptTypes(raw) : raw
      writeFileSync(dest.replace(/\.ts$/, '.js'), js.replace(/(from ['"]\.\/[^'"]+)\.ts(['"])/g, '$1.js$2'))
    } else {
      copy(src, dest)
    }
  }
}

function launchers(dir, backend, bundled) {
  const node = backend === 'node'
  const exe = node ? 'node' : win ? 'python' : 'python3'
  const args = node ? '--no-global-search-paths' : '-I -S -B'
  const file = node ? 'server.mjs' : 'server.py'
  if (win) {
    const command = bundled ? '"%~dp0runtime\\' + exe + '.exe"' : exe
    writeFileSync(join(dir, 'start.bat'), '@echo off\r\nsetlocal\r\nset "NODE_OPTIONS="\r\n' +
      command + ' ' + args + ' "%~dp0app\\' + file + '"\r\nexit /b %errorlevel%\r\n')
  } else {
    const command = bundled ? '"$base/runtime/bin/' + exe + '"' : exe
    writeFileSync(join(dir, 'start.sh'), '#!/bin/sh\nset -eu\nunset NODE_OPTIONS\nbase=$(CDPATH= cd -P "$(dirname "$0")" && pwd)\n' +
      'exec ' + command + ' ' + args + ' "$base/app/' + file + '"\n', { mode: 0o755 })
  }
}

function buildInfo(version, git, backend, runtimeVer) {
  return {
    version,
    commit: git.gitCommit,
    branch: git.gitBranch,
    dirty: git.gitDirty,
    builtAt: new Date().toISOString(),
    backend,
    runtime: runtimeVer,
    nodeBuild: process.versions.node,
    platform: process.platform,
    arch: process.arch,
    glibc: process.report.getReport().header.glibcVersionRuntime,
  }
}

function verifyStagingTreeNoSecrets(dir) {
  for (const rel of readdirSync(dir, { recursive: true })) {
    const full = join(dir, rel)
    const st = lstatSync(full)
    if (st.isSymbolicLink()) throw Error('Unexpected symbolic link in staging directory: ' + rel)
    if (st.isFile() && isProtectedUserFile(rel)) {
      throw Error('Refusing to package protected/sensitive file into archive: ' + rel)
    }
  }
}

function createArchive(sourceDir, destArchive, zip = win) {
  verifyStagingTreeNoSecrets(sourceDir)
  mkdirSync(dirname(destArchive), { recursive: true })
  const tmp = destArchive + '.part-' + randomUUID().slice(0, 8)
  if (zip) {
    const { zipSync } = createRequire(resolve(root, 'frontend/package.json'))('fflate')
    const entries = Object.create(null)
    for (const relPath of readdirSync(sourceDir, { recursive: true })) {
      const src = join(sourceDir, relPath)
      const st = lstatSync(src)
      if (st.isSymbolicLink()) throw Error('Unexpected link in ZIP: ' + relPath)
      if (st.isFile()) entries[relPath.replaceAll('\\', '/')] = readFileSync(src)
    }
    writeFileSync(tmp, zipSync(entries, { level: 5 }))
  } else {
    execFileSync('tar', ['-czf', tmp, '-C', sourceDir, '.'], { stdio: 'inherit' })
  }
  const size = statSync(tmp).size
  if (!size) throw Error('Generated empty archive: ' + destArchive)
  renameWithRetry(tmp, destArchive)
}

function collectNodeDependencies(repoRoot, targetNodeDir) {
  const srcNodeDir = resolve(repoRoot, 'backend/node')
  const lock = json(join(srcNodeDir, 'package-lock.json'))
  const entries = Object.entries(lock.packages || {})
  const devKeys = []

  for (const [key, meta] of entries) {
    if (!key.startsWith('node_modules/')) continue
    if (meta.dev) {
      devKeys.push(key)
      continue
    }
    // Copy top-level production packages (which include any nested node_modules subdirectories)
    if (key.indexOf('node_modules/', 13) !== -1) continue
    const srcPkgDir = join(srcNodeDir, key)
    if (!existsSync(srcPkgDir)) {
      if (meta.optional) continue
      throw Error(`Missing installed Node dependency ${key}; run prepare first`)
    }
    if (lstatSync(srcPkgDir).isSymbolicLink()) {
      throw Error(`Unexpected symbolic link in backend/node/${key}; install-links=true is required`)
    }
    const pkgJsonPath = join(srcPkgDir, 'package.json')
    if (!existsSync(pkgJsonPath)) throw Error(`Corrupted dependency missing package.json: ${key}`)
    if (meta.version && json(pkgJsonPath).version !== meta.version) {
      throw Error(`Dependency version mismatch for ${key}: expected ${meta.version}, found ${json(pkgJsonPath).version}`)
    }
    const destPkgDir = join(targetNodeDir, key)
    copyTreeSync(srcPkgDir, destPkgDir)
  }

  for (const devKey of devKeys) {
    rmSync(join(targetNodeDir, devKey), { recursive: true, force: true })
  }

  for (const [key, meta] of entries) {
    if (!key.startsWith('node_modules/') || meta.dev || meta.optional) continue
    if (!existsSync(join(targetNodeDir, key, 'package.json'))) {
      throw Error(`Incomplete production Node dependency tree: missing ${key}`)
    }
  }
}

export function findNodeLicense(execPath = process.execPath) {
  const bin = resolve(execPath)
  const base = dirname(bin)
  return [join(base, 'LICENSE'), resolve(base, '../LICENSE'), resolve(base, '../share/doc/node/LICENSE')]
    .find(existsSync) || null
}

function includeNode(dir) {
  const bin = resolve(process.execPath)
  const license = findNodeLicense(bin)
  if (!license) throw Error('Self-contained Node packaging requires an official Node distribution with LICENSE next to node binary')
  copy(bin, join(dir, win ? 'runtime/node.exe' : 'runtime/bin/node'))
  copy(license, join(dir, 'runtime/LICENSE'))
}

export function makeArtifactRecord({
  version, git, buildTime, platform, architecture, backend,
  runtimeVersion, packageType, relativePath, absPath, buildStatus = 'success',
}) {
  const normRel = relativePath.replaceAll('\\', '/')
  const size = statSync(absPath).size
  if (size <= 0) throw Error('Artifact file is empty: ' + normRel)
  const sha256 = sha256File(absPath)
  const targetKey = `${platform}:${architecture}:${backend}:${packageType}`
  return {
    targetKey,
    projectName: PROJECT_NAME,
    version,
    gitCommit: git.gitCommit,
    gitBranch: git.gitBranch,
    gitDirty: git.gitDirty,
    buildTime,
    platform,
    architecture,
    backend,
    runtimeVersion: runtimeVersion ?? '',
    packageType,
    fileName: basename(normRel),
    relativePath: normRel,
    fileSize: size,
    sha256,
    buildStatus,
  }
}

export function updateReleaseMetadata(versionDir, newRecords = [], { removeKeys = [], removePaths = [] } = {}) {
  mkdirSync(versionDir, { recursive: true })
  const manifestPath = join(versionDir, 'manifest.json')
  const sumsPath = join(versionDir, 'SHA256SUMS')

  let existing = []
  let header = null
  if (existsSync(manifestPath)) {
    const parsed = json(manifestPath)
    existing = Array.isArray(parsed.artifacts) ? parsed.artifacts : []
    header = parsed
  }

  const incomingKeys = new Set(newRecords.map(r => r.targetKey))
  const incomingPaths = new Set(newRecords.map(r => r.relativePath))
  const removedKeySet = new Set(removeKeys)
  const removedPathSet = new Set(removePaths.map(p => p.replaceAll('\\', '/')))

  const preserved = existing.filter(item => {
    if (!item || typeof item.relativePath !== 'string') return false
    const norm = item.relativePath.replaceAll('\\', '/')
    if (norm.startsWith('..') || isAbsolute(norm) || !MANAGED_RELEASE_PATH_RE.test(norm)) return false
    if (incomingKeys.has(item.targetKey) || incomingPaths.has(norm)) return false
    if (removedKeySet.has(item.targetKey) || removedPathSet.has(norm)) return false
    const full = join(versionDir, norm)
    if (!existsSync(full)) return false
    const st = lstatSync(full)
    return st.isFile() && !st.isSymbolicLink() && st.size > 0
  }).map(item => {
    const norm = item.relativePath.replaceAll('\\', '/')
    const full = join(versionDir, norm)
    return {
      ...item,
      relativePath: norm,
      fileName: basename(norm),
      fileSize: statSync(full).size,
      sha256: sha256File(full),
    }
  })

  const merged = [...preserved, ...newRecords].sort((a, b) => a.relativePath.localeCompare(b.relativePath))
  if (merged.length === 0) {
    rmSync(manifestPath, { force: true })
    rmSync(sumsPath, { force: true })
    return null
  }

  const latest = newRecords[0] || header || merged[0]
  const now = new Date().toISOString()
  const manifest = {
    projectName: PROJECT_NAME,
    version: latest.version,
    gitCommit: latest.gitCommit,
    gitBranch: latest.gitBranch,
    gitDirty: Boolean(latest.gitDirty),
    buildTime: latest.buildTime || now,
    updatedAt: now,
    buildStatus: merged.every(r => r.buildStatus === 'success') ? 'success' : 'partial',
    artifacts: merged,
  }

  const tmpManifest = manifestPath + '.tmp-' + randomUUID().slice(0, 8)
  writeJson(tmpManifest, manifest)
  renameWithRetry(tmpManifest, manifestPath)

  // SHA256SUMS covers only deliverable artifacts (never manifest.json or SHA256SUMS) to avoid circular hashes.
  const sumLines = merged.map(item => `${item.sha256}  ${item.relativePath}`)
  const tmpSums = sumsPath + '.tmp-' + randomUUID().slice(0, 8)
  writeFileSync(tmpSums, sumLines.join('\n') + '\n')
  renameWithRetry(tmpSums, sumsPath)

  return manifest
}

function verifyServerOutputBeforeReplace(dir, backend, repoRoot = root) {
  assertSafeManagedPath(repoRoot, dir)
  const app = join(dir, 'app')
  for (const p of [resolve(repoRoot, 'dist'), dir, app, join(dir, 'config')]) {
    if (lstatSync(p, { throwIfNoEntry: false })?.isSymbolicLink()) throw Error('Unexpected link: ' + p)
  }
  if (!existsSync(join(app, 'build.json')) || json(join(app, 'build.json')).backend !== backend) {
    throw Error('Unexpected output directory: ' + app)
  }
  for (const file of readdirSync(app, { recursive: true })) {
    if (isProtectedUserFile(file)) {
      throw Error('Preserve user data before replacing app: ' + file)
    }
  }
}

function makeStageDir(taskName, repoRoot = root) {
  const tmpBase = assertSafeManagedPath(repoRoot, 'dist/.tmp')
  mkdirSync(tmpBase, { recursive: true })
  return mkdtempSync(join(tmpBase, taskName + '-'))
}

export async function deliver(cfg, {
  py = null, npm = null, pack = false, variant = 'all',
  buildAndroidFn = null, verifyHook = null, repoRoot = root,
} = {}) {
  if (!['all', 'runtime', 'self-contained'].includes(variant)) {
    throw Error('--variant must be runtime | self-contained | all')
  }
  if ((cfg.local || cfg.android) && variant !== 'all') {
    throw Error('--variant only applies to APP_MODE=server')
  }

  const version = readVersion(repoRoot)
  const prefix = `${PROJECT_NAME}-${version}`
  const git = gitMetadata(repoRoot)
  const buildTime = new Date().toISOString()
  const taskLabel = cfg.android ? 'android' : cfg.local ? 'standalone' : `server-${cfg.backend}`
  const stage = makeStageDir(taskLabel, repoRoot)
  const stageWallet = join(stage, 'wallet')
  const stageRelease = join(stage, 'release', version)
  const stageBackup = join(stage, 'rollback')
  mkdirSync(stageWallet, { recursive: true })

  try {
    notices(stageWallet, repoRoot)

    // 1. Android build & package
    if (cfg.android) {
      if (!buildAndroidFn) throw Error('Missing Android builder function')
      const stagedAndroidOut = join(stage, 'android-dist')
      mkdirSync(stagedAndroidOut, { recursive: true })
      const outputs = buildAndroidFn(stagedAndroidOut)
      const capDist = resolve(repoRoot, 'frontend/dist-android')
      if (existsSync(capDist) && !lstatSync(capDist).isSymbolicLink()) {
        writeJson(join(capDist, MANAGED_MARKER), { managedBy: PROJECT_NAME, target: 'android-web', version })
      }

      const distReplacements = outputs.map(({ stagedFile, distTarget }) => ({
        staged: stagedFile,
        dest: distTarget,
      }))

      const stagedRecords = []
      const releaseReplacements = []
      const verDir = releaseVersionDir(version, repoRoot)
      if (pack) {
        for (const { stagedFile, kind } of outputs) {
          const pkgType = cfg.buildType === 'debug' ? `${kind}-debug` : kind
          const fileName = `${prefix}-android${cfg.buildType === 'debug' ? '-debug' : ''}.${kind}`
          const relPath = `android/${fileName}`
          const stagePkgPath = join(stageRelease, relPath)
          copy(stagedFile, stagePkgPath)
          stagedRecords.push(makeArtifactRecord({
            version, git, buildTime,
            platform: 'android',
            architecture: 'universal',
            backend: 'android',
            runtimeVersion: 'android-33+',
            packageType: pkgType,
            relativePath: relPath,
            absPath: stagePkgPath,
          }))
          releaseReplacements.push({ staged: stagePkgPath, dest: join(verDir, relPath) })
        }
        updateReleaseMetadata(stageRelease, stagedRecords)
      }

      if (verifyHook) {
        await verifyHook({ stageReleaseDir: stageRelease, stagedOutputs: outputs, records: stagedRecords, version })
      }

      const distAndroidDir = assertSafeManagedPath(repoRoot, 'dist/android')
      mkdirSync(distAndroidDir, { recursive: true })
      commitFiles([...distReplacements, ...releaseReplacements], stageBackup, repoRoot)
      writeJson(join(distAndroidDir, MANAGED_MARKER), { managedBy: PROJECT_NAME, target: 'android', version })

      if (pack) {
        updateReleaseMetadata(verDir, stagedRecords)
        for (const r of stagedRecords) console.log(join(verDir, r.relativePath))
      }
      return { version, records: stagedRecords }
    }

    // 2. Standalone build & package
    if (cfg.local) {
      const stagedOutDir = join(stage, 'standalone-dist')
      const relStageOut = '../' + relative(repoRoot, stagedOutDir).replaceAll('\\', '/')
      npm('frontend', 'run', 'build', '--', '--outDir', relStageOut)
      const stagedHtml = join(stagedOutDir, 'index.html')
      verifyStandaloneHtml(stagedHtml)

      const destDir = assertSafeManagedPath(repoRoot, cfg.outDir)
      const destHtml = join(destDir, 'index.html')
      if (existsSync(destHtml)) {
        const prev = readFileSync(destHtml, 'utf8')
        if (!prev.includes('data-wallet-standalone') && !prev.includes('<title>财富钱包</title>')) {
          throw Error('STANDALONE_OUTPUT_DIR already contains a different index.html')
        }
      }

      const stagedRecords = []
      const releaseReplacements = []
      const verDir = releaseVersionDir(version, repoRoot)
      if (pack) {
        copy(stagedHtml, join(stageWallet, 'index.html'))
        writeJson(join(stageWallet, 'build.json'), { ...buildInfo(version, git, 'standalone', null), storage: cfg.storage })
        writeFileSync(join(stageWallet, 'VERSION'), version + '\n')

        const zipRel = `standalone/${prefix}-standalone.zip`
        const htmlRel = 'standalone/wealth-wallet.html'
        const stageZip = join(stageRelease, zipRel)
        const stageSingleHtml = join(stageRelease, htmlRel)

        createArchive(stageWallet, stageZip, true)
        // Reuse the exact same single-file HTML build output for wealth-wallet.html
        copy(stagedHtml, stageSingleHtml)

        stagedRecords.push(
          makeArtifactRecord({
            version, git, buildTime,
            platform: 'web',
            architecture: 'any',
            backend: 'standalone',
            runtimeVersion: 'browser',
            packageType: 'standalone-zip',
            relativePath: zipRel,
            absPath: stageZip,
          }),
          makeArtifactRecord({
            version, git, buildTime,
            platform: 'web',
            architecture: 'any',
            backend: 'standalone',
            runtimeVersion: 'browser',
            packageType: 'standalone-html',
            relativePath: htmlRel,
            absPath: stageSingleHtml,
          }),
        )
        updateReleaseMetadata(stageRelease, stagedRecords)
        releaseReplacements.push(
          { staged: stageZip, dest: join(verDir, zipRel) },
          { staged: stageSingleHtml, dest: join(verDir, htmlRel) },
        )
      }

      if (verifyHook) {
        await verifyHook({ stageReleaseDir: stageRelease, stagedHtml, records: stagedRecords, version })
      }

      const stagedDistCopy = join(stage, 'dist-index.html')
      copy(stagedHtml, stagedDistCopy)
      commitFiles([{ staged: stagedDistCopy, dest: destHtml }, ...releaseReplacements], stageBackup, repoRoot)
      if (destDir === resolve(repoRoot, 'dist/standalone')) {
        writeJson(join(destDir, MANAGED_MARKER), { managedBy: PROJECT_NAME, target: 'standalone', version })
      }
      console.log(`Wealth Wallet · Standalone (${version})\nBuild: Success\n${destHtml}`)
      if (pack) {
        updateReleaseMetadata(verDir, stagedRecords)
        for (const r of stagedRecords) console.log(join(verDir, r.relativePath))
      }
      return { version, records: stagedRecords }
    }

    // 3. Server (Node.js or Python) build & package
    const app = join(stageWallet, 'app')
    const backend = cfg.backend
    const isNode = backend === 'node'
    sourceFiles(app, backend, repoRoot)

    const relServerWebOut = '../' + relative(repoRoot, join(app, 'dist/server')).replaceAll('\\', '/')
    npm('frontend', 'run', 'build', '--', '--outDir', relServerWebOut)

    let runtimeVer = process.versions.node
    if (isNode) {
      const target = join(app, 'backend/node')
      collectNodeDependencies(repoRoot, target)
      rmSync(join(target, 'node_modules/@fastify/send/test'), { recursive: true, force: true })
      const prebuilds = join(target, 'node_modules/better-sqlite3/prebuilds')
      for (const f of readdirSync(prebuilds)) {
        if (f !== process.platform + '-' + process.arch + '.node') rmSync(join(prebuilds, f))
      }
      execFileSync(process.execPath, ['--no-global-search-paths', '-e',
        "require('@node-rs/argon2');new (require('better-sqlite3'))(':memory:').close()"], { cwd: target })
    } else {
      const swagger = resolve(repoRoot, 'backend/node/node_modules/@fastify/swagger-ui')
      for (const f of ['swagger-ui-bundle.js', 'swagger-ui.css', 'favicon-32x32.png']) {
        copy(join(swagger, 'static', f), join(app, 'dist/server/swagger', f))
      }
      copy(join(swagger, 'LICENSE'), join(app, 'swagger-LICENSE'))
      runtimeVer = execFileSync(py, [resolve(repoRoot, 'scripts/collect.py'), 'dependencies', app], {
        cwd: repoRoot, encoding: 'utf8',
      }).trim()
    }

    const info = buildInfo(version, git, backend, runtimeVer)
    writeJson(join(app, 'build.json'), info)
    const entry = isNode ? 'server.mjs' : 'server.py'
    copy(resolve(repoRoot, 'deploy/offline/' + entry), join(app, entry))
    copy(resolve(repoRoot, 'deploy/offline/wallet.env.example'), join(stageWallet, 'config/wallet.env.example'))
    copy(resolve(repoRoot, 'deploy/offline/README.md'), join(stageWallet, 'README.md'))
    writeFileSync(join(stageWallet, 'VERSION'), version + '\n')
    launchers(stageWallet, backend, false)

    const plat = platformName()
    const ext = win ? '.zip' : '.tar.gz'
    const baseName = `${prefix}-server-${backend}-${plat}-${process.arch}`
    const verDir = releaseVersionDir(version, repoRoot)
    const stagedRecords = []
    const releaseReplacements = []

    if (pack) {
      if (variant === 'all' || variant === 'runtime') {
        const relPath = `${plat}/${baseName}-runtime${ext}`
        const stageArchive = join(stageRelease, relPath)
        createArchive(stageWallet, stageArchive, win)
        stagedRecords.push(makeArtifactRecord({
          version, git, buildTime,
          platform: plat,
          architecture: process.arch,
          backend,
          runtimeVersion: runtimeVer,
          packageType: 'runtime',
          relativePath: relPath,
          absPath: stageArchive,
        }))
        releaseReplacements.push({ staged: stageArchive, dest: join(verDir, relPath) })
      }
      if (variant === 'all' || variant === 'self-contained') {
        if (isNode) includeNode(stageWallet)
        else {
          execFileSync(py, [resolve(repoRoot, 'scripts/collect.py'), 'runtime', join(stageWallet, 'runtime')], {
            cwd: repoRoot, encoding: 'utf8',
          })
        }
        launchers(stageWallet, backend, true)
        const relPath = `${plat}/${baseName}-self-contained${ext}`
        const stageArchive = join(stageRelease, relPath)
        createArchive(stageWallet, stageArchive, win)
        stagedRecords.push(makeArtifactRecord({
          version, git, buildTime,
          platform: plat,
          architecture: process.arch,
          backend,
          runtimeVersion: runtimeVer,
          packageType: 'self-contained',
          relativePath: relPath,
          absPath: stageArchive,
        }))
        releaseReplacements.push({ staged: stageArchive, dest: join(verDir, relPath) })
        launchers(stageWallet, backend, false)
        renameWithRetry(join(stageWallet, 'runtime'), join(stage, 'bundled-runtime'))
      }
      updateReleaseMetadata(stageRelease, stagedRecords)
    }

    if (verifyHook) {
      await verifyHook({ stageReleaseDir: stageRelease, stageWallet, records: stagedRecords, version, backend })
    }

    // Atomically swap dist/runtime-<backend>/app while preserving any user config/state in dist/runtime-<backend>
    const target = assertSafeManagedPath(repoRoot, output(backend, repoRoot))
    mkdirSync(target, { recursive: true })
    const oldApp = join(target, 'app')
    let previousApp = null
    if (existsSync(oldApp)) {
      verifyServerOutputBeforeReplace(target, backend, repoRoot)
      previousApp = join(stage, 'previous-app')
      renameWithRetry(oldApp, previousApp)
    }
    try {
      renameWithRetry(app, oldApp)
      copyTreeSync(stageWallet, target)
      writeJson(join(target, MANAGED_MARKER), { managedBy: PROJECT_NAME, target: `runtime-${backend}`, version })
      if (pack && releaseReplacements.length) {
        commitFiles(releaseReplacements, stageBackup, repoRoot)
        updateReleaseMetadata(verDir, stagedRecords)
      }
    } catch (swapError) {
      if (previousApp && existsSync(previousApp)) {
        try {
          if (existsSync(oldApp)) rmSync(oldApp, { recursive: true, force: true })
          renameWithRetry(previousApp, oldApp)
        } catch (restoreErr) {
          console.error('Failed to restore previous app directory:', restoreErr.message)
        }
      }
      throw swapError
    }

    console.log(target)
    if (pack) {
      for (const r of stagedRecords) console.log(join(verDir, r.relativePath))
    }
    return { version, records: stagedRecords }
  } finally {
    rmSync(stage, { recursive: true, force: true, maxRetries: 4 })
  }
}

function sizeOfPath(target) {
  const st = lstatSync(target, { throwIfNoEntry: false })
  if (!st) return 0
  if (st.isFile() || st.isSymbolicLink()) return st.size
  if (!st.isDirectory()) return 0
  let total = 0
  for (const child of readdirSync(target)) {
    total += sizeOfPath(join(target, child))
  }
  return total
}

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`
}

function pruneEmptyDir(dirPath, stopAt) {
  let cur = resolve(dirPath)
  const stop = resolve(stopAt)
  while (cur !== stop && cur.startsWith(stop)) {
    if (!existsSync(cur) || lstatSync(cur).isSymbolicLink() || !lstatSync(cur).isDirectory()) break
    if (readdirSync(cur).length > 0) break
    rmdirSync(cur)
    cur = dirname(cur)
  }
}

function planServerDistClean(backend, repoRoot, plan) {
  const dir = assertSafeManagedPath(repoRoot, output(backend, repoRoot))
  if (!existsSync(dir)) return
  const app = join(dir, 'app')
  if (existsSync(app)) {
    assertSafeManagedPath(repoRoot, app)
    const buildJsonPath = join(app, 'build.json')
    if (!existsSync(buildJsonPath) || json(buildJsonPath).backend !== backend) {
      plan.warnings.push(`Retaining unmanaged directory without valid ${backend} build.json: ${relative(repoRoot, app)}`)
    } else {
      let hasProtected = false
      for (const rel of readdirSync(app, { recursive: true })) {
        const full = join(app, rel)
        if (lstatSync(full).isSymbolicLink()) {
          throw Error('Refusing symbolic link inside app directory: ' + relative(repoRoot, full))
        }
        if (isProtectedUserFile(rel)) {
          hasProtected = true
          plan.warnings.push(`Preserve user data inside app directory: ${relative(repoRoot, full)}`)
        }
      }
      if (!hasProtected) {
        plan.items.push({ path: app, kind: 'dir', bytes: sizeOfPath(app), pruneStop: resolve(repoRoot, 'dist') })
      }
    }
  }

  for (const f of MANAGED_SERVER_ROOT_FILES) {
    const full = join(dir, f)
    if (existsSync(full)) {
      assertSafeManagedPath(repoRoot, full)
      if (lstatSync(full).isFile()) {
        plan.items.push({ path: full, kind: 'file', bytes: sizeOfPath(full), pruneStop: resolve(repoRoot, 'dist') })
      }
    }
  }

  const allowedRootEntries = new Set([
    'app', 'config', 'data', 'backups', 'logs',
    ...MANAGED_SERVER_ROOT_FILES.filter(f => !f.includes('/')),
  ])
  for (const entry of readdirSync(dir)) {
    if (!allowedRootEntries.has(entry)) {
      plan.warnings.push(`Retaining unmanaged file in ${relative(repoRoot, dir)}: ${entry}`)
    }
  }
  const cfgDir = join(dir, 'config')
  if (existsSync(cfgDir) && !lstatSync(cfgDir).isSymbolicLink() && lstatSync(cfgDir).isDirectory()) {
    for (const entry of readdirSync(cfgDir)) {
      if (entry !== 'wallet.env.example' && entry !== 'wallet.env') {
        plan.warnings.push(`Retaining unmanaged config file: ${relative(repoRoot, join(cfgDir, entry))}`)
      }
    }
  }
}

function planStandaloneDistClean(outDir, repoRoot, plan) {
  const dir = assertSafeManagedPath(repoRoot, outDir)
  if (!existsSync(dir)) return
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    assertSafeManagedPath(repoRoot, full)
    if (entry === 'index.html' && lstatSync(full).isFile()) {
      const content = readFileSync(full, 'utf8')
      if (content.includes('data-wallet-standalone') || content.includes('<title>财富钱包</title>')) {
        plan.items.push({ path: full, kind: 'file', bytes: sizeOfPath(full), pruneStop: resolve(repoRoot, 'dist') })
      } else {
        plan.warnings.push(`Retaining unrecognized index.html: ${relative(repoRoot, full)}`)
      }
    } else if (entry === MANAGED_MARKER && lstatSync(full).isFile()) {
      plan.items.push({ path: full, kind: 'file', bytes: sizeOfPath(full), pruneStop: resolve(repoRoot, 'dist') })
    } else {
      plan.warnings.push(`Retaining unmanaged file in standalone output: ${relative(repoRoot, full)}`)
    }
  }
}

function planAndroidDistClean(repoRoot, plan) {
  const dir = assertSafeManagedPath(repoRoot, resolve(repoRoot, 'dist/android'))
  if (existsSync(dir)) {
    const allowed = new Set(MANAGED_ANDROID_DIST_FILES)
    for (const entry of readdirSync(dir)) {
      const full = join(dir, entry)
      assertSafeManagedPath(repoRoot, full)
      if (allowed.has(entry) && lstatSync(full).isFile()) {
        plan.items.push({ path: full, kind: 'file', bytes: sizeOfPath(full), pruneStop: resolve(repoRoot, 'dist') })
      } else {
        plan.warnings.push(`Retaining unmanaged file in dist/android: ${relative(repoRoot, full)}`)
      }
    }
  }
  const capDist = assertSafeManagedPath(repoRoot, resolve(repoRoot, 'frontend/dist-android'))
  if (existsSync(capDist)) {
    let hasProtected = false
    for (const rel of readdirSync(capDist, { recursive: true })) {
      const full = join(capDist, rel)
      if (lstatSync(full).isSymbolicLink()) {
        throw Error('Refusing symbolic link in frontend/dist-android: ' + rel)
      }
      if (isProtectedUserFile(rel)) {
        hasProtected = true
        plan.warnings.push(`Retaining protected user file in frontend/dist-android: ${rel}`)
      }
    }
    if (!hasProtected && (existsSync(join(capDist, MANAGED_MARKER)) || existsSync(join(capDist, 'index.html')))) {
      plan.items.push({ path: capDist, kind: 'dir', bytes: sizeOfPath(capDist), pruneStop: resolve(repoRoot, 'frontend') })
    }
  }
}

function planDistTempClean(repoRoot, plan) {
  const distDir = resolve(repoRoot, 'dist')
  if (!existsSync(distDir)) return
  assertSafeManagedPath(repoRoot, distDir)
  for (const entry of readdirSync(distDir)) {
    const full = join(distDir, entry)
    assertSafeManagedPath(repoRoot, full)
    if (entry === '.tmp' || /^(?:stage|clean)-/.test(entry)) {
      let hasProtected = false
      if (lstatSync(full).isDirectory()) {
        for (const rel of readdirSync(full, { recursive: true })) {
          const item = join(full, rel)
          if (lstatSync(item).isSymbolicLink()) {
            throw Error('Refusing symbolic link in temp build dir: ' + relative(repoRoot, item))
          }
          if (isProtectedUserFile(rel)) {
            hasProtected = true
            plan.warnings.push(`Retaining protected file in temp dir: ${relative(repoRoot, item)}`)
          }
        }
      }
      if (!hasProtected) {
        plan.items.push({ path: full, kind: lstatSync(full).isDirectory() ? 'dir' : 'file', bytes: sizeOfPath(full), pruneStop: distDir })
      }
    } else if (!['runtime-node', 'runtime-python', 'standalone', 'android'].includes(entry)) {
      plan.warnings.push(`Retaining unmanaged entry in dist: dist/${entry}`)
    }
  }
}

function planReleaseClean(targetVersion, filterFn, repoRoot, plan) {
  const ver = parseSemver(targetVersion).version
  const releaseRoot = resolve(repoRoot, 'release')
  if (!existsSync(releaseRoot)) return
  assertSafeManagedPath(repoRoot, releaseRoot)

  const verDir = assertSafeManagedPath(repoRoot, join(releaseRoot, ver))
  if (!existsSync(verDir)) return

  const manifestPath = join(verDir, 'manifest.json')
  const manifestPaths = new Set()
  if (existsSync(manifestPath) && !lstatSync(manifestPath).isSymbolicLink()) {
    try {
      const m = json(manifestPath)
      for (const a of m.artifacts || []) {
        if (a && typeof a.relativePath === 'string') manifestPaths.add(a.relativePath.replaceAll('\\', '/'))
      }
    } catch {
      plan.warnings.push(`Malformed manifest.json in release/${ver}; using strict filename pattern matching`)
    }
  }

  const candidateRels = []
  for (const rel of readdirSync(verDir, { recursive: true })) {
    const full = join(verDir, rel)
    assertSafeManagedPath(repoRoot, full)
    if (lstatSync(full).isDirectory()) continue
    const norm = rel.replaceAll('\\', '/')
    if (isProtectedUserFile(norm)) {
      plan.warnings.push(`Retaining protected file in release/${ver}: ${norm}`)
      continue
    }
    const isManaged = MANAGED_RELEASE_PATH_RE.test(norm) || (manifestPaths.has(norm) && !norm.startsWith('..'))
    if (!isManaged) {
      plan.warnings.push(`Retaining unmanaged file in release/${ver}: ${norm}`)
      continue
    }
    if (norm === 'manifest.json' || norm === 'SHA256SUMS') continue
    if (filterFn(norm)) {
      candidateRels.push(norm)
      plan.items.push({ path: full, kind: 'file', bytes: sizeOfPath(full), pruneStop: releaseRoot, releaseRel: norm })
    }
  }

  // If cleaning all artifacts of this version (filterFn matches everything) or no managed deliverables remain, also clean manifest.json & SHA256SUMS
  const allManagedDeliverables = readdirSync(verDir, { recursive: true })
    .map(r => r.replaceAll('\\', '/'))
    .filter(norm => {
      const full = join(verDir, norm)
      return lstatSync(full).isFile() && !isProtectedUserFile(norm) &&
        MANAGED_RELEASE_PATH_RE.test(norm) && norm !== 'manifest.json' && norm !== 'SHA256SUMS'
    })
  const removingAllDeliverables = allManagedDeliverables.every(norm => candidateRels.includes(norm))

  if (removingAllDeliverables) {
    for (const meta of ['manifest.json', 'SHA256SUMS']) {
      const full = join(verDir, meta)
      if (existsSync(full) && lstatSync(full).isFile()) {
        plan.items.push({ path: full, kind: 'file', bytes: sizeOfPath(full), pruneStop: releaseRoot })
      }
    }
  } else if (candidateRels.length > 0) {
    plan.metadataUpdates.push({ verDir, removePaths: candidateRels })
  }
}

export function clean(cfg, {
  mode = 'target',
  version = null,
  dryRun = false,
  includeReleaseInTarget = true,
  repoRoot = root,
} = {}) {
  if (!['target', 'build', 'release', 'all'].includes(mode)) {
    throw Error('Invalid clean mode: ' + mode)
  }
  if (version !== null && version !== undefined) {
    if (mode !== 'release') throw Error('--version can only be used with clean --release')
    if (!isValidSemver(version)) throw Error('Invalid Semantic Version for --version: ' + version)
  }

  const currentVersion = readVersion(repoRoot)
  const targetVersion = version ? parseSemver(version).version : currentVersion
  const plan = { items: [], warnings: [], metadataUpdates: [] }

  if (mode === 'target') {
    if (cfg.local) {
      planStandaloneDistClean(cfg.outDir, repoRoot, plan)
      if (includeReleaseInTarget) {
        planReleaseClean(currentVersion, norm => norm.startsWith('standalone/'), repoRoot, plan)
      }
    } else if (cfg.android) {
      planAndroidDistClean(repoRoot, plan)
      if (includeReleaseInTarget) {
        planReleaseClean(currentVersion, norm => norm.startsWith('android/'), repoRoot, plan)
      }
    } else {
      planServerDistClean(cfg.backend, repoRoot, plan)
      if (includeReleaseInTarget) {
        const plat = platformName()
        const prefix = `${plat}/${PROJECT_NAME}-${currentVersion}-server-${cfg.backend}-${plat}-`
        planReleaseClean(currentVersion, norm => norm.startsWith(prefix), repoRoot, plan)
      }
    }
  } else if (mode === 'build' || mode === 'all') {
    planServerDistClean('node', repoRoot, plan)
    planServerDistClean('python', repoRoot, plan)
    planStandaloneDistClean(resolve(repoRoot, 'dist/standalone'), repoRoot, plan)
    if (cfg?.local && resolve(cfg.outDir) !== resolve(repoRoot, 'dist/standalone')) {
      planStandaloneDistClean(cfg.outDir, repoRoot, plan)
    }
    planAndroidDistClean(repoRoot, plan)
    planDistTempClean(repoRoot, plan)
    if (mode === 'all') {
      planReleaseClean(currentVersion, () => true, repoRoot, plan)
    }
  } else if (mode === 'release') {
    planReleaseClean(targetVersion, () => true, repoRoot, plan)
  }

  // Deduplicate planned paths
  const seen = new Set()
  plan.items = plan.items.filter(item => {
    if (seen.has(item.path)) return false
    seen.add(item.path)
    return true
  })

  for (const warn of plan.warnings) {
    console.error('WARN: ' + warn)
  }

  const totalBytes = plan.items.reduce((acc, item) => acc + item.bytes, 0)
  if (dryRun) {
    if (plan.items.length === 0) {
      console.log('[DRY-RUN] Nothing to clean.')
    } else {
      for (const item of plan.items) {
        console.log(`[DRY-RUN] Would remove ${item.kind}: ${relative(repoRoot, item.path).replaceAll('\\', '/')} (${formatBytes(item.bytes)})`)
      }
      console.log(`[DRY-RUN] Total items: ${plan.items.length}, estimated space freed: ${formatBytes(totalBytes)} (${totalBytes} bytes)`)
    }
    return { dryRun: true, removedCount: 0, plannedCount: plan.items.length, totalBytes, warnings: plan.warnings }
  }

  for (const item of plan.items) {
    if (!existsSync(item.path)) continue
    assertSafeManagedPath(repoRoot, item.path)
    if (item.kind === 'dir' && basename(item.path) === 'app') {
      const stage = makeStageDir('clean', repoRoot)
      try {
        renameWithRetry(item.path, join(stage, 'app'))
      } finally {
        rmSync(stage, { recursive: true, force: true, maxRetries: 4 })
      }
    } else {
      rmSync(item.path, { recursive: item.kind === 'dir', force: true, maxRetries: 4 })
    }
    pruneEmptyDir(dirname(item.path), item.pruneStop)
  }

  for (const upd of plan.metadataUpdates) {
    updateReleaseMetadata(upd.verDir, [], { removePaths: upd.removePaths })
    pruneEmptyDir(upd.verDir, resolve(repoRoot, 'release'))
  }

  for (const topDir of [resolve(repoRoot, 'dist/.tmp'), resolve(repoRoot, 'dist'), resolve(repoRoot, 'release')]) {
    if (existsSync(topDir) && !lstatSync(topDir).isSymbolicLink() && lstatSync(topDir).isDirectory() && readdirSync(topDir).length === 0) {
      rmdirSync(topDir)
    }
  }

  if (plan.items.length > 0) {
    console.log(`Cleaned ${plan.items.length} managed item(s), freed ${formatBytes(totalBytes)}.`)
  }
  return { dryRun: false, removedCount: plan.items.length, plannedCount: plan.items.length, totalBytes, warnings: plan.warnings }
}
