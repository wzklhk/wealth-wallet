# 离线部署 / Offline deployment

[中文](#中文) · [English](#english) · [构建与清理 / Build](BUILD.md) · [发布 / Release](RELEASE.md) · [CI/CD](CICD.md) · [验证 / Verification](OFFLINE_REPORT.md)

## 中文

### 选包与构建

源码部署适用于开发和自行构建。版本包部署只需解压、配置、启动。版本号统一取根目录 `VERSION`，正式产物按版本与平台分层存放在 `release/<version>/<windows|linux|standalone|android>/`（GitHub Release 页面平铺提供全部 10 个主版本包、独立 `wealth-wallet.html`、`manifest.json` 和 `SHA256SUMS`）。按平台选 `wealth-wallet-<version>-server-<node|python>-<windows|linux>-x64-<runtime|self-contained>`，Windows 用 ZIP，Linux 用 TAR.GZ。不要混用平台、后端或 CPU 架构。

| 版本 | 目标机要求 |
| --- | --- |
| runtime | 安装与 `app/build.json` 匹配的 x64 运行时。Node 同主版本且至少 22.13，本次为 24.11.1。CPython 同主次版本，Windows 本次 3.12.4，Linux 本次 3.11.15 |
| self-contained | 包含上述对应运行时，无需 Node、Python、npm、pip 或编译环境 |
| standalone | 现代浏览器，解压后直接打开 index.html，文件版保存 XLSX，IndexedDB 版需定期导出 |
| android | Android 13+，安装 APK。本地模式无需网络，远程模式在应用内配置 HTTPS 地址。调试包与正式签名包不可互相覆盖安装 |

两类服务包都需要系统库。建议 Windows 10/11 x64 和 Microsoft VC++ 2015–2022 x64 运行库，Linux 使用与构建环境相同的 Ubuntu 24.04 x64、glibc 2.39、libstdc++、libgcc 和常规系统库。其他发行版需另测。不支持直接换成 Alpine/musl、ARM64 或自由线程 CPython。Linux 的 runtime 包使用带 sqlite3、ssl 的完整 CPython。新增平台应在对应平台构建、检查原生库并加入矩阵。

开发机安装 Git、官方 Node 24 发行包（保留 LICENSE）和 npm。Python 构建另需完整 CPython 3.11+、venv、pip。Linux 自包含包使用可迁移的 python-build-standalone，可在准备依赖前用 `uv python install 3.12` 和 `"$(uv python find --managed-python 3.12)" -m venv .venv`。Windows 使用标准 python.org 安装目录。使用全新构建环境以免引入本机自定义标准库。Android 需要 JDK 21 与 [SDK 36 和签名配置](ANDROID.md)。

```bash
git clone https://github.com/wzklhk/wealth-wallet.git
cd wealth-wallet
node scripts/run.mjs prepare APP_MODE=server BACKEND_TYPE=node
node scripts/run.mjs dev APP_MODE=server BACKEND_TYPE=node
# 停止开发服务后执行 / Stop the dev process before continuing
node scripts/run.mjs build APP_MODE=server BACKEND_TYPE=node
node scripts/run.mjs start APP_MODE=server BACKEND_TYPE=node
node scripts/run.mjs package APP_MODE=server BACKEND_TYPE=node --variant runtime
node scripts/run.mjs package APP_MODE=server BACKEND_TYPE=python
node scripts/run.mjs package APP_MODE=standalone STANDALONE_STORAGE=file
node scripts/run.mjs package APP_MODE=android ANDROID_BUILD_TYPE=debug
node scripts/run.mjs release --skip-android
node scripts/run.mjs release --target node --clean
node scripts/run.mjs clean --all --dry-run
node scripts/run.mjs clean APP_MODE=server BACKEND_TYPE=node
```

以上命令的 `node scripts/run.mjs` 可替换成 Windows 的 `.\run.ps1` 或 Linux 的 `bash run.sh`。源码入口的配置和首次密码见 [DEPLOYMENT](DEPLOYMENT.md)。空库首次运行如需自动写入根 `.env`，先在其中配置模式与后端，再运行不带覆盖参数的 `start`。开发时可通过 npm ci 在 frontend 和 backend/node 安装锁定依赖，在 backend/python 使用虚拟环境执行 `python -m pip install ".[test]"`。`dev` 使用 Vite 热更新和代理，改后端后重启。`build` 生成 `dist/runtime-node` 或 `dist/runtime-python`（不生成发布归档），`start` 不安装、不重建。`package` 在隔离临时目录构建、校验并生成归档（默认同时产出 `runtime` 与 `self-contained`，可用 `--variant` 指定其一）及 `release/<version>/manifest.json`、`SHA256SUMS`。`release` 默认忽略 `.env` 目标限制，构建当前系统支持的全部目标并执行离线启动验证（支持 `--skip-android` 与 `--target`）。`clean` 基于受管清单安全清理产物，支持 `--build`、`--release`、`--all`、`--version`、`--dry-run`，绝不删除数据库、配置、密钥和未指定的历史版本。详见 [BUILD.md](BUILD.md)。

### 在离线机器启动

先用可信渠道获取 SHA256SUMS。Windows 用 `Get-FileHash -Algorithm SHA256 .\包名.zip` 比对，Linux 在归档目录执行 `sha256sum -c --ignore-missing SHA256SUMS`。将指定包解压到独立、可写的短路径，支持中文和空格。首次进入解压目录执行下列对应命令。已有配置时跳过复制。

```powershell
if (!(Test-Path config/wallet.env)) { Copy-Item config/wallet.env.example config/wallet.env }
.\start.bat
```

```bash
umask 077
cp -n config/wallet.env.example config/wallet.env
./start.sh
```

启动前按需修改 UTF-8 的 `config/wallet.env`，每行 KEY=VALUE。进程变量优先。默认 BACKEND_HOST=127.0.0.1、BACKEND_PORT=8888，打开 http://127.0.0.1:8888 。页面、/api/health、/docs 同端口。生产远程访问需配置 TLS 反向代理和 APP_ENV=server。不要公开程序根目录。生成的管理员 admin 初始密码和数据库口令写入配置文件，限制访问。勿将密码放入命令行或版本包。

DATABASE_URL 默认为 `sqlite:///data/wealth_wallet.db`，可使用 `sqlite:///D:/钱包 数据/wallet.db` 或 `sqlite:////srv/wallet/wallet.db`。BACKUP_DIR 默认 backups。相对路径以部署根目录为基准。加密默认开启，旧库需保持原 SQLITE_ENCRYPTION 与 SQLITE_PASSWORD。SQLite 一般留空 MIGRATION_DATABASE_URL。日志输出终端，按需由服务管理器收集。汇率在线查询由用户触发，断网时可手填。Excel、图表、登录和账本操作不依赖外部服务。

### 升级与排错

按 Ctrl+C 停止并确认进程退出，完整备份配置、数据库目录（含可能的 WAL、SHM）和备份目录。新包解压到新目录，只迁移配置和持久化文件，检查外部绝对路径。不要在 app、runtime 下存数据，不要将不同版本的程序文件混合。启动会检查 alembic_version，已知旧版 SQLite 迁移前产生 before-upgrade 备份。失败时保留日志，停止新进程，恢复升级前整套文件和旧程序，勿手改版本号。跨后端切换也须先停服。

端口占用时变更 BACKEND_PORT。配置缺失先找回原配置，新库才复制模板。打不开数据库时确认读写权限、加密方式、原口令和磁盘空间。无法加载原生模块时核对平台、运行时、系统库与校验值，重新完整解压。缺少构建时在开发机重新 build 或 package。生产机无需访问依赖源。

## English

### Source and build

Use the commands above in a Git checkout with official Node 24 and npm. For Python add CPython 3.11+, venv and pip. Create a clean venv from uv-managed relocatable CPython on Linux before packaging. Use a full python.org installation on Windows. Run prepare for dependencies, or npm ci in frontend and backend/node and pip install ".[test]" inside backend/python with the venv active. Use dev for Vite hot reload and the API proxy. Restart the backend after backend edits. Source commands use the root .env and FRONTEND_PORT. For first-run credential generation set the mode and backend there and invoke start without command-line overrides.

Build produces `dist/runtime-node` or `dist/runtime-python` without release archives. Start reuses the selected output. Package builds both server variants (or `--variant runtime|self-contained`) into `release/<version>/<windows|linux>/` and updates `manifest.json` and `SHA256SUMS` incrementally. Release ignores `.env` target restrictions (`--skip-android` or `--target <node|python|standalone|android>`), runs tests, verifies extracted archives offline, and commits atomically on success. Clean (`--build`, `--release`, `--all`, `--version <semver>`, `--dry-run`) removes only allowlisted managed artifacts while retaining user databases, `.env`, signing keys, and historical versions. Windows and Linux wrappers accept identical arguments.

### Offline installation

Verify SHA256SUMS against a trusted copy. On Windows use Get-FileHash and extract the ZIP. On Linux use sha256sum and tar -xzf. Use a dedicated writable folder. Runtime-dependent packages need the Node major or CPython major.minor in app/build.json, including standard sqlite3 and ssl for Python. This build uses Node 24.11.1, Windows CPython 3.12.4 and Linux CPython 3.11.15. Self-contained packages include the matching interpreter. Neither variant needs package managers, build tools or network access.

Target x64 Windows 10/11 with the Visual C++ 2015–2022 runtime or Ubuntu 24.04 x64 with glibc 2.39, libstdc++ and libgcc. Other distributions require testing. Do not mix Windows, Linux, musl, ARM or free-threaded Python builds. Use the PowerShell or shell block above once. Edit config/wallet.env before starting. Environment variables take precedence. Run start.bat or ./start.sh from any directory. Visit http://127.0.0.1:8888 and check /api/health. Protect the config containing generated ADMIN_PASSWORD and SQLITE_PASSWORD. Use TLS and APP_ENV=server behind a reverse proxy for remote access.

Set BACKEND_HOST and BACKEND_PORT for the listener. DATABASE_URL defaults to sqlite:///data/wealth_wallet.db and BACKUP_DIR to backups, relative to the extracted folder. Absolute examples are shown above. Log output goes to the console. For upgrades, stop the service and back up the entire state including database sidecars and configuration. Extract separately and transfer state only. Preserve absolute paths and encryption settings. Never store state in app or runtime. Recognized old SQLite revisions trigger a pre-migration backup. On failure stop and restore the complete snapshot with the old program.

For conflicts change the port. Recover existing configuration before opening an encrypted database. Check permissions, free space, password, architecture and native libraries if startup fails. Re-extract damaged packages or rebuild on the development host. Reference rates are optional and can be entered manually. Standalone ZIP runs via file:// with XLSX or browser storage. Android 13+ uses bundled assets and local storage or a configured HTTPS server. Use JDK 21, SDK 36 and Build Tools 35.0.0 to build the APK. Keep the same signing key for upgrades.
