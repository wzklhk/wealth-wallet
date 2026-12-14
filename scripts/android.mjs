import { existsSync, mkdirSync, copyFileSync, statSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { parseEnv } from 'node:util'
import { root } from '../frontend/mode.mjs'

const win = process.platform === 'win32'
const front = resolve(root,'frontend')
const project = resolve(front,'android')
const wrapper = win ? 'gradlew.bat' : 'gradlew'
const keys = ['ANDROID_KEYSTORE_PATH','ANDROID_KEY_ALIAS','ANDROID_KEYSTORE_PASSWORD','ANDROID_KEY_PASSWORD']

export function tasks({buildType,output}) {
  if (buildType==='debug' && output!=='apk') throw Error('Debug supports APK only')
  const variant = buildType==='debug'?'Debug':'Release'
  return (output==='both'?['apk','aab']:[output]).map(kind=>({
    kind,task:(kind==='apk'?'assemble':'bundle')+variant,
    file:resolve(project,'app/build/outputs',kind==='apk'?'apk':'bundle',buildType,'app-'+buildType+'.'+kind),
    target:resolve(root,'dist/android/wealth-wallet-'+buildType+'.'+kind),
  }))
}

export function buildAndroid(cfg,buildVue) {
  const env = {...(existsSync('.env') && parseEnv(readFileSync('.env','utf8'))),...process.env}
  const version=JSON.parse(readFileSync(resolve(front,'package.json'))).version
  const code=env.ANDROID_VERSION_CODE || '1'
  if (!/^[1-9]\d*$/.test(code) || +code>2100000000) throw Error('Invalid ANDROID_VERSION_CODE')
  if (env.ANDROID_APPLICATION_ID && !/^[a-zA-Z]\w*(\.[a-zA-Z]\w*)+$/.test(env.ANDROID_APPLICATION_ID))
    throw Error('Invalid ANDROID_APPLICATION_ID')
  if (cfg.buildType==='release') {
    for(const key of keys) if(!env[key]) throw Error('Release signing requires '+key)
    env.ANDROID_KEYSTORE_PATH=resolve(root,env.ANDROID_KEYSTORE_PATH)
    if (!existsSync(env.ANDROID_KEYSTORE_PATH)) throw Error('Keystore not found')
  }
  const javac=spawnSync(env.JAVA_HOME?resolve(env.JAVA_HOME,'bin',win?'javac.exe':'javac'):'javac',['-version'],{encoding:'utf8'})
  if (!/javac 21\b/.test(javac.stdout || javac.stderr || '')) throw Error('Set JAVA_HOME to JDK 21')
  const sdk=env.ANDROID_HOME || env.ANDROID_SDK_ROOT
  if (!sdk || !existsSync(resolve(sdk,'platforms/android-36/android.jar')))
    throw Error('Set ANDROID_HOME and install Android SDK Platform 36')
  if (!existsSync(resolve(sdk,'build-tools/35.0.0',win?'aapt2.exe':'aapt2')))
    throw Error('Install Android SDK Build Tools 35.0.0')
  for (const file of [wrapper,'gradle/wrapper/gradle-wrapper.jar'])
    if (!existsSync(resolve(project,file))) throw Error('Missing Gradle Wrapper '+file)
  const gradleEnv={...process.env,ANDROID_HOME:sdk,WALLET_VERSION:version,ANDROID_VERSION_CODE:code}
  for(const key of ['JAVA_HOME','ANDROID_APPLICATION_ID']) if(env[key]) gradleEnv[key]=env[key]
  for(const key of keys) {
    delete process.env[key]
    delete gradleEnv[key]
    if(cfg.buildType==='release') gradleEnv[key]=env[key]
  }
  buildVue()
  function execute(program,args,cwd,env) {
    const r=spawnSync(program,args,{cwd,env,stdio:'inherit'})
    if (r.error || r.status!==0) throw Error(program+' failed')
  }
  const cli=resolve(front,'node_modules/@capacitor/cli/bin/capacitor')
  if (!existsSync(cli)) throw Error('Install @capacitor/cli in frontend')
  execute(process.execPath,[cli,'sync','android'],front,process.env)
  const outputs=tasks(cfg)
  const args=outputs.map(x=>':app:'+x.task)
  if (win) args.push('--no-watch-fs','--max-workers=2')
  execute(win ? process.env.ComSpec || 'cmd.exe' : 'sh',win?['/d','/c',wrapper,...args]:[wrapper,...args],project,gradleEnv)
  mkdirSync(resolve(root,'dist/android'),{recursive:true})
  for (const {file,target,kind} of outputs) {
    if (!existsSync(file) || !statSync(file).size) throw Error('Missing output '+file)
    copyFileSync(file,target)
    console.log({version,code,buildType:cfg.buildType,kind,target,bytes:statSync(target).size,
      signing:cfg.buildType==='debug'?'debug':'release keystore',result:'success'})
  }
}
