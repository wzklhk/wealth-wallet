import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { basename, dirname, join, resolve } from 'node:path'
import { root } from '../frontend/mode.mjs'
import { PROJECT_NAME, makeArtifactRecord, sha256File, updateReleaseMetadata } from './delivery.mjs'
import { parseSemver, readVersion } from './version.mjs'

const REQUIRED_MANIFEST_FIELDS = [
  'projectName', 'version', 'gitCommit', 'gitBranch', 'gitDirty', 'buildTime',
  'platform', 'architecture', 'backend', 'runtimeVersion', 'packageType',
  'fileName', 'fileSize', 'sha256', 'buildStatus',
]

export function expectedReleaseTargets(version, arch = 'x64') {
  const prefix = `${PROJECT_NAME}-${version}`
  return [
    { targetKey: `windows:${arch}:node:runtime`, relativePath: `windows/${prefix}-server-node-windows-${arch}-runtime.zip`, fileName: `${prefix}-server-node-windows-${arch}-runtime.zip` },
    { targetKey: `windows:${arch}:node:self-contained`, relativePath: `windows/${prefix}-server-node-windows-${arch}-self-contained.zip`, fileName: `${prefix}-server-node-windows-${arch}-self-contained.zip` },
    { targetKey: `windows:${arch}:python:runtime`, relativePath: `windows/${prefix}-server-python-windows-${arch}-runtime.zip`, fileName: `${prefix}-server-python-windows-${arch}-runtime.zip` },
    { targetKey: `windows:${arch}:python:self-contained`, relativePath: `windows/${prefix}-server-python-windows-${arch}-self-contained.zip`, fileName: `${prefix}-server-python-windows-${arch}-self-contained.zip` },
    { targetKey: `linux:${arch}:node:runtime`, relativePath: `linux/${prefix}-server-node-linux-${arch}-runtime.tar.gz`, fileName: `${prefix}-server-node-linux-${arch}-runtime.tar.gz` },
    { targetKey: `linux:${arch}:node:self-contained`, relativePath: `linux/${prefix}-server-node-linux-${arch}-self-contained.tar.gz`, fileName: `${prefix}-server-node-linux-${arch}-self-contained.tar.gz` },
    { targetKey: `linux:${arch}:python:runtime`, relativePath: `linux/${prefix}-server-python-linux-${arch}-runtime.tar.gz`, fileName: `${prefix}-server-python-linux-${arch}-runtime.tar.gz` },
    { targetKey: `linux:${arch}:python:self-contained`, relativePath: `linux/${prefix}-server-python-linux-${arch}-self-contained.tar.gz`, fileName: `${prefix}-server-python-linux-${arch}-self-contained.tar.gz` },
    { targetKey: 'web:any:standalone:standalone-zip', relativePath: `standalone/${prefix}-standalone.zip`, fileName: `${prefix}-standalone.zip` },
    { targetKey: 'android:universal:android:apk', relativePath: `android/${prefix}-android.apk`, fileName: `${prefix}-android.apk` },
    { targetKey: 'web:any:standalone:standalone-html', relativePath: 'standalone/wealth-wallet.html', fileName: 'wealth-wallet.html' },
  ]
}

export function verifySumsFile(baseDir) {
  const sumsPath = join(baseDir, 'SHA256SUMS')
  if (!existsSync(sumsPath)) throw Error('Missing SHA256SUMS in ' + baseDir)
  const raw = readFileSync(sumsPath, 'utf8').trim()
  if (!raw) throw Error('Empty SHA256SUMS in ' + baseDir)
  const entries = new Map()
  for (const line of raw.split('\n')) {
    const match = /^([0-9a-f]{64})  (.+)$/.exec(line)
    if (!match) throw Error('Invalid SHA256SUMS format line: ' + line)
    const [, expectedHash, relPath] = match
    if (relPath === 'manifest.json' || relPath === 'SHA256SUMS') {
      throw Error('Circular metadata entry in SHA256SUMS: ' + relPath)
    }
    if (entries.has(relPath)) throw Error('Duplicate path in SHA256SUMS: ' + relPath)
    const full = join(baseDir, relPath)
    if (!existsSync(full) || !lstatSync(full).isFile()) throw Error('Missing file referenced by SHA256SUMS: ' + relPath)
    const actualHash = sha256File(full)
    if (actualHash !== expectedHash) {
      throw Error(`SHA256 mismatch for ${relPath}: expected ${expectedHash}, actual ${actualHash}`)
    }
    entries.set(relPath, expectedHash)
  }
  return entries
}

export function verifyReleaseDirectory(versionDir, {
  expectedVersion = null,
  expectedCommit = null,
  requireAllTargets = false,
  requireCleanGit = false,
  arch = 'x64',
} = {}) {
  const manifestPath = join(versionDir, 'manifest.json')
  if (!existsSync(manifestPath)) throw Error('Missing manifest.json in ' + versionDir)
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
  if (!Array.isArray(manifest.artifacts) || manifest.artifacts.length === 0) {
    throw Error('manifest.json contains no artifacts')
  }

  const version = expectedVersion ? parseSemver(expectedVersion).version : parseSemver(manifest.version).version
  if (manifest.version !== version) {
    throw Error(`Manifest top-level version (${manifest.version}) does not match expected version (${version})`)
  }

  const sumsMap = verifySumsFile(versionDir)
  const seenKeys = new Set()
  const seenPaths = new Set()
  const seenFileNames = new Set()
  let commonCommit = expectedCommit || null

  for (const record of manifest.artifacts) {
    for (const field of REQUIRED_MANIFEST_FIELDS) {
      if (!(field in record) || record[field] === undefined || record[field] === null) {
        throw Error(`Artifact ${record.fileName || '(unknown)'} missing required manifest field: ${field}`)
      }
    }
    if (record.projectName !== PROJECT_NAME) {
      throw Error(`Unexpected projectName in manifest: ${record.projectName}`)
    }
    if (record.version !== version) {
      throw Error(`Artifact ${record.fileName} version (${record.version}) does not match ${version}`)
    }
    if (record.buildStatus !== 'success') {
      throw Error(`Artifact ${record.fileName} does not have buildStatus=success (${record.buildStatus})`)
    }
    if (requireCleanGit && record.gitDirty) {
      throw Error(`Artifact ${record.fileName} was built from a dirty Git working tree`)
    }
    if (!commonCommit) commonCommit = record.gitCommit
    if (record.gitCommit !== commonCommit) {
      throw Error(`Commit mismatch across artifacts: expected ${commonCommit}, found ${record.gitCommit} on ${record.fileName}`)
    }

    const key = record.targetKey || `${record.platform}:${record.architecture}:${record.backend}:${record.packageType}`
    if (seenKeys.has(key)) throw Error(`Duplicate artifact target in manifest: ${key}`)
    seenKeys.add(key)

    const rel = record.relativePath.replaceAll('\\', '/')
    if (seenPaths.has(rel)) throw Error(`Duplicate artifact relativePath in manifest: ${rel}`)
    seenPaths.add(rel)

    if (seenFileNames.has(record.fileName)) throw Error(`Duplicate artifact fileName in manifest: ${record.fileName}`)
    seenFileNames.add(record.fileName)

    const full = join(versionDir, rel)
    if (!existsSync(full) || !lstatSync(full).isFile()) {
      throw Error(`Missing artifact file on disk: ${rel}`)
    }
    const actualSize = statSync(full).size
    if (actualSize <= 0 || actualSize !== record.fileSize) {
      throw Error(`Invalid fileSize for ${rel}: manifest=${record.fileSize}, actual=${actualSize}`)
    }
    const actualSha = sha256File(full)
    if (actualSha !== record.sha256) {
      throw Error(`SHA256 mismatch in manifest for ${rel}: manifest=${record.sha256}, actual=${actualSha}`)
    }
    if (sumsMap.get(rel) !== actualSha) {
      throw Error(`SHA256SUMS missing or mismatched entry for ${rel}`)
    }
  }

  if (sumsMap.size !== manifest.artifacts.length) {
    throw Error(`Artifact count mismatch between manifest.json (${manifest.artifacts.length}) and SHA256SUMS (${sumsMap.size})`)
  }

  // Verify standalone.zip index.html and wealth-wallet.html are byte-identical when both are present
  const zipRecord = manifest.artifacts.find(a => a.packageType === 'standalone-zip')
  const htmlRecord = manifest.artifacts.find(a => a.packageType === 'standalone-html')
  if (zipRecord && htmlRecord) {
    const { unzipSync } = createRequire(resolve(root, 'frontend/package.json'))('fflate')
    const unzipped = unzipSync(new Uint8Array(readFileSync(join(versionDir, zipRecord.relativePath))))
    if (!unzipped['index.html']) throw Error('Standalone ZIP is missing index.html')
    const zipHtmlSha = createHash('sha256').update(unzipped['index.html']).digest('hex')
    if (zipHtmlSha !== htmlRecord.sha256) {
      throw Error('Standalone wealth-wallet.html does not match index.html inside standalone ZIP')
    }
  }

  if (requireAllTargets) {
    const required = expectedReleaseTargets(version, arch)
    for (const req of required) {
      const found = manifest.artifacts.find(a =>
        (a.targetKey || `${a.platform}:${a.architecture}:${a.backend}:${a.packageType}`) === req.targetKey)
      if (!found) throw Error(`Missing required release target: ${req.targetKey} (${req.relativePath})`)
      if (found.relativePath.replaceAll('\\', '/') !== req.relativePath) {
        throw Error(`Unexpected path for ${req.targetKey}: expected ${req.relativePath}, found ${found.relativePath}`)
      }
    }
    if (manifest.artifacts.length !== required.length) {
      const extras = manifest.artifacts
        .filter(a => !required.some(r => r.targetKey === a.targetKey))
        .map(a => a.relativePath)
      throw Error(`Unexpected extra artifacts in formal release: ${extras.join(', ')}`)
    }
  }

  return { version, gitCommit: commonCommit, artifactCount: manifest.artifacts.length, manifest }
}

export function assembleReleaseFromDownloads({
  inputDir,
  versionDir,
  flatUploadDir = null,
  expectedVersion,
  expectedCommit = null,
  requireAllTargets = true,
  requireCleanGit = false,
}) {
  const version = parseSemver(expectedVersion).version
  const manifestFiles = []
  for (const rel of readdirSync(inputDir, { recursive: true })) {
    const full = join(inputDir, rel)
    if (lstatSync(full).isFile() && basename(rel) === 'manifest.json') {
      manifestFiles.push(full)
    }
  }
  if (manifestFiles.length === 0) {
    throw Error('No manifest.json files found in downloaded artifacts directory: ' + inputDir)
  }

  mkdirSync(versionDir, { recursive: true })
  const collectedRecords = []
  const seenTargetKeys = new Set()

  for (const mPath of manifestFiles) {
    const mBase = dirname(mPath)
    const parsed = JSON.parse(readFileSync(mPath, 'utf8'))
    for (const rec of parsed.artifacts || []) {
      const key = rec.targetKey || `${rec.platform}:${rec.architecture}:${rec.backend}:${rec.packageType}`
      if (seenTargetKeys.has(key)) {
        throw Error(`Duplicate target ${key} discovered while merging job manifests`)
      }
      seenTargetKeys.add(key)

      const srcCandidates = [
        join(mBase, rec.relativePath),
        join(mBase, rec.fileName),
      ]
      const srcFile = srcCandidates.find(existsSync)
      if (!srcFile) {
        throw Error(`Missing binary file for manifest record ${rec.relativePath} near ${mPath}`)
      }
      const destFile = join(versionDir, rec.relativePath)
      mkdirSync(dirname(destFile), { recursive: true })
      copyFileSync(srcFile, destFile)

      const verified = makeArtifactRecord({
        version: rec.version,
        git: { gitCommit: rec.gitCommit, gitBranch: rec.gitBranch, gitDirty: rec.gitDirty },
        buildTime: rec.buildTime,
        platform: rec.platform,
        architecture: rec.architecture,
        backend: rec.backend,
        runtimeVersion: rec.runtimeVersion,
        packageType: rec.packageType,
        relativePath: rec.relativePath,
        absPath: destFile,
        buildStatus: rec.buildStatus,
      })
      if (verified.sha256 !== rec.sha256 || verified.fileSize !== rec.fileSize) {
        throw Error(`Downloaded artifact integrity mismatch for ${rec.relativePath}`)
      }
      collectedRecords.push(verified)
    }
  }

  updateReleaseMetadata(versionDir, collectedRecords)
  const verifiedResult = verifyReleaseDirectory(versionDir, {
    expectedVersion: version,
    expectedCommit,
    requireAllTargets,
    requireCleanGit,
  })

  if (flatUploadDir) {
    mkdirSync(flatUploadDir, { recursive: true })
    const sorted = [...verifiedResult.manifest.artifacts].sort((a, b) => a.fileName.localeCompare(b.fileName))
    for (const rec of sorted) {
      copyFileSync(join(versionDir, rec.relativePath), join(flatUploadDir, rec.fileName))
    }
    const flatManifest = {
      ...verifiedResult.manifest,
      artifacts: sorted.map(rec => ({ ...rec, relativePath: rec.fileName })),
    }
    writeFileSync(join(flatUploadDir, 'manifest.json'), JSON.stringify(flatManifest, null, 2) + '\n')
    const flatSums = sorted.map(rec => `${rec.sha256}  ${rec.fileName}`).join('\n') + '\n'
    writeFileSync(join(flatUploadDir, 'SHA256SUMS'), flatSums)
    verifySumsFile(flatUploadDir)
  }

  return verifiedResult
}

function cli(argv) {
  const opts = {
    cmd: 'verify',
    inputDir: null,
    versionDir: null,
    flatDir: null,
    version: null,
    commit: null,
    requireAll: false,
    requireCleanGit: false,
  }
  const pos = []
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--input-dir') opts.inputDir = argv[++i]
    else if (a === '--version-dir') opts.versionDir = argv[++i]
    else if (a === '--flat-dir') opts.flatDir = argv[++i]
    else if (a === '--version') opts.version = argv[++i]
    else if (a === '--commit') opts.commit = argv[++i]
    else if (a === '--require-all') opts.requireAll = true
    else if (a === '--require-clean-git') opts.requireCleanGit = true
    else pos.push(a)
  }
  opts.cmd = pos[0] || 'verify'
  const ver = opts.version || readVersion(root)
  const vDir = resolve(root, opts.versionDir || join('release', ver))

  if (opts.cmd === 'assemble') {
    if (!opts.inputDir) throw Error('--input-dir is required for assemble')
    const res = assembleReleaseFromDownloads({
      inputDir: resolve(root, opts.inputDir),
      versionDir: vDir,
      flatUploadDir: opts.flatDir ? resolve(root, opts.flatDir) : null,
      expectedVersion: ver,
      expectedCommit: opts.commit,
      requireAllTargets: opts.requireAll,
      requireCleanGit: opts.requireCleanGit,
    })
    console.log(`Assembled and verified ${res.artifactCount} artifacts for v${res.version} @ ${res.gitCommit}`)
    return
  }
  if (opts.cmd === 'verify') {
    const res = verifyReleaseDirectory(vDir, {
      expectedVersion: ver,
      expectedCommit: opts.commit,
      requireAllTargets: opts.requireAll,
      requireCleanGit: opts.requireCleanGit,
    })
    console.log(`Verified ${res.artifactCount} artifacts in ${vDir} (v${res.version} @ ${res.gitCommit})`)
    return
  }
  throw Error('Usage: node scripts/release-verify.mjs [verify|assemble] [options]')
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  try {
    cli(process.argv.slice(2))
  } catch (error) {
    console.error('Release verification error:', error.message)
    process.exitCode = 1
  }
}
