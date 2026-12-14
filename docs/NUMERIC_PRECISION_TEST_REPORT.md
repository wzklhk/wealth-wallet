# 财务精度测试报告

2026-12-15，Windows x64，Node.js 24.11.1，Python 3.12.4，Vitest 3.2.7，Vite 6.4.6，JDK 21，Gradle 8.14.3，Android SDK 36，Android 模拟器 37.3.10，API 37.0 x86_64。采用合成样例、临时 SQLite、临时浏览器配置和独立空白 AVD。未对用户数据库执行迁移、写入或恢复。

## 结果统计

每组计最后一次对应套件的结果，不重复计算重试和筛选复跑。契约阶段、浏览器场景、构建与单元测试分开统计。

| 套件 | 总数 | 通过 | 失败 | 跳过 |
|---|---:|---:|---:|---:|
| 环境配置 | 5 | 5 | 0 | 0 |
| Node API、数值及数据库 | 22 | 22 | 0 | 0 |
| Python | 62 | 61 | 0 | 1 |
| Vue 和本地引擎 | 69 | 69 | 0 | 0 |
| Android 仪器测试 | 3 | 3 | 0 | 0 |
| 合计 | 161 | 160 | 0 | 1 |

Python 跳过 test_server_databases_use_native_backup_tools，当前为 SQLite，未配置 MySQL 或 PostgreSQL 测试服务器。FastAPI TestClient 报 httpx 弃用警告。前端构建有第三方注释及包体积提示。未调整超时或跳过失败断言。

## 执行命令

在仓库根目录用 PowerShell 设置下列进程环境变量，不覆盖 .env。统一入口使用 run.ps1 调用的 node scripts/run.mjs。Node 的 file: 依赖由统一入口同步，单跑 npm 时也已同步 shared/domain。

```powershell
$env:AUTO_OPEN_BROWSER='false'
$env:APP_MODE='server'
$env:BACKEND_TYPE='node'
node scripts/run.mjs build
node scripts/run.mjs test
npm.cmd --prefix backend/node run build
npm.cmd --prefix backend/node test
node --test backend/node/tests/numeric.test.js
$env:BACKEND_TYPE='python'
node scripts/run.mjs build
node scripts/run.mjs test
Set-Location backend/python
../../.venv/Scripts/python.exe -m pytest -q -rs
../../.venv/Scripts/python.exe -m pytest -q -rs -k 'numeric or import or workbook or decimal_json'
Set-Location ../..
node scripts/contract-test.mjs
$env:APP_MODE='standalone'
node scripts/run.mjs test
$env:STANDALONE_STORAGE='file'
$env:STANDALONE_OUTPUT_DIR='dist/standalone'
node scripts/run.mjs build
$env:STANDALONE_STORAGE='indexeddb'
$env:STANDALONE_OUTPUT_DIR='dist/precision-indexed'
node scripts/run.mjs build
node scripts/browser-test.mjs dist/standalone/index.html dist/precision-indexed/index.html
$env:APP_MODE='android'
$env:ANDROID_HOME='D:/ProgramFiles/Android/Sdk'
$env:JAVA_HOME='D:/ProgramFiles/Java/openjdk-21'
$env:ANDROID_BUILD_TYPE='debug'
$env:ANDROID_OUTPUT='apk'
$env:ANDROID_DEFAULT_DATA_MODE='local'
$env:GRADLE_OPTS='-Dorg.gradle.daemon=false'
node scripts/run.mjs build
Set-Location frontend/android
./gradlew.bat :app:assembleDebugAndroidTest --offline --no-watch-fs --max-workers=2
```

模拟器使用临时 ANDROID_AVD_HOME 和空白 Precision 配置，启动参数为 `-avd Precision -port 5594 -no-snapshot -no-window -no-audio -no-boot-anim -gpu swiftshader -no-metrics`。用 SDK 的 adb 指定 emulator-5594，在仓库根目录执行以下命令，结束后关闭该模拟器。emptyTestWallet 只用于本轮独立空钱包。

```powershell
adb -s emulator-5594 install -t dist/android/wealth-wallet-debug.apk
adb -s emulator-5594 install -t frontend/android/app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk
adb -s emulator-5594 shell am instrument -w -e emptyTestWallet yes dev.wealthwallet.app.test/androidx.test.runner.AndroidJUnitRunner
```

## 模式与互导验证

- Node 和 Python 使用同一 Vue 服务端构建，均构建成功。契约脚本真实调用统一入口 start，以加密库运行 Python → Node → Python、明文库运行 Node → Python → Node。6 阶段全部通过。每阶段比对 58 个路由操作定义，实测登录、账本、账户、模板、快照、流水、汇率、历史报表等路径，未逐一发送全部 58 种请求。
- 两个方向都将 XLSX 交给独立版及 Android 本地版共用编解码器解析、另存、导回另一后端。每次 4 项 Vitest 通过。原始 9007199254740.993 KWD、整数 9007199254740993、汇率 7.1234567890123456、投资收益 64162394681171.67 CNY 及模板内容一致。两次嵌套 Vitest 未计入套件合计。
- Standalone 文件及 IndexedDB 构建成功。Chrome 161.0.8212.0、Edge 159.0.4402.55、Firefox 162.0 分别断网打开两种 HTML，6 个场景通过。浏览器脚本执行于长模板转义调整前，转义调整由契约脚本和 XML 分块回归验证。
- Android Debug APK 和测试 APK 构建成功。第一次设备测试使用原有测试 APK，随后用新编译的测试 APK 在另一空白模拟器重跑，3 项通过，用时 36.665 秒。覆盖迁移、长整数余额和流水、精确汇率、外键失败回滚、WebView 及模板重启恢复。远程模式用模拟原生 HTTP 的桥接测试检查 JSON 字符串保真。
- 补充导入列名后，Node 全套通过，Python 相关子集 8 项通过、54 项未选中，前端独立套件 69 项通过。跨端契约及模拟器结果来自补充列名和恢复 400 字符筛选上限前的构建。

## 失败及复核

1. 修复前用合成工作簿复现数值尾差导致的校验错误。带微小尾差的数值现可导入，等值超精度文本仍拒绝。
2. 契约回归发现长描述中的代理对在 ExcelJS XML 块边界损坏。增加 JSON 转义后，四种 XML 偏移和六个契约阶段全部通过。
3. 与构建并行时两次加密 XLSX 用例达到 60 秒上限。停止并行负载后，原阈值下全套通过，该用例耗时 26.355 秒。
4. Gradle 首次无法写入缓存。获准访问后，复用进程仍报 Android 类缺失。确认 SDK 内含所需类，独立 Gradle 进程编译通过，禁用 daemon 后统一脚本构建成功。未修改项目 Gradle 或 ENV 配置。

## 未验证

未获得原始工作簿，无法确认其底层存储值。没有真实受信任的远程 HTTPS 测试服务器，未测 Android 在线登录、跨网络切换或真机。未通过 Android 系统选择器实际完成 Standalone → Android → Node 全链路。未验证 Release 签名发布及外部数据库。以上均未计为通过。
