import { existsSync, appendFileSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { root } from '../frontend/mode.mjs'

export const SEMVER_RE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-(0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*)?$/

export function parseSemver(raw) {
  if (typeof raw !== 'string') throw Error('Invalid Semantic Version: expected string')
  const version = raw.trim()
  const match = SEMVER_RE.exec(version)
  if (!match) throw Error('Invalid Semantic Version: ' + raw)
  const dashIndex = version.indexOf('-')
  const prerelease = dashIndex >= 0 ? version.slice(dashIndex + 1) : null
  return {
    version,
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease,
    isPrerelease: prerelease !== null,
  }
}

export function isValidSemver(raw) {
  try {
    parseSemver(raw)
    return true
  } catch {
    return false
  }
}

export function parseGitTag(tag) {
  if (typeof tag !== 'string' || !tag.startsWith('v') || tag.length < 6) {
    throw Error('Invalid Git release tag (expected v<MAJOR.MINOR.PATCH[-PRERELEASE]>): ' + tag)
  }
  const parsed = parseSemver(tag.slice(1))
  return { tag, ...parsed }
}

export function computeAndroidVersionCode(rawVersion) {
  const { major, minor, patch, prerelease } = parseSemver(rawVersion)
  if (major > 200 || minor > 99 || patch > 99) {
    throw Error('Version exceeds automatic Android versionCode bounds (200.99.99); set ANDROID_VERSION_CODE explicitly')
  }
  let offset = 900
  if (prerelease !== null) {
    const parts = prerelease.split('.')
    const label = parts[0].toLowerCase()
    const numPart = parts.slice(1).find(p => /^\d+$/.test(p)) ?? (/^\d+$/.test(parts[0]) ? parts[0] : '1')
    const seq = Math.max(0, Number(numPart) || 0)
    if (label === 'alpha' || label === 'a') offset = 100 + Math.min(seq, 199)
    else if (label === 'beta' || label === 'b') offset = 300 + Math.min(seq, 199)
    else if (label === 'rc') offset = 500 + Math.min(seq, 399)
    else offset = 1 + Math.min(seq, 98)
  }
  return Math.max(1, major * 10_000_000 + minor * 100_000 + patch * 1_000 + offset)
}

export function readVersion(repoRoot = root) {
  const versionFile = resolve(repoRoot, 'VERSION')
  if (existsSync(versionFile)) {
    return parseSemver(readFileSync(versionFile, 'utf8')).version
  }
  const pkgFile = resolve(repoRoot, 'frontend/package.json')
  if (existsSync(pkgFile)) {
    return parseSemver(JSON.parse(readFileSync(pkgFile, 'utf8')).version).version
  }
  throw Error('Missing VERSION file in ' + repoRoot)
}

export function checkVersionConsistency(repoRoot = root, { tag } = {}) {
  const versionFile = resolve(repoRoot, 'VERSION')
  if (!existsSync(versionFile)) throw Error('Missing root VERSION file')
  const parsed = parseSemver(readFileSync(versionFile, 'utf8'))
  const { version } = parsed
  const mismatches = []

  const jsonChecks = [
    ['frontend/package.json', data => data.version],
    ['frontend/package-lock.json', data => data.version],
    ['frontend/package-lock.json (packages[""])', data => data.packages?.['']?.version, 'frontend/package-lock.json'],
    ['backend/node/package.json', data => data.version],
    ['backend/node/package-lock.json', data => data.version],
    ['backend/node/package-lock.json (packages[""])', data => data.packages?.['']?.version, 'backend/node/package-lock.json'],
    ['shared/contracts/openapi.json', data => data.info?.version],
  ]
  for (const [label, getter, relPath = label] of jsonChecks) {
    const full = resolve(repoRoot, relPath)
    if (!existsSync(full)) {
      mismatches.push(`${label}: missing file`)
      continue
    }
    const actual = getter(JSON.parse(readFileSync(full, 'utf8')))
    if (actual !== version) mismatches.push(`${label}: expected ${version}, found ${actual}`)
  }

  const pyprojectPath = resolve(repoRoot, 'backend/python/pyproject.toml')
  if (!existsSync(pyprojectPath)) {
    mismatches.push('backend/python/pyproject.toml: missing file')
  } else {
    const toml = readFileSync(pyprojectPath, 'utf8')
    const m = /^version\s*=\s*"([^"]+)"/m.exec(toml)
    const actual = m ? m[1] : null
    if (actual !== version) mismatches.push(`backend/python/pyproject.toml: expected ${version}, found ${actual}`)
  }

  if (tag !== undefined && tag !== null && tag !== '') {
    const parsedTag = parseGitTag(tag)
    if (parsedTag.version !== version) {
      mismatches.push(`Git tag ${tag} (${parsedTag.version}) does not match VERSION (${version})`)
    }
  }

  if (mismatches.length) {
    throw Error('Version consistency check failed:\n  - ' + mismatches.join('\n  - '))
  }

  return {
    ...parsed,
    androidVersionCode: computeAndroidVersionCode(version),
    tag: tag || null,
  }
}

function updateJsonVersion(filePath, newVersion, updateRootPkg = false) {
  const raw = readFileSync(filePath, 'utf8')
  const eol = raw.includes('\r\n') ? '\r\n' : '\n'
  const data = JSON.parse(raw)
  if ('info' in data && data.info && typeof data.info === 'object') {
    data.info.version = newVersion
  } else {
    data.version = newVersion
    if (updateRootPkg && data.packages?.['']) data.packages[''].version = newVersion
  }
  writeFileSync(filePath, JSON.stringify(data, null, 2).replace(/\n/g, eol) + eol)
}

export function syncVersion(rawVersion, repoRoot = root) {
  const { version } = parseSemver(rawVersion)
  writeFileSync(resolve(repoRoot, 'VERSION'), version + '\n')
  updateJsonVersion(resolve(repoRoot, 'frontend/package.json'), version, false)
  updateJsonVersion(resolve(repoRoot, 'frontend/package-lock.json'), version, true)
  updateJsonVersion(resolve(repoRoot, 'backend/node/package.json'), version, false)
  updateJsonVersion(resolve(repoRoot, 'backend/node/package-lock.json'), version, true)
  updateJsonVersion(resolve(repoRoot, 'shared/contracts/openapi.json'), version, false)

  const pyprojectPath = resolve(repoRoot, 'backend/python/pyproject.toml')
  const toml = readFileSync(pyprojectPath, 'utf8')
  if (!/^version\s*=\s*"[^"]+"/m.test(toml)) throw Error('Missing version field in pyproject.toml')
  writeFileSync(pyprojectPath, toml.replace(/^version\s*=\s*"[^"]+"/m, `version = "${version}"`))
  return checkVersionConsistency(repoRoot)
}

function cli(argv) {
  const positional = []
  let tag = null
  let githubOutput = null
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--tag') tag = argv[++i] ?? ''
    else if (arg.startsWith('--tag=')) tag = arg.slice(6)
    else if (arg === '--github-output') githubOutput = argv[++i] ?? ''
    else if (arg.startsWith('--github-output=')) githubOutput = arg.slice(16)
    else positional.push(arg)
  }
  const cmd = positional[0] || 'check'
  if (cmd === 'get') {
    console.log(readVersion())
    return
  }
  if (cmd === 'android-code') {
    const ver = positional[1] || readVersion()
    console.log(String(computeAndroidVersionCode(ver)))
    return
  }
  if (cmd === 'set') {
    if (!positional[1]) throw Error('Usage: node scripts/version.mjs set <semver>')
    const result = syncVersion(positional[1])
    console.log(`Synchronized project version to ${result.version} (Android versionCode=${result.androidVersionCode})`)
    return
  }
  if (cmd === 'check' || cmd === '--check') {
    const result = checkVersionConsistency(root, { tag })
    if (githubOutput) {
      const lines = [
        `version=${result.version}`,
        `prerelease=${result.isPrerelease}`,
        `android_version_code=${result.androidVersionCode}`,
      ]
      appendFileSync(githubOutput, lines.join('\n') + '\n')
    }
    console.log(JSON.stringify(result))
    return
  }
  throw Error('Usage: node scripts/version.mjs [check|get|android-code|set <semver>] [--tag <vX.Y.Z>]')
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  try {
    cli(process.argv.slice(2))
  } catch (error) {
    console.error('Version error:', error.message)
    process.exitCode = 1
  }
}
