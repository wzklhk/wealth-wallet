import { existsSync, mkdirSync, copyFileSync, statSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { parseEnv } from 'node:util'
import { root } from '../frontend/mode.mjs'
import { computeAndroidVersionCode, readVersion } from './version.mjs'

const win = process.platform === 'win32'
const front = resolve(root, 'frontend')
const project = resolve(front, 'android')
const wrapper = win ? 'gradlew.bat' : 'gradlew'
const SIGNING_KEYS = ['ANDROID_KEYSTORE_PATH', 'ANDROID_KEY_ALIAS', 'ANDROID_KEYSTORE_PASSWORD', 'ANDROID_KEY_PASSWORD']
const BUILD_TOOLS_VERSION = '35.0.0'
const COMPILE_SDK = '36'
const EXPECTED_MIN_SDK = '33'

export function tasks({ buildType, output }) {
  if (buildType === 'debug' && output !== 'apk') throw Error('Debug supports APK only')
  const variant = buildType === 'debug' ? 'Debug' : 'Release'
  return (output === 'both' ? ['apk', 'aab'] : [output]).map(kind => ({
    kind,
    task: (kind === 'apk' ? 'assemble' : 'bundle') + variant,
    file: resolve(project, 'app/build/outputs', kind === 'apk' ? 'apk' : 'bundle', buildType, 'app-' + buildType + '.' + kind),
    target: resolve(root, 'dist/android/wealth-wallet-' + buildType + '.' + kind),
  }))
}

export function preflightAndroid(cfg, envInput = process.env, repoRoot = root) {
  const dotEnvPath = resolve(repoRoot, '.env')
  const env = { ...(existsSync(dotEnvPath) ? parseEnv(readFileSync(dotEnvPath, 'utf8')) : {}), ...envInput }
  const version = readVersion(repoRoot)
  const rawCode = env.ANDROID_VERSION_CODE && String(env.ANDROID_VERSION_CODE).trim()
  const code = rawCode || String(computeAndroidVersionCode(version))
  if (!/^[1-9]\d*$/.test(code) || +code > 2100000000) {
    throw Error('Invalid ANDROID_VERSION_CODE (must be an integer between 1 and 2100000000)')
  }
  if (env.ANDROID_APPLICATION_ID && !/^[a-zA-Z]\w*(\.[a-zA-Z]\w*)+$/.test(env.ANDROID_APPLICATION_ID)) {
    throw Error('Invalid ANDROID_APPLICATION_ID')
  }

  let keystorePath = null
  if (cfg.buildType === 'release') {
    const missing = SIGNING_KEYS.filter(k => !env[k] || !String(env[k]).trim())
    if (missing.length > 0) {
      throw Error(
        `Android release requires formal signing configuration (missing: ${missing.join(', ')}). ` +
        'Set ANDROID_KEYSTORE_PATH, ANDROID_KEY_ALIAS, ANDROID_KEYSTORE_PASSWORD, and ANDROID_KEY_PASSWORD, ' +
        'or pass --skip-android to skip Android in local release.'
      )
    }
    keystorePath = resolve(repoRoot, env.ANDROID_KEYSTORE_PATH)
    if (!existsSync(keystorePath)) {
      throw Error(
        `Android release keystore not found at ${keystorePath}. ` +
        'Provide a valid ANDROID_KEYSTORE_PATH or pass --skip-android for local non-Android builds.'
      )
    }
  }

  const javacBin = env.JAVA_HOME ? resolve(env.JAVA_HOME, 'bin', win ? 'javac.exe' : 'javac') : 'javac'
  const javac = spawnSync(javacBin, ['-version'], { encoding: 'utf8' })
  const javacOut = (javac.stdout || javac.stderr || '').trim()
  if (!/javac 21\b/.test(javacOut)) {
    throw Error(
      `Android build requires JDK 21 (detected: ${javacOut || 'not found'}). ` +
      'Install JDK 21 and set JAVA_HOME to its installation directory, or pass --skip-android.'
    )
  }

  const sdk = env.ANDROID_HOME || env.ANDROID_SDK_ROOT
  if (!sdk || !existsSync(resolve(sdk, `platforms/android-${COMPILE_SDK}/android.jar`))) {
    throw Error(
      `Android build requires Android SDK Platform ${COMPILE_SDK}. ` +
      `Set ANDROID_HOME and install via: sdkmanager "platforms;android-${COMPILE_SDK}" "build-tools;${BUILD_TOOLS_VERSION}" ` +
      '(or pass --skip-android).'
    )
  }
  const aapt2 = resolve(sdk, `build-tools/${BUILD_TOOLS_VERSION}`, win ? 'aapt2.exe' : 'aapt2')
  if (!existsSync(aapt2)) {
    throw Error(
      `Android build requires Android SDK Build Tools ${BUILD_TOOLS_VERSION}. ` +
      `Install via: sdkmanager "build-tools;${BUILD_TOOLS_VERSION}" (or pass --skip-android).`
    )
  }

  for (const file of [wrapper, 'gradle/wrapper/gradle-wrapper.jar']) {
    if (!existsSync(resolve(project, file))) throw Error('Missing Gradle Wrapper ' + file)
  }

  return { env, version, code, sdk, aapt2, keystorePath }
}

export function verifyAndroidApk(apkPath, {
  sdk,
  expectedBuildType,
  expectedVersion,
  expectedVersionCode,
  javaHome = process.env.JAVA_HOME,
}) {
  if (!existsSync(apkPath) || !statSync(apkPath).size) {
    throw Error('Missing or empty APK for verification: ' + apkPath)
  }
  const toolEnv = {
    ...process.env,
    ...(javaHome ? { JAVA_HOME: javaHome, PATH: resolve(javaHome, 'bin') + (win ? ';' : ':') + (process.env.PATH || '') } : {}),
  }
  const aapt2 = resolve(sdk, `build-tools/${BUILD_TOOLS_VERSION}`, win ? 'aapt2.exe' : 'aapt2')
  const badging = spawnSync(aapt2, ['dump', 'badging', apkPath], { encoding: 'utf8', env: toolEnv })
  if (badging.error || badging.status !== 0) {
    throw Error('aapt2 dump badging failed: ' + (badging.stderr || badging.error?.message || badging.status))
  }
  const text = badging.stdout
  const pkgMatch = /package:\s+name='([^']+)'\s+versionCode='([^']+)'\s+versionName='([^']+)'/.exec(text)
  if (!pkgMatch) throw Error('Unable to parse package metadata from APK badging')
  const [, packageName, actualCode, actualVersion] = pkgMatch
  if (actualVersion !== expectedVersion) {
    throw Error(`APK versionName mismatch: expected ${expectedVersion}, found ${actualVersion}`)
  }
  if (actualCode !== String(expectedVersionCode)) {
    throw Error(`APK versionCode mismatch: expected ${expectedVersionCode}, found ${actualCode}`)
  }
  const minSdkMatch = /sdkVersion:'(\d+)'/.exec(text)
  if (!minSdkMatch || minSdkMatch[1] !== EXPECTED_MIN_SDK) {
    throw Error(`APK minSdkVersion mismatch: expected ${EXPECTED_MIN_SDK} (Android 13), found ${minSdkMatch?.[1] || 'none'}`)
  }

  const apksigner = resolve(sdk, `build-tools/${BUILD_TOOLS_VERSION}`, win ? 'apksigner.bat' : 'apksigner')
  if (!existsSync(apksigner)) throw Error('Missing apksigner in Android Build Tools ' + BUILD_TOOLS_VERSION)
  const signRes = win
    ? spawnSync(process.env.ComSpec || 'cmd.exe', ['/d', '/c', apksigner, 'verify', '--verbose', '--print-certs', apkPath], { encoding: 'utf8', env: toolEnv })
    : spawnSync(apksigner, ['verify', '--verbose', '--print-certs', apkPath], { encoding: 'utf8', env: toolEnv })
  if (signRes.error || signRes.status !== 0) {
    throw Error('APK signature verification failed: ' + (signRes.stderr || signRes.stdout || signRes.error?.message))
  }
  const certOutput = signRes.stdout || ''
  const isDebugCert = /CN=Android Debug\b/i.test(certOutput)
  if (expectedBuildType === 'release' && isDebugCert) {
    throw Error('Release APK must not be signed with the Android Debug certificate')
  }
  return { packageName, versionCode: Number(actualCode), versionName: actualVersion, minSdk: Number(minSdkMatch[1]), isDebugCert }
}

export function buildAndroid(cfg, buildVue, stagedOutDir = null, envInput = process.env) {
  const { env, version, code, sdk, keystorePath } = preflightAndroid(cfg, envInput, root)

  const gradleEnv = { ...envInput, ANDROID_HOME: sdk, WALLET_VERSION: version, ANDROID_VERSION_CODE: code }
  for (const key of ['JAVA_HOME', 'ANDROID_APPLICATION_ID']) {
    if (env[key]) gradleEnv[key] = env[key]
  }
  for (const key of SIGNING_KEYS) {
    delete process.env[key]
    delete gradleEnv[key]
    if (cfg.buildType === 'release') {
      gradleEnv[key] = key === 'ANDROID_KEYSTORE_PATH' ? keystorePath : env[key]
    }
  }

  buildVue()

  function execute(program, args, cwd, execEnv) {
    const r = spawnSync(program, args, { cwd, env: execEnv, stdio: 'inherit' })
    if (r.error || r.status !== 0) throw Error(program + ' failed')
  }

  const cli = resolve(front, 'node_modules/@capacitor/cli/bin/capacitor')
  if (!existsSync(cli)) throw Error('Install @capacitor/cli in frontend')
  const capEnv = { ...envInput }
  for (const key of SIGNING_KEYS) delete capEnv[key]
  execute(process.execPath, [cli, 'sync', 'android'], front, capEnv)

  const outputs = tasks(cfg)
  const args = outputs.map(x => ':app:' + x.task)
  if (win) args.push('--no-watch-fs', '--max-workers=2')
  execute(win ? process.env.ComSpec || 'cmd.exe' : 'sh', win ? ['/d', '/c', wrapper, ...args] : [wrapper, ...args], project, gradleEnv)

  const outBase = stagedOutDir ? resolve(stagedOutDir) : resolve(root, 'dist/android')
  mkdirSync(outBase, { recursive: true })

  const results = []
  for (const { file, target, kind } of outputs) {
    if (!existsSync(file) || !statSync(file).size) throw Error('Missing output ' + file)
    const stagedFile = stagedOutDir ? join(outBase, `wealth-wallet-${cfg.buildType}.${kind}`) : target
    copyFileSync(file, stagedFile)
    if (kind === 'apk') {
      verifyAndroidApk(stagedFile, {
        sdk,
        expectedBuildType: cfg.buildType,
        expectedVersion: version,
        expectedVersionCode: code,
        javaHome: env.JAVA_HOME,
      })
    }
    console.log({
      version,
      code,
      buildType: cfg.buildType,
      kind,
      target,
      bytes: statSync(stagedFile).size,
      signing: cfg.buildType === 'debug' ? 'debug' : 'release keystore',
      result: 'success',
    })
    results.push({ kind, stagedFile, distTarget: target, version, versionCode: Number(code), buildType: cfg.buildType, sdk })
  }
  return results
}
