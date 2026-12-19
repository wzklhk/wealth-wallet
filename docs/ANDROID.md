# Android 13+ 构建与使用

安全区域的实现、设备用例和执行记录见[系统栏适配验证](ANDROID_INSETS.md)。

## 环境

从仓库根目录使用原入口 `node scripts/run.mjs build`，或 Windows 的 `.\run.ps1 build`、Linux / macOS 的 `bash run.sh build`。配置放在根 .env，进程变量优先。其他模式不检查 Android 工具链。

- Node.js 22.13+、npm、JDK 21，JAVA_HOME 指向 JDK 根目录。
- ANDROID_HOME 指向 Android SDK，安装 Platform 36、Build Tools 35.0.0 和 Platform Tools，先在本机确认 SDK 许可。也支持 ANDROID_SDK_ROOT。
- frontend 中锁定 Capacitor 8.7.1，Android Gradle Plugin 8.13.0，Gradle Wrapper 8.14.3。minSdk 33，compileSdk 和 targetSdk 36。首次构建需访问 npm、Gradle、Google Maven 和 Maven Central。

## 构建

以下 PowerShell 命令在仓库根目录执行。也可以把同名值写入本地 .env。

```powershell
$env:APP_MODE='android'
$env:ANDROID_BUILD_TYPE='debug'
$env:ANDROID_OUTPUT='apk'
node scripts/run.mjs build
& "$env:ANDROID_HOME\platform-tools\adb.exe" install -r dist/android/wealth-wallet-debug.apk
```

Release 前确认正式 ANDROID_APPLICATION_ID、图标、应用名称、版本和签名证书。默认 dev.wealthwallet.app 仅为开发标识。`versionName` 统一取根目录 `VERSION`；未显式设置 `ANDROID_VERSION_CODE` 时，按语义化版本单调递增规则自动派生（例如 `0.1.0-rc.1` → `100501`、`0.1.0` → `100900`、`0.1.1` → `101900`、`1.0.0` → `10000900`），确保候选版与后续正式版本均可直接覆盖安装，也可通过环境变量显式指定更大的 `ANDROID_VERSION_CODE`。更换包名会使用不同私有目录。更新安装要求相同包名、兼容签名和递增 `versionCode`，卸载会删除私有数据。

通过本地环境或 GitHub Actions Secrets（`ANDROID_KEYSTORE_BASE64`、`ANDROID_KEY_ALIAS`、`ANDROID_KEYSTORE_PASSWORD`、`ANDROID_KEY_PASSWORD`，仅正式发布的 `android-release` 作业可访问，详见 [CI/CD 文档](CICD.md)）提供 `ANDROID_KEYSTORE_PATH`、`ANDROID_KEY_ALIAS`、`ANDROID_KEYSTORE_PASSWORD`、`ANDROID_KEY_PASSWORD`。相对路径基于项目根。不要提交凭据，正式密钥应独立备份。不自动生成生产私钥，正式 `release` 缺少签名参数、JDK 21 或 Android SDK 36 时会在构建前立即中止并给出修复方法（本地无签名环境时可用 `.\run.ps1 release --skip-android`）。构建完成后自动调用 `aapt2 dump badging` 与 `apksigner verify` 核验 `minSdkVersion=33`、`versionName`、`versionCode` 及正式非 Debug 证书签名。

```powershell
$env:APP_MODE='android'
$env:ANDROID_BUILD_TYPE='release'
$env:ANDROID_OUTPUT='apk'
node scripts/run.mjs build
$env:ANDROID_OUTPUT='aab'
node scripts/run.mjs build
# 也可一次同时构建
$env:ANDROID_OUTPUT='both'
node scripts/run.mjs build
```

入口检查环境、按锁安装依赖、构建 frontend/dist-android、执行 cap sync android 和 Gradle assembleDebug、assembleRelease 或 bundleRelease。收集到 dist/android/wealth-wallet-release.apk 和 wealth-wallet-release.aab 等路径，打印版本、构建类型、文件长度和配置的签名类型。AAB 用于分发，无法直接 adb install。发布前另行核对证书指纹和渠道要求。Windows 出现 Gradle 缓存占用时可关闭使用同一缓存的进程，再在个人 gradle.properties 设置 org.gradle.workers.max=2 和 org.gradle.vfs.watch=false 重试。

## Android Studio 同步

在 Android Studio 中打开包含 settings.gradle 和 gradlew 的 `frontend/android`，使用项目 Gradle Wrapper 和 JDK 21。若之前单独关联了 `frontend/android/app`，解除该模块的独立 Gradle 关联并重新同步根工程。

IDE 若在 `:app` 请求 `prepareKotlinBuildScriptModel`，模块会转交给根工程的同名任务。可在 `frontend/android` 执行 `.\gradlew.bat :app:prepareKotlinBuildScriptModel :app:assembleDebug` 验证。Linux 和 macOS 使用 `./gradlew`。

## 使用

首次安装按 ANDROID_DEFAULT_DATA_MODE（默认 local）和 ANDROID_DEFAULT_SERVER_URL 引导，之后使用设备保存的非敏感设置。顶部显示 SQLite 或 Remote。设置页展开「数据源」，选模式、测试连接、保存并确认。网络异常时可从登录页或错误页重新配置。未完成的余额批量输入、写入或远程请求将阻止切换。先保存其他表单，切换会重新加载整个页面。两端不会自动同步、合并或删除。迁移请使用 [Excel](EXCEL_SCHEMA.md)。

Local 不需要注册或网络。WalletDb 使用 Android SQLiteOpenHelper 和应用私有 wallet.db，版本 2 在版本 1 基础上增加模板和模板修订号。按行保存 ledgers、accounts、snapshots、records、rates、templates，state 控制并发版本。账户和流水有外键及索引，余额和金额为最小单位整数。查询、筛选、分页、Decimal 统计和批量校验沿用离线引擎。每次写入将已校验集合在一个事务内替换，提交成功才发布内存版本。适合当前单表 5000 条以内的钱包，大库应使用服务器。数据库未加密。禁用系统备份并排除设备迁移。文件选择和保存使用系统文档选择器，分享使用 FileProvider 和私有缓存的临时授权。

Remote 填写 HTTPS 站点根地址，例如 https://wallet.example.org，可包含端口，不含 /api、账号、查询串或片段。服务应在 /api 提供已升级的 Python 或 Node 接口。局域网同样需要受系统信任且主机名匹配的 HTTPS 证书。明文 HTTP 和跳转不受支持。原生 OkHttp 访问 API，避免 WebView 跨域 Cookie 限制。探测 /auth/status 和 /analysis-templates 后保存，登录沿用用户名及密码。会话 Cookie 通过 Android Keystore 持有的 AES-GCM 密钥按站点加密，密码不持久化。连接超时 10 秒，调用超时 30 秒。证书错误请修复服务器证书链。登录过期重新登录，断网不会回退到本地。
