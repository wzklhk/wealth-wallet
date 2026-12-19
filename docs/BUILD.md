# 构建与清理指南 / Build & Clean Guide

[中文](#中文) · [English](#english)

## 中文

### 1. 统一命令入口与配置优先级

Windows 与 Linux 共享同一套命令语义。`run.ps1` 与 `run.sh` 仅负责启动 Node.js 并透传参数，所有参数解析、边界校验与构建逻辑统一位于 `scripts/run.mjs`、`scripts/run-args.mjs` 与 `scripts/delivery.mjs`。

| 命令 | 说明 | 常用选项 |
| --- | --- | --- |
| `dev` | 启动开发模式（Vite 热更新 + 所选后端或纯前端） | `APP_MODE=...` `BACKEND_TYPE=...` |
| `prepare` | 按锁文件安装并校验前后端依赖 | `APP_MODE=...` `BACKEND_TYPE=...` |
| `build` | 仅构建当前指定目标到 `dist/`（不生成 `release/` 归档包） | `--clean` |
| `start` | 直接启动已有构建产物（不重新安装依赖、不重跑构建） | `APP_MODE=...` `BACKEND_TYPE=...` |
| `test` | 执行版本号一致性、脚本安全、后端与前端测试 | `APP_MODE=...` `BACKEND_TYPE=...` |
| `package` | 构建、校验并打包当前指定目标到 `release/<version>/` | `--variant runtime\|self-contained\|all`、`--clean` |
| `release` | 忽略 `.env` 目标限制，构建、测试、打包并离线验证全部或指定目标 | `--target node\|python\|standalone\|android\|all`、`--skip-android`、`--clean` |
| `clean` | 安全清理受管理的构建产物或版本包 | `--build`、`--release`、`--all`、`--version <semver>`、`--dry-run` |
| `migrate` | 执行数据库迁移（仅 `APP_MODE=server`） | `MIGRATION_DATABASE_URL=...` |
| `demo` | 在已迁移的空库中显式写入演示数据 | `--language en\|zh-CN` |
| `help` | 显示完整命令帮助 | `-h`、`--help` |

配置优先级从高到低为：

`命令行 KEY=VALUE > 系统环境变量 > .env > 默认配置`

命令行传入的 `KEY=VALUE` 仅对当前进程及其子进程生效，绝不写回或改动根目录 `.env`。

### 2. 开发环境启动与生产构建（`dev` / `prepare` / `build` / `start`）

```powershell
# Windows 开发模式
.\run.ps1 dev APP_MODE=server BACKEND_TYPE=node
.\run.ps1 dev APP_MODE=server BACKEND_TYPE=python
.\run.ps1 dev APP_MODE=standalone

# Windows 生产构建（仅输出至 dist/，不生成发布压缩包）
.\run.ps1 build APP_MODE=server BACKEND_TYPE=node
.\run.ps1 build APP_MODE=server BACKEND_TYPE=python
.\run.ps1 build APP_MODE=standalone
.\run.ps1 build APP_MODE=android
.\run.ps1 build --clean APP_MODE=server BACKEND_TYPE=node

# 启动已有构建产物
.\run.ps1 start APP_MODE=server BACKEND_TYPE=node
```

```bash
# Linux 等效命令
bash run.sh prepare APP_MODE=server BACKEND_TYPE=python
bash run.sh build --clean APP_MODE=server BACKEND_TYPE=python
bash run.sh start APP_MODE=server BACKEND_TYPE=python
```

### 3. 指定目标打包与全量交付（`package` / `release`）

- `package` 只针对当前指定目标打包：
  - Server 模式默认同时生成 `runtime` 与 `self-contained` 两种版本包，可通过 `--variant runtime` 或 `--variant self-contained` 单独生成其一。
  - Standalone 模式从单次前端构建产物同时生成 `wealth-wallet-<version>-standalone.zip` 与独立 `wealth-wallet.html`（字节级完全一致）。
  - Android 模式打包对应 APK。
- `release` 为完整版本交付命令：
  - 默认忽略 `.env` 中 `APP_MODE` 与 `BACKEND_TYPE` 的目标限制，构建当前操作系统支持的全部目标（Server Node 双包、Server Python 双包、Standalone、正式签名 Android APK）。
  - 本地无正式签名证书或 Android SDK 时，使用 `--skip-android` 显式跳过 Android。
  - CI 矩阵或定向交付可通过 `--target node|python|standalone|android` 执行单目标完整测试、打包与离线启动验收。
  - 本地 `release` 不创建 Git Tag、不推送代码、不发布 GitHub Release、不部署 GitHub Pages。

```powershell
.\run.ps1 package APP_MODE=server BACKEND_TYPE=node --variant runtime
.\run.ps1 package APP_MODE=server BACKEND_TYPE=python --variant self-contained
.\run.ps1 package APP_MODE=standalone
.\run.ps1 release --skip-android
.\run.ps1 release --target node --clean
```

### 4. 规范产物目录结构与原子替换

```text
dist/
  runtime-node/          # Node 服务端完整生产运行目录
  runtime-python/        # Python 服务端完整生产运行目录
  standalone/            # Standalone 单文件 index.html
  android/               # Android APK / AAB 构建输出

release/
  0.1.0/
    windows/             # Windows x64 Node / Python runtime 与 self-contained ZIP
    linux/               # Linux x64 Node / Python runtime 与 self-contained TAR.GZ
    standalone/          # wealth-wallet-0.1.0-standalone.zip 与 wealth-wallet.html
    android/             # wealth-wallet-0.1.0-android.apk
    manifest.json        # 多产物构建元数据清单
    SHA256SUMS           # 标准 sha256sum 校验文件（无循环哈希依赖）
```

所有构建与打包均在 `dist/.tmp/<task>-*` 隔离临时目录内完成构建与校验，仅在验证通过后通过带备份回滚的原子替换更新 `dist/` 与 `release/<version>/` 对应目标；若中途失败或遇到文件占用，自动回滚并保留之前可用的版本包。同一版本增量打包仅更新对应目标记录，不会覆盖其他后端、操作系统或历史版本。

### 5. `clean` 安全清理机制

| 命令 | 清理范围 |
| --- | --- |
| `.\run.ps1 clean` | 按当前 `APP_MODE`、`BACKEND_TYPE` 与平台清理对应 `dist/` 目标及当前版本对应 `release/<version>/` 产物 |
| `.\run.ps1 clean --build` | 清理全部受管理的 `dist/` 构建产物与 `dist/.tmp` 临时打包目录，保留 `release/` |
| `.\run.ps1 clean --release` | 清理当前版本 `release/<currentVersion>/` 下的全部受管理发布包，保留历史版本与 `dist/` |
| `.\run.ps1 clean --all` | 清理全部受管理 `dist/` 构建产物、临时目录及当前版本发布包（默认保留历史版本） |
| `.\run.ps1 clean --release --version 0.1.0` | 仅清理明确指定语义化版本的受管理发布产物 |
| `.\run.ps1 clean --all --dry-run` | 仅预览计划删除的文件/目录及预计释放空间，不改动任何文件 |

安全边界保证：
- 基于路径白名单、构建标记（`build.json` / `.wallet-managed.json` / `data-wallet-standalone`）与 `manifest.json` 识别受管文件。
- 严格校验并拦截路径穿越、绝对路径注入、空路径、项目根目录、符号链接（Symlink）、Windows 目录联接（NTFS Junction）以及与 `DATABASE_URL`、`BACKUP_DIR`、`ANDROID_KEYSTORE_PATH` 重叠的路径。
- 绝不删除数据库（`*.db`、`*.sqlite*`）、`data/`、`backups/`、`.env`、`wallet.env`、Excel 工作簿（`*.xlsx`、`*.wwx`、`*.csv`）、Android 签名密钥（`*.jks`、`*.keystore`、`*.p12`、`*.pfx`、`*.pem`、`*.key`）、`node_modules`、`.venv`、Git 仓库、未指定的历史版本以及构建目录内无法确认归属的用户自定义文件（保留并输出 `WARN:` 提示）。
- 支持幂等重复执行，目标不存在时正常退出（退出码 0）。

### 6. 打包失败排查

1. **Node `self-contained` 提示缺少 `LICENSE`**：请使用包含 `LICENSE` 文件的官方 Node.js 24 便携版或标准安装包。
2. **Linux Python `self-contained` 提示需使用 `uv managed CPython`**：系统自带 Python 通常依赖发行版动态路径，Linux 自包含打包前执行 `uv python install 3.12 && "$(uv python find --managed-python 3.12)" -m venv .venv`。
3. **Android `release` 预检失败**：核对 `JAVA_HOME`（须为 JDK 21）、`ANDROID_HOME`（已安装 `platforms;android-36` 与 `build-tools;35.0.0`）以及四项正式签名环境变量；本地仅验证服务端与离线网页时追加 `--skip-android`。
4. **Windows 文件占用（`EBUSY` / `EPERM`）**：停止正在运行的 `start.bat`、测试服务或打开归档包的解压软件后重试 `.\run.ps1 package --clean`。

---

## English

`run.ps1` and `run.sh` forward all arguments to `scripts/run.mjs`. Configuration precedence is `CLI KEY=VALUE > environment variables > .env > defaults`, without mutating `.env`.

- **`build`** compiles only the selected target into `dist/` (`runtime-node`, `runtime-python`, `standalone`, `android`).
- **`package`** builds, validates in an isolated temporary staging directory (`dist/.tmp/`), and archives the selected target into `release/<version>/<windows|linux|standalone|android>/`, updating `manifest.json` and `SHA256SUMS` incrementally (`--variant runtime|self-contained|all`).
- **`release`** ignores `.env` target restrictions and builds, tests, packages, and runs offline verification across targets (`--target node|python|standalone|android|all`, `--skip-android`, `--clean`).
- **`clean`** safely removes only allowlisted, marker-verified artifacts (`--build`, `--release`, `--all`, `--version <semver>`, `--dry-run`), rejecting path traversal, symlinks, and Windows NTFS junctions while preserving databases, `.env`, keystores, historical releases, and unrecognized user files.
