# 回归结果

Colab 适配见[用例](testing/colab/test-cases.md)和[执行报告](testing/colab/test-report.md)。构建、清理、版本发布与流水线规范见[构建指南](BUILD.md)、[发布指南](RELEASE.md)和[CI/CD 架构](CICD.md)。运行时测试使用独立临时数据库，真实云端验证单列。

## 2026-12-19 打包体系、清理安全与 CI/CD 重构验证

环境为 Windows x64、Node.js 24.11.1、CPython 3.12.4、JDK 21，Git 对象格式为 `sha256`（64 位 Commit SHA）。所有自动化测试均在隔离临时目录内使用随机口令和合成数据执行，未读取或修改真实财务数据与根目录 `.env`。

- **版本一致性与脚本安全测试**：`node scripts/version.mjs check --tag v0.1.0` 通过（`version=0.1.0`、`androidVersionCode=100900`）。`node --test scripts/config.test.mjs scripts/delivery.test.mjs` 共 17 项全部通过，覆盖 `build` / `start` / `package --variant` / `release --target/--skip-android/--clean` / `clean --build/--release/--all/--version/--dry-run`、非法命令与参数拦截、配置优先级（CLI > 环境变量 > `.env` > 默认值且不回写 `.env`）、数据库/配置/签名密钥/未知用户文件/历史版本保护、路径穿越与符号链接/Windows NTFS Junction 拦截、重复 `clean` 幂等性、中途替换失败自动回滚以及 11 项正式发布产物汇总完整性检查。
- **后端与前端全量套件**：Node 后端 `tsc --noEmit` 与 23 项测试全部通过；Python 后端 62 项通过、1 项外部数据库专用备份测试跳过；前端 `vue-tsc --noEmit` 与 13 个测试文件共 75 项测试全部通过（含单文件 HTML 内联校验、加密 XLSX 编解码与工作台模板往返）。
- **离线部署与双后端契约互换**：分别打包并执行 `node scripts/offline-test.mjs node`、`node scripts/offline-test.mjs python` 以及 6 阶段 `node scripts/contract-test.mjs` 全部通过。覆盖解压到含中文与空格的独立临时目录、脱离仓库与开发依赖启动、`self-contained` 无系统 Node/Python 启动、SQLite `0007 → 0008` 自动迁移与升级前备份、单端口 `/api/health` + SPA 静态资源 + 本地离线 Swagger `/docs`（无外部 CDN 引用）、58 个 OpenAPI 操作校验、优雅停机重启持久化及 Excel 导入导出。
- **Standalone 与产物清单校验**：`release --target standalone` 单次构建同步产出 `release/0.1.0/standalone/wealth-wallet-0.1.0-standalone.zip` 与字节级完全一致的 `release/0.1.0/standalone/wealth-wallet.html`，`STANDALONE_STORAGE=file` 与 `indexeddb` 两种离线单文件包均无外链脚本或样式；`node scripts/release-verify.mjs verify` 与 `Get-FileHash -Algorithm SHA256` 核验 `release/0.1.0/manifest.json` 及 `SHA256SUMS` 全部 6 项本地产物一致。

测试日期为 2026-12-13 至 14 日。环境为 Windows、Node.js 24.11.1、Python 3.12、Playwright 1.66.0。测试使用隔离临时目录、独立数据库、随机凭据和合成账本，不依赖现有个人账本。

## 2026-12-14 Android 和工作台升级

在临时 SQLite 上跑 `APP_MODE=server` 配合两种 BACKEND_TYPE 的测试，使用 node scripts/contract-test.mjs 做交替启动测试。契约测试会生成临时文件，调用 Vitest 实际解析 Python 和 Node 工作簿，再将离线引擎写出的 XLSX 导入另一端。用例包含重复登录、版本冲突、预览回滚、多图顺序、中文长文本、动态范围及固定日期。移动本地版复用同一编解码器。设备测试另行验证系统文件操作。本轮没有复测 MySQL 和 PostgreSQL。

在已完成 Android 构建且仅连接专用空白模拟器时，可从 frontend/android 运行 `./gradlew :app:connectedDebugAndroidTest`。Windows 使用 gradlew.bat。测试创建临时库，验证版本 1 到 2、外键失败整批回滚、长整数和 Activity 重启。额外参数 `-Pandroid.testInstrumentationRunnerArguments.emptyTestWallet=yes` 会在专用空钱包通过真实 Vue 表单新建名为 WalletTest 的模板并重启恢复，不能对个人钱包使用。

本轮 Android 15 模拟器在飞行模式下完成冷启动、SQLite、系统选择和保存工作簿、分享面板、工作簿预览、导入和覆盖安装后数据核对。没有选择分享对象。Android 13 仅检查包内最低版本，未连接真机。Remote 需要可访问且证书受设备信任的 HTTPS 环境才能进行完整验收。

### 本轮验证记录

- Python 全套 56 通过、1 跳过，另跑新增工作台用例 1 通过。Node 19 通过，配置 5 通过，前端 63 通过。契约脚本 6 阶段通过，涵盖 58 个 API 操作的契约检查和跨年季度截断。浏览器离线文件和 IndexedDB 测试在增加季度分组前执行。
- Android 首次组合运行超时，分开执行数据库和界面用例通过。Python 工作簿导入模拟器，强制停止和覆盖安装后，SQLite 完整性检查通过，金额为整数 32109，界面为 ¥321.09。两份导入模板保留 36000 字符描述样例、三列和图表顺序。模拟器导出的工作簿由 Python 和 Node 解析。未穷举全部设备间交换方向。
- 飞行模式下在设置填写 https://wallet.invalid 并保存，显示网络不可用，当前数据源保持 SQLite。未验证有效 HTTPS 服务器的登录、会话恢复和反复成功切换。
- 统一入口构建 Debug APK，apksigner 验证 Android Debug 签名，包内 minSdk 33、targetSdk 36。无签名配置时统一入口拒绝 Release。单独执行 Gradle assembleRelease、bundleRelease 检查编译，产物均未签名，不能发布。

## 升级前基线结果

| 场景 | 结果与范围 |
| --- | --- |
| Vue | vue-tsc 类型检查、服务版和两种离线版构建成功。Vitest 10 个文件 60 项通过，包括文件选择失败和取消、加密 XLSX、旧 WWX 读取、空文件、写入权限和大小异常、错误密码、密文篡改、未来版本及事务失败 |
| 配置 | 4 项通过，覆盖旧开关、显式选择、离线开发地址、离线忽略无效数据库参数和配置错误 |
| Python + SQLite | 56 项通过，1 项仅针对数据库服务器的备份用例跳过。FastAPI 测试客户端有 httpx 弃用提示 |
| Node + SQLite | TypeScript 检查通过，18 项通过，含精度、权限、迁移、加密转换、恢复和事务 |
| MySQL 8.0.31 | 独立临时实例，Python 57 项通过，Node API 10 项通过，Node → Python → Node 读写同一库通过 |
| PostgreSQL 19.0 | 独立临时实例，Python 57 项通过，Node API 10 项通过，Python → Node → Python 读写同一库通过 |
| SQLite 往返 | SQLCipher 4 兼容库 Python → Node → Python，明文库 Node → Python → Node。切换后仍可登录、查询及更新。6 次启动均检查同端口页面、静态资源、API 健康状态、接口集合和退出后端口释放 |
| HTTP 契约 | 40 条路径、56 个方法与路径组合。自动比较两端的操作集合，实发请求覆盖登录、401、422、404、账本 CRUD、账户、快照、分页、净值和文件交换。没有逐个穷举所有端点参数组合 |
| 服务器浏览器 | Chrome 经统一入口登录 FastAPI 和 Fastify，新增、编辑账本，刷新后读取并删除，均通过 |
| 跨模式交换 | 两个后端均导入 Chrome 离线导出的 Excel，并核对负余额。三款浏览器都导入两个后端的 Excel，核对快照金额 |
| 产物检查 | 单个 HTML，无外链脚本及样式，未发现构建时传入的测试口令和测试私有变量值。Vite 提示第三方 Zod 注释及服务版大分包，构建成功 |

数据库服务器完整套件与往返测试分阶段执行。后续补充的 OpenAPI 必填字段断言在 SQLite 上复跑。Python 的服务器专用备份用例已在 MySQL 和 PostgreSQL 实际运行。

原仓库沿用 VITE_EXCEL_MODE=true，在 PATH 中找不到 python、python3 或 py 的环境使用已安装的前端依赖完成离线构建，脚本正常退出。

## 浏览器离线验证

| 浏览器 | 文件 | IndexedDB |
| --- | --- | --- |
| Chrome 161.0.8212.0 | 通过 | 通过 |
| Edge 159.0.4402.55 | 通过 | 通过 |
| Firefox 162.0（Playwright 版） | 通过 | 通过 |

用独立浏览器上下文断网，通过真实 file URL 加载页面。文件版先复制到含中文和空格的临时路径，IndexedDB 版使用另一个含中文和空格的目录。逐页访问总览、账本、账户、快照、收支、分析和设置。创建并编辑账本、新建账户、登记负余额、删除快照。文件版测试 Blob 下载副本、加密保存、刷新回到选择页、错误密码拒绝、正确密码解锁和重新加载。IndexedDB 测试刷新后保留、删除后刷新不再出现及清空。未捕获页面异常、Console error 或 HTTP(S) 请求。

2026-12-14 在三款浏览器中复测加密 .xlsx，验证重新打开后「保存」沿用原密码，「另存为」经确认后输出明文。IndexedDB 导入时密码错误不会覆盖现有数据，输入正确密码后可恢复余额。在 Chrome 中另用模拟文件句柄验证旧 .wwx 首次保存转为加密 .xlsx，原文件不被写入。

用 Windows 桌面版 Excel 16.0 打开 Chrome 离线版「加密保存」的 .xlsx，验证文件有打开密码、共五张工作表，账本名和 -123.45 余额正确。用 Excel 修改账本名、更换含中文的密码并另存，离线钱包用新密码打开后读回修改及负余额。

在三款浏览器中模拟原生选择后读取失败（NotReadableError），确认没有自动弹出第二个选择框。点击「改用普通方式打开」后仅弹出一次并成功打开工作簿。Chrome 另测取消、拒绝访问和快速双击，均只调用一次原生选择器。

2026-12-14 在 Chrome 和 Edge 补测了双击 HTML 保存文件的流程。禁用原生 Map.groupBy 和文件选择 API 后，「保存」下载一次，重新打开 XLSX 后核对余额为 -123.45。模拟文件选择器时，新建钱包连续保存两次只选一次位置。打开 A.xlsx 后依次执行「保存」「另存为」「保存」，写入顺序为 A、B、B，只调用一次位置选择器。本次补测未覆盖 Firefox。

单独运行 standalone 的 `dev` 命令，在 Chrome 中修改临时 Vue 组件，验证 Vite 热更新，无后端请求且没有生成离线 HTML。通过浏览器私有文件系统的真实句柄写入并读回两份工作簿，核对另存为后的修改只出现在 B。

## 复测入口

1. 在根 .env 依次设置三种模式并运行 `.\run.ps1 test`。契约测试前分别执行 `.\run.ps1 build APP_MODE=server BACKEND_TYPE=node` 和 `.\run.ps1 build APP_MODE=server BACKEND_TYPE=python`。Node 类型检查用 `npm --prefix backend/node run build`。
2. 分别把两种离线配置构建到不同目录，例如 dist/standalone、dist/indexeddb。测试脚本使用独立的 Playwright 开发依赖，运行时不需要它。若尚未安装，可运行 `npm install --prefix scripts --no-save --package-lock=false playwright@1.66.0` 并用 `node scripts/node_modules/playwright/cli.js install firefox` 准备 Firefox。使用已安装的 Chrome 和 Edge。
3. 创建一个空的测试交换目录，以下示例使用 work-exchange。脚本会在其中写入测试工作簿，不要使用真实财务数据目录。

```text
node scripts/browser-test.mjs dist/standalone/index.html dist/indexeddb/index.html work-exchange
node scripts/contract-test.mjs work-exchange
node scripts/browser-test.mjs dist/standalone/index.html dist/indexeddb/index.html work-exchange
node scripts/server-browser-test.mjs
```

首次浏览器测试写出 standalone.xlsx，契约测试导入并产生 python.xlsx 与 node.xlsx，第二次浏览器测试读取两份服务器文件。远程数据库套件配置见 DATABASE.md。跨后端数据库服务器往返使用本次单独搭建的临时实例，仓库内 contract-test 默认只使用临时 SQLite。

## 升级前基线的未验证项和限制

- 未在原生 Linux、macOS、Docker、真实 HTTPS 反代、无 Python / Node 的独立电脑上运行。浏览器离线测试在构建进程退出后进行，自动化本身使用 Node。未手动按 Ctrl+C，测试通过父进程断开触发相同的停止流程。
- 未自动操作系统文件选择器或以原生权限覆盖用户文件。自动化使用文件输入和下载降级，句柄复用、取消、权限撤销和写入失败由单元测试覆盖。
- 未逐项验证各浏览器中的全部高级图表、辅助功能、联网参考汇率、历史大库和并发压力。未用生产密钥、生产库或异构历史 SQLCipher 参数测试。
- 旧版 Node 业务代码保留 JavaScript，入口、权限和时间规范使用 TypeScript。OpenAPI 中动态报表只约束核心字段。校验错误的文字及部分类型标签由各端校验器生成。
- 旧版 v1 文件格式只交换五张业务表。登录权限、归档及修订历史、模板、报表和工作簿样式不随文件完整迁移。IndexedDB 为明文，请定期使用「加密保存」。


版本包验证、网络隔离和实测范围见[离线交付验收记录](OFFLINE_REPORT.md)。
