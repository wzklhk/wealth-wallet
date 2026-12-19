import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import {
  copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync,
  realpathSync, renameSync, rmSync, rmdirSync, symlinkSync, unlinkSync, writeFileSync,
} from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import {
  assertSafeManagedPath, clean, commitFiles, makeArtifactRecord,
  platformName, updateReleaseMetadata,
} from './delivery.mjs'
import {
  assembleReleaseFromDownloads, expectedReleaseTargets, verifyReleaseDirectory,
} from './release-verify.mjs'
import { checkVersionConsistency, syncVersion } from './version.mjs'

const win = process.platform === 'win32'
const plat = platformName()
const { zipSync } = createRequire(resolve('frontend/package.json'))('fflate')

function fixture(t) {
  const repo = mkdtempSync(join(tmpdir(), 'wallet-delivery-'))
  t.after(() => rmSync(repo, { recursive: true, force: true, maxRetries: 4 }))
  for (const dir of ['frontend', 'backend/node', 'backend/python', 'scripts', 'shared/domain', 'shared/contracts']) {
    mkdirSync(join(repo, dir), { recursive: true })
  }
  for (const file of [
    'VERSION', 'frontend/mode.mjs', 'frontend/package.json', 'scripts/version.mjs',
    'scripts/delivery.mjs', 'scripts/release-verify.mjs', 'scripts/android.mjs',
    'scripts/run.mjs', 'scripts/run-args.mjs', 'shared/domain/currencies.json',
    'backend/node/package.json', 'backend/python/pyproject.toml', 'shared/contracts/openapi.json',
  ]) {
    copyFileSync(resolve(file), join(repo, file))
  }
  const ver = readFileSync(join(repo, 'VERSION'), 'utf8').trim()
  const minimalLock = JSON.stringify({ version: ver, packages: { '': { version: ver } } })
  writeFileSync(join(repo, 'frontend/package-lock.json'), minimalLock)
  writeFileSync(join(repo, 'backend/node/package-lock.json'), minimalLock)
  function run(...args) {
    return spawnSync(process.execPath, [join(repo, 'scripts/run.mjs'), ...args], {
      cwd: tmpdir(),
      encoding: 'utf8',
      env: { PATH: '', SystemRoot: process.env.SystemRoot, ComSpec: process.env.ComSpec, AUTO_OPEN_BROWSER: 'false' },
    })
  }
  return { repo, run }
}

function seedReleaseVersion(repo, version, gitCommit = 'a'.repeat(64)) {
  const vDir = join(repo, 'release', version)
  const git = { gitCommit, gitBranch: 'main', gitDirty: false }
  const buildTime = '2026-12-19T00:00:00.000Z'
  const records = []

  const nodeRel = `${plat}/wealth-wallet-${version}-server-node-${plat}-${process.arch}-runtime.${win ? 'zip' : 'tar.gz'}`
  const pyRel = `${plat}/wealth-wallet-${version}-server-python-${plat}-${process.arch}-runtime.${win ? 'zip' : 'tar.gz'}`
  const stZipRel = `standalone/wealth-wallet-${version}-standalone.zip`
  const stHtmlRel = 'standalone/wealth-wallet.html'
  const apkRel = `android/wealth-wallet-${version}-android.apk`

  const htmlContent = '<!doctype html><html data-wallet-standalone><head><style>body{}</style></head><body><script>1</script></body></html>'
  const zipBytes = zipSync({ 'index.html': Buffer.from(htmlContent, 'utf8') })

  for (const [rel, content] of [
    [nodeRel, 'node-archive-' + version],
    [pyRel, 'python-archive-' + version],
    [stZipRel, zipBytes],
    [stHtmlRel, htmlContent],
    [apkRel, 'apk-binary-' + version],
  ]) {
    const abs = join(vDir, rel)
    mkdirSync(dirname(abs), { recursive: true })
    writeFileSync(abs, content)
  }

  records.push(
    makeArtifactRecord({
      version, git, buildTime, platform: plat, architecture: process.arch,
      backend: 'node', runtimeVersion: '24.11.1', packageType: 'runtime',
      relativePath: nodeRel, absPath: join(vDir, nodeRel),
    }),
    makeArtifactRecord({
      version, git, buildTime, platform: plat, architecture: process.arch,
      backend: 'python', runtimeVersion: '3.12.4', packageType: 'runtime',
      relativePath: pyRel, absPath: join(vDir, pyRel),
    }),
    makeArtifactRecord({
      version, git, buildTime, platform: 'web', architecture: 'any',
      backend: 'standalone', runtimeVersion: 'browser', packageType: 'standalone-zip',
      relativePath: stZipRel, absPath: join(vDir, stZipRel),
    }),
    makeArtifactRecord({
      version, git, buildTime, platform: 'web', architecture: 'any',
      backend: 'standalone', runtimeVersion: 'browser', packageType: 'standalone-html',
      relativePath: stHtmlRel, absPath: join(vDir, stHtmlRel),
    }),
    makeArtifactRecord({
      version, git, buildTime, platform: 'android', architecture: 'universal',
      backend: 'android', runtimeVersion: 'android-33+', packageType: 'apk',
      relativePath: apkRel, absPath: join(vDir, apkRel),
    }),
  )
  updateReleaseMetadata(vDir, records)
  return { vDir, nodeRel, pyRel, stZipRel, stHtmlRel, apkRel }
}

test('start without build fails before dependency preparation for each target', t => {
  const { repo, run } = fixture(t)
  for (const mode of ['APP_MODE=standalone', 'BACKEND_TYPE=node', 'BACKEND_TYPE=python']) {
    const result = run('start', mode)
    assert.equal(result.status, 1)
    assert.match(result.stderr, /Run build first/)
  }
  for (const file of ['dist', '.venv', '.env', 'frontend/node_modules']) {
    assert.ok(!existsSync(join(repo, file)))
  }
})

test('release ignores standalone .env restriction and pre-flights Android signing requirements early', t => {
  const { repo, run } = fixture(t)
  writeFileSync(join(repo, '.env'), 'APP_MODE=standalone\nSTANDALONE_STORAGE=file\n')
  // Default release includes Android on current OS and must pre-flight fail fast when signing secrets are missing
  const res = run('release')
  assert.equal(res.status, 1)
  assert.match(res.stderr, /ANDROID_KEYSTORE_PATH|--skip-android/)
  // Directional --target android also fails fast with clear signing instructions
  const resTarget = run('release', '--target', 'android')
  assert.equal(resTarget.status, 1)
  assert.match(resTarget.stderr, /ANDROID_KEYSTORE_PATH/)
})

test('clean retains persistent state, user configs, signing keys, unknown files, and historical versions', t => {
  const { repo, run } = fixture(t)
  const dir = join(repo, 'dist/runtime-node')
  for (const sub of ['app', 'data', 'config', 'logs', 'backups']) mkdirSync(join(dir, sub), { recursive: true })
  for (const rootProtected of ['data', 'backups']) mkdirSync(join(repo, rootProtected), { recursive: true })

  writeFileSync(join(repo, '.env'), 'APP_MODE=server\nBACKEND_TYPE=node\n')
  writeFileSync(join(repo, 'data/wealth_wallet.db'), 'prod-db')
  writeFileSync(join(repo, 'backups/backup-1.db'), 'prod-backup')

  const keepInRuntime = ['config/wallet.env', 'config/custom.conf', 'data/wallet.db', 'backups/old.db', 'logs/service.log', 'notes.txt']
  for (const name of keepInRuntime) writeFileSync(join(dir, name), 'keep')
  for (const managed of ['VERSION', 'README.md', 'LICENSE', 'THIRD-PARTY.txt', 'config/wallet.env.example']) {
    writeFileSync(join(dir, managed), 'managed')
  }
  writeFileSync(join(dir, 'app/build.json'), JSON.stringify({ backend: 'node' }))
  writeFileSync(join(dir, 'app/user.db'), 'keep-db-in-app')

  // Protected user database inside app/ must NEVER be deleted; warning is emitted
  const warnRes = run('clean', 'BACKEND_TYPE=node')
  assert.match(warnRes.stderr, /Preserve user data/)
  assert.equal(readFileSync(join(dir, 'app/user.db'), 'utf8'), 'keep-db-in-app')

  // Move user.db out of app/ into data/; now app/ can be cleaned while all user files remain
  renameSync(join(dir, 'app/user.db'), join(dir, 'data/user.db'))

  // Seed standalone, android (with a keystore & unknown file), current release 0.1.0, and historical release 0.0.9
  mkdirSync(join(repo, 'dist/standalone'), { recursive: true })
  writeFileSync(join(repo, 'dist/standalone/index.html'), '<html data-wallet-standalone></html>')
  writeFileSync(join(repo, 'dist/standalone/personal-budget.xlsx'), 'keep-xlsx')

  mkdirSync(join(repo, 'dist/android'), { recursive: true })
  writeFileSync(join(repo, 'dist/android/wealth-wallet-debug.apk'), 'managed-apk')
  writeFileSync(join(repo, 'dist/android/release-signing.jks'), 'keep-keystore')

  const currentRel = seedReleaseVersion(repo, '0.1.0')
  writeFileSync(join(currentRel.vDir, 'release-notes-user.txt'), 'keep-user-note')
  const oldRel = seedReleaseVersion(repo, '0.0.9')

  // 1. --dry-run must NOT modify or delete any file
  const dry = run('clean', '--all', '--dry-run')
  assert.equal(dry.status, 0, dry.stderr)
  assert.match(dry.stdout, /\[DRY-RUN\]/)
  assert.ok(existsSync(join(dir, 'app/build.json')))
  assert.ok(existsSync(join(repo, 'dist/standalone/index.html')))
  assert.ok(existsSync(join(currentRel.vDir, currentRel.nodeRel)))

  // 2. Target-only clean (APP_MODE=server BACKEND_TYPE=node) removes ONLY node dist & node 0.1.0 release archive
  const targetClean = run('clean', 'APP_MODE=server', 'BACKEND_TYPE=node')
  assert.equal(targetClean.status, 0, targetClean.stderr)
  assert.ok(!existsSync(join(dir, 'app')))
  assert.ok(!existsSync(join(currentRel.vDir, currentRel.nodeRel)))
  // Python, Standalone, Android 0.1.0 artifacts and manifest.json remain valid!
  assert.ok(existsSync(join(currentRel.vDir, currentRel.pyRel)))
  assert.ok(existsSync(join(currentRel.vDir, currentRel.stZipRel)))
  assert.ok(existsSync(join(currentRel.vDir, currentRel.apkRel)))
  verifyReleaseDirectory(currentRel.vDir, { expectedVersion: '0.1.0' })

  for (const name of keepInRuntime) assert.equal(readFileSync(join(dir, name), 'utf8'), 'keep')

  // 3. clean --build removes dist build outputs (standalone index.html, debug.apk) but keeps 0.1.0 release & protected files
  const buildClean = run('clean', '--build')
  assert.equal(buildClean.status, 0, buildClean.stderr)
  assert.ok(!existsSync(join(repo, 'dist/standalone/index.html')))
  assert.ok(!existsSync(join(repo, 'dist/android/wealth-wallet-debug.apk')))
  assert.equal(readFileSync(join(repo, 'dist/standalone/personal-budget.xlsx'), 'utf8'), 'keep-xlsx')
  assert.equal(readFileSync(join(repo, 'dist/android/release-signing.jks'), 'utf8'), 'keep-keystore')
  assert.ok(existsSync(join(currentRel.vDir, currentRel.pyRel)))

  // 4. clean --all cleans current version 0.1.0 release artifacts while retaining historical 0.0.9 & user notes
  const allClean = run('clean', '--all')
  assert.equal(allClean.status, 0, allClean.stderr)
  assert.ok(!existsSync(join(currentRel.vDir, currentRel.pyRel)))
  assert.ok(!existsSync(join(currentRel.vDir, 'manifest.json')))
  assert.equal(readFileSync(join(currentRel.vDir, 'release-notes-user.txt'), 'utf8'), 'keep-user-note')
  // Historical 0.0.9 is untouched!
  assert.ok(existsSync(join(oldRel.vDir, oldRel.nodeRel)))
  verifyReleaseDirectory(oldRel.vDir, { expectedVersion: '0.0.9' })
  // Root user data & .env untouched!
  assert.equal(readFileSync(join(repo, 'data/wealth_wallet.db'), 'utf8'), 'prod-db')
  assert.equal(readFileSync(join(repo, 'backups/backup-1.db'), 'utf8'), 'prod-backup')
  assert.ok(existsSync(join(repo, '.env')))

  // 5. Explicit clean --release --version 0.0.9 cleans historical version 0.0.9
  const verClean = run('clean', '--release', '--version', '0.0.9')
  assert.equal(verClean.status, 0, verClean.stderr)
  assert.ok(!existsSync(oldRel.vDir))

  // 6. Repeated clean calls are idempotent and exit 0
  assert.equal(run('clean', '--all').status, 0)
  assert.equal(run('clean', '--build').status, 0)
  assert.equal(run('clean', '--release').status, 0)
})

test('clean blocks path traversal, root deletion, overlapping data paths, symlinks, and Windows junctions', t => {
  const { repo } = fixture(t)
  const outside = mkdtempSync(join(tmpdir(), 'wallet-outside-'))
  t.after(() => rmSync(outside, { recursive: true, force: true }))
  writeFileSync(join(outside, 'precious.txt'), 'must-survive')

  // Reject empty, root, traversal, absolute outside, and protected top-level paths
  for (const bad of ['', '.', '..', '../outside', outside, 'data', 'data/sub', 'backups', '.git', '.venv', 'backend/node', 'frontend/src', '.env']) {
    assert.throws(() => assertSafeManagedPath(repo, bad))
  }
  // Overlap with custom BACKUP_DIR or ANDROID_KEYSTORE_PATH
  assert.throws(() => assertSafeManagedPath(repo, 'dist/custom-backups', ['dist/custom-backups']))

  // Test symbolic link / Windows junction escape protection inside dist/
  mkdirSync(join(repo, 'dist'), { recursive: true })
  const linkPath = join(repo, 'dist/runtime-node')
  let realLinkCreated = false
  try {
    symlinkSync(outside, linkPath, win ? 'junction' : 'dir')
    realLinkCreated = true
  } catch (err) {
    if (err?.code !== 'EPERM') throw err
  }
  if (realLinkCreated) {
    assert.throws(
      () => clean({ backend: 'node', local: false, android: false }, { mode: 'target', repoRoot: repo }),
      /symbolic link|junction|outside/i
    )
    if (win) rmdirSync(linkPath)
    else unlinkSync(linkPath)
  }

  // Always verify both reparse-point (isSymbolicLink) and realpath escape checks deterministically
  mkdirSync(linkPath, { recursive: true })
  assert.throws(
    () => assertSafeManagedPath(repo, 'dist/runtime-node/app', [], {
      lstatSync: (p, opts) => p === linkPath ? { isSymbolicLink: () => true } : lstatSync(p, opts),
      realpathSync,
    }),
    /symbolic link or Windows junction/
  )
  assert.throws(
    () => assertSafeManagedPath(repo, 'dist/runtime-node/app', [], {
      lstatSync,
      realpathSync: p => p === linkPath ? outside : realpathSync(p),
    }),
    /resolving outside repository root/
  )
  assert.equal(readFileSync(join(outside, 'precious.txt'), 'utf8'), 'must-survive')
})

test('failed mid-batch replacement rolls back and preserves previous working release packages', t => {
  const { repo } = fixture(t)
  const seeded = seedReleaseVersion(repo, '0.1.0')
  const fileA = join(seeded.vDir, seeded.stZipRel)
  const fileB = join(seeded.vDir, seeded.stHtmlRel)
  const origA = readFileSync(fileA)
  const origB = readFileSync(fileB)

  const stage = join(repo, 'dist/.tmp/rollback-test')
  mkdirSync(stage, { recursive: true })
  const stagedA = join(stage, 'new-standalone.zip')
  writeFileSync(stagedA, 'replacement-A-bytes')
  const missingStagedB = join(stage, 'does-not-exist.html')

  assert.throws(() => commitFiles([
    { staged: stagedA, dest: fileA },
    { staged: missingStagedB, dest: fileB },
  ], join(stage, 'backup'), repo), /Missing staged artifact/)

  // Both fileA and fileB must be intact with their exact original bytes, and release verification still passes!
  assert.ok(readFileSync(fileA).equals(origA))
  assert.ok(readFileSync(fileB).equals(origB))
  verifyReleaseDirectory(seeded.vDir, { expectedVersion: '0.1.0' })
})

test('manifest merging, 11-target formal release completeness, and version synchronization', t => {
  const temp = mkdtempSync(join(tmpdir(), 'wallet-assemble-'))
  t.after(() => rmSync(temp, { recursive: true, force: true }))

  const version = '0.2.0-rc.1'
  const commit = 'b'.repeat(64)
  const git = { gitCommit: commit, gitBranch: 'main', gitDirty: false }
  const buildTime = '2026-12-19T01:00:00.000Z'
  const html = '<!doctype html><html data-wallet-standalone><head><style>a{}</style></head><body><script>1</script></body></html>'
  const zipBytes = zipSync({ 'index.html': Buffer.from(html, 'utf8') })

  const jobsDir = join(temp, 'jobs')
  const targets = expectedReleaseTargets(version, 'x64')
  // Split across 6 simulated CI job artifact folders
  targets.forEach((item, idx) => {
    const jobFolder = join(jobsDir, 'job-' + idx)
    const abs = join(jobFolder, item.relativePath)
    mkdirSync(dirname(abs), { recursive: true })
    const content = item.targetKey.endsWith('standalone-zip')
      ? zipBytes
      : item.targetKey.endsWith('standalone-html')
        ? html
        : `payload-${item.targetKey}`
    writeFileSync(abs, content)
    const [platform, architecture, backend, packageType] = item.targetKey.split(':')
    const rec = makeArtifactRecord({
      version, git, buildTime, platform, architecture, backend,
      runtimeVersion: '24.11.1', packageType, relativePath: item.relativePath, absPath: abs,
    })
    updateReleaseMetadata(jobFolder, [rec])
  })

  const assembledDir = join(temp, 'release', version)
  const flatDir = join(temp, 'flat-upload')
  const res = assembleReleaseFromDownloads({
    inputDir: jobsDir,
    versionDir: assembledDir,
    flatUploadDir: flatDir,
    expectedVersion: version,
    expectedCommit: commit,
    requireAllTargets: true,
    requireCleanGit: true,
  })
  assert.equal(res.artifactCount, 11)
  assert.ok(existsSync(join(flatDir, 'manifest.json')))
  assert.ok(existsSync(join(flatDir, 'SHA256SUMS')))
  assert.ok(existsSync(join(flatDir, 'wealth-wallet.html')))

  // Missing a required target must fail requireAllTargets
  rmSync(join(assembledDir, `android/wealth-wallet-${version}-android.apk`))
  assert.throws(() => verifyReleaseDirectory(assembledDir, { expectedVersion: version, requireAllTargets: true }))

  // Test version consistency & syncVersion in isolated copy
  const vRepo = join(temp, 'vrepo')
  for (const d of ['frontend', 'backend/node', 'backend/python', 'shared/contracts']) {
    mkdirSync(join(vRepo, d), { recursive: true })
  }
  for (const f of [
    'VERSION', 'frontend/package.json', 'frontend/package-lock.json',
    'backend/node/package.json', 'backend/node/package-lock.json',
    'backend/python/pyproject.toml', 'shared/contracts/openapi.json',
  ]) {
    copyFileSync(resolve(f), join(vRepo, f))
  }
  checkVersionConsistency(vRepo, { tag: 'v0.1.0' })
  assert.throws(() => checkVersionConsistency(vRepo, { tag: 'v0.2.0' }), /does not match VERSION/)
  syncVersion('1.0.0-rc.1', vRepo)
  const synced = checkVersionConsistency(vRepo, { tag: 'v1.0.0-rc.1' })
  assert.equal(synced.version, '1.0.0-rc.1')
  assert.equal(synced.isPrerelease, true)
})
