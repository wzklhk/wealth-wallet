# 财富钱包（Wealth Wallet）

[![Open in Colab](https://colab.research.google.com/assets/colab-badge.svg)](https://colab.research.google.com/github/wzklhk/wealth-wallet/blob/main/colab.ipynb)

同一套 Vue 页面支持 FastAPI、Fastify、浏览器离线 HTML 和 Android 13+。账本以余额快照为核心，支持多币种、资产负债、历史净值与收支分析。

[在线打开文件版](https://wzklhk.github.io/wealth-wallet/) · [下载离线版](https://github.com/wzklhk/wealth-wallet/releases/latest)

文件版在浏览器本地读取和保存工作簿，无需登录，账本不会上传到 GitHub。需要断网使用时，下载 HTML 后双击打开。

## 选择交付方式 · Deployment

[中文与英文部署指南 / Deployment guide](docs/OFFLINE.md) · [构建与清理 / Build & Clean](docs/BUILD.md) · [版本与发布 / Release](docs/RELEASE.md) · [CI/CD 工作流](docs/CICD.md)

开发者可从 Git 源码构建。生产使用对应平台的 `runtime` 包（预装匹配的 Node 或 CPython）或 `self-contained` 包（内置运行时）。解压后复制 `config/wallet.env.example` 为 `config/wallet.env`，执行 `start.bat` 或 `./start.sh`。独立 HTML 可下载 `wealth-wallet.html` 或解压 `standalone.zip` 后直接双击，Android 安装正式签名 APK。

Build from Git for development. For offline servers, extract the matching runtime-dependent or self-contained archive. Copy the configuration template as described above and run the platform launcher. No production install or compilation is required.

## 快速启动

在 [Google Colab](colab/README.md) 选择 CPU，审查代码后按顺序执行或 Run All。默认使用 Python 和临时加密库，按提示输入并另存密钥和初始密码。需要持久化时先在第 2 节开启 Drive。登录后可直接在 Notebook 查询模板、查看趋势和交换 Excel。结束时执行 `wallet.stop()` 并确认备份成功。异常断开可能丢失未备份的更改。

在项目根目录配置 `.env`。首次安装可参考 [.env.example](.env.example)，升级时只合并需要的键，保留已有数据库地址和密码。Windows 运行 `.\run.ps1`，Linux 或 macOS 运行 `bash run.sh`。

临时切换模式时，直接追加 `KEY=VALUE`。参数可放在子命令前后，省略子命令时使用默认流程。

```powershell
.\run.ps1 APP_MODE=standalone
.\run.ps1 build APP_MODE=standalone STANDALONE_STORAGE=indexeddb
.\run.ps1 APP_MODE=server BACKEND_TYPE=node dev
```

```bash
bash run.sh APP_MODE=standalone
bash run.sh build APP_MODE=android ANDROID_BUILD_TYPE=debug
bash run.sh APP_MODE=server BACKEND_TYPE=python dev
```

优先级从高到低为命令行、当前环境、`.env`、程序默认值。命令行覆盖仅对这次运行及其子进程生效，不写回 `.env`。已生成的构建产物会保留本次构建选项。首次启动空库需要生成密码时，请先按原方式无覆盖启动，或通过环境变量预设所需密码。详见[临时配置](docs/DEPLOYMENT.md#临时配置)。

| 示例 | APP_MODE | BACKEND_TYPE | 使用方法 |
| --- | --- | --- | --- |
| [Python](docs/examples/python.env) | server | python | 浏览器访问 http://127.0.0.1:8888 |
| [Node.js](docs/examples/node.env) | server | node | 使用同一前端地址 |
| [Colab 环境](colab.ipynb) | server 或 standalone | 默认 python，可选 node | Notebook 内交互或导出单文件 |
| [离线](docs/examples/standalone.env) | standalone | 忽略 | 双击 dist/standalone/index.html |
| [Android](docs/ANDROID.md) | android | 忽略 | 默认构建 Debug APK，安装后默认使用私有 SQLite |

[Android 构建和连接](docs/ANDROID.md) · [Excel v2 迁移](docs/EXCEL_SCHEMA.md) · [分析模板和日期](docs/FINANCIAL_ANALYSIS.md)

从源码构建使用 Node.js 22.13+ 和 npm，建议 Node 24。只有 Python 服务需要 Python 3.11+ 和 venv。首次准备依赖需要网络。默认后端为 Python。运行 `default` 或 `start` 时，Python 和 Node.js 均直接托管 `dist/runtime-<backend>/app/dist/server`，页面、`/api` 和 `/docs` 共用 http://127.0.0.1:8888。只有 `dev` 会启动 Vite，将 `/api` 转发到默认端口 8000。运行期间保持终端开启，按 Ctrl+C 停止。

空库首次启动生成管理员 admin。可预设 ADMIN_PASSWORD，未设置时到根 .env 查看生成值。默认 SQLite 使用 SQLCipher，请另行备份 SQLITE_PASSWORD 和数据库。切换后端前先停服并备份，保留原连接与密码，仅改 BACKEND_TYPE。支持 MySQL 和 PostgreSQL。

## 离线使用

默认 STANDALONE_STORAGE=file，打开 .xlsx 或新建钱包。先保存表单，再保存文件。新建钱包第一次点「保存」时选择位置，此后直接写回当前文件。「加密保存」生成可在 Excel 中输入密码打开的 .xlsx，后续「保存」沿用密码。「另存为」生成明文 .xlsx 并切换到新文件。旧 .wwx 仍可打开，保存时会转为加密 .xlsx。浏览器不支持原地写入时会下载副本。STANDALONE_STORAGE=indexeddb 会在本浏览器自动保存，仍需定期导出。离线构建完成后终端可关闭，单个 HTML 可复制到其他计算机。详见[离线指南](docs/STANDALONE.md)。

## 目录与命令

```text
VERSION                 项目唯一语义化版本号来源
frontend/android/       Capacitor、原生桥和 Gradle Wrapper
frontend/src/           views、components、store、services、repositories、config、excel
backend/python/         app、migrations、tests、pyproject.toml
backend/node/           src、tests、package.json、tsconfig.json
shared/                 contracts、schemas、domain
scripts/                run.mjs、delivery.mjs、version.mjs、release-verify.mjs、契约与离线测试
.github/workflows/      ci.yml、package.yml、deploy-pages.yml、release.yml
colab/、colab.ipynb     运行时、加密备份、认证分析与 Notebook
docs/                   构建、发布、CI/CD、部署、迁移、接口、架构和回归说明
dist/                   runtime-node、runtime-python、standalone 和 android（自动生成）
release/<version>/      windows、linux、standalone、android、manifest.json 与 SHA256SUMS
data/、backups/         默认数据库和备份（按需生成）
.env、run.ps1、run.sh   统一配置与启动入口
```

| 辅助命令 | 服务模式 | 离线 / Android 模式 |
| --- | --- | --- |
| default 或无参数 | 检查端口和依赖、迁移、构建并运行 | 构建、检查、退出 |
| prepare | 准备前后端依赖 | 准备前端依赖 |
| build (`--clean`) | 生成 `dist/runtime-<backend>` 生产运行目录（不打压缩包） | 生成单文件 HTML 或 `dist/android` 产物 |
| package (`--variant`, `--clean`) | 构建并归档 `runtime` / `self-contained` 到 `release/<version>/` | 归档 `standalone.zip` + `wealth-wallet.html` 或 APK |
| release (`--target`, `--skip-android`, `--clean`) | 忽略 `.env` 目标限制，全量或定向测试、构建、打包并离线验证 | 包含在全量交付或 `--target standalone\|android` 中 |
| clean (`--build`, `--release`, `--all`, `--version`, `--dry-run`) | 安全清理受管理产物，保护数据库、配置、密钥和历史版本 | 清理受管理的 HTML / APK 与对应版本包 |
| start | 直接启动已有生产构建产物 | 打开已有独立 HTML |
| dev | 启动 API 与 Vite 前端热更新 | 仅启动 Vue / Vite 热更新，默认 http://127.0.0.1:8888 |
| test | 版本一致性、脚本安全、所选后端与前端测试 | 版本一致性与前端测试 |
| migrate / demo | 升级数据库 / 对已迁移空库显式生成示例 | 拒绝数据库操作 |
| help | 显示完整命令与参数帮助 | 显示完整命令与参数帮助 |

例如 `.\run.ps1 test`、`.\run.ps1 package APP_MODE=server BACKEND_TYPE=node --variant runtime`、`.\run.ps1 release --skip-android` 或 `bash run.sh clean --all --dry-run`。另见[构建与清理](docs/BUILD.md)、[版本与发布](docs/RELEASE.md)、[CI/CD](docs/CICD.md)、[架构与差异表](docs/ARCHITECTURE.md)、[部署](docs/DEPLOYMENT.md)、[数据库](docs/DATABASE.md)、[迁移](docs/MIGRATION.md)、[API](docs/API_CONTRACT.md) 和[验证](docs/TESTING.md)。

## 使用说明

在「账本」中新建或编辑账本时，可选择常用 Emoji，也可以输入或粘贴自选 Emoji。图标保存后会显示在账本卡片、财富总览和分析页面，选择「默认图标」即可恢复。

在「账户」中新建或编辑账户时可以选择账户币种，账户列表会显示所选币种。单笔或批量新增快照时默认使用账户币种，也可以为该笔快照另选币种。变更账户币种后，历史快照继续使用各自实录的币种和金额。

「余额快照」页面直接显示历史快照，按日期从新到旧排列。同一天的记录集中在一张卡片里，点击日期可展开或收起明细。可按账本和账户筛选，并逐笔查看、编辑或删除。有写入权限的用户可点击「新增快照」登记一个账户的余额，或点击「批量登记余额」在同一天登记多个账户。欠款填写负数，例如信用卡欠款 500 元填 `-500`。账本所有者可在账本页面分配成员角色。

所有已登录用户都可在「设置 → 汇率 → 录入汇率」手动填写共享汇率，也可点击「获取汇率」联网填入参考报价，再确认保存。只有系统管理员可以修正已有汇率。

内置 `admin` 的默认显示名为 `Administrator`。在「设置 → 账号管理 → 个人资料」可查看资料，点击「修改」后可编辑，再选择保存或取消。管理员可在「设置 → 账号管理 → 工作区用户」创建账号、按账本分配所有者、编辑者或查看者角色，以及调整或撤销已有授权。系统管理员可管理所有账本的快照，普通账号的操作范围由账本角色决定。

估值使用统计日当天或更早的最近一笔快照。统计日及以前没有快照时，账户余额按 0 计入，账户明细保留「无快照」状态。

「财富总览」和「财务分析」共用「查询条件」面板。展开后可设置查询时间、账本、账本类型、账户类型、账户和折算币种。可手动填写起始日期和终止日期，也可选择快捷范围或输入最近的天、周、月、季度或年数来自动填写两端日期。趋势图可按日、按周、按月、按季度或按年显示，默认按月。「重置条件」恢复表单默认值，点击「应用条件」后更新统计并折叠面板。

「财务分析」首次打开是空白工作台。通过「新建图表」可配置名称、图表类型、指标与图例。柱状图、折线图和面积图可显示各期的资产负债、各账本净资产、收支或资产构成。饼图和矩形树图显示所选终止日期的资产构成，百分比堆积面积图显示各期的资产占比。图表可编辑、移除或调整顺序。图表配置和单列、两列、三列布局按登录用户保存在当前浏览器。

点击「保存到指定模板」，输入新名称，即可将表单中的查询条件、图表配置、排序和布局保存为新模板。新模板会成为当前模板，原模板保持不变。选择或新建模板后，点击「保存模板」会直接更新当前模板。没有选中模板时，「保存模板」不可用。

模板跟随当前数据源，服务端按登录用户隔离。文件模式请再保存工作簿。下次进入「财务分析」，从「选择模板」恢复并重新查询。固定日期保持原值，相对时间按本次执行日重新计算，粒度独立保存。应用查询条件、编辑图表或调整布局后，当前模板仍保持选中。

财务分析桌面端采用左右两栏。左栏可搜索和恢复模板，也可点击模板旁的删除按钮并确认删除。删除当前模板后，分析区仍保留已打开的图表和查询条件。分隔线上的箭头可折叠或展开列表，拖动分隔线可调整宽度。查询条件、保存操作和图表位于右栏。窄屏下，模板列表位于分析区上方。

「账本」和「财务分析」都可切换单列、两列或三列，空列会保留。两页的布局按登录用户分别保存在当前浏览器。

界面支持简体中文和英文。登录页右上角的语言下拉框会记住浏览器的选择。登录后在页面右上角选择语言会保存到当前账户，也可在「设置 → 个人资料」中修改。

## 开发验证

从根目录运行 `.\run.ps1 test` 和 `.\run.ps1 build`。在 Linux 或 macOS 中将 `.\run.ps1` 替换为 `bash run.sh`。需要手动迁移时运行 `.\run.ps1 migrate`。升级旧版前请先停服并备份数据库和原口令。

如需试用样例，在数据库模式下将 `DATABASE_URL` 指向单独的空库，先运行 `.\run.ps1 migrate`，再通过环境变量设置 8–128 个字符的 `DEMO_PASSWORD`，运行 `.\run.ps1 demo`，最后用 `.\run.ps1` 启动并以 `demo` 登录。
