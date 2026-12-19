# 版本管理与发布流程 / Versioning & Release Guide

[中文](#中文) · [English](#english)

## 中文

### 1. 唯一版本号来源（`VERSION`）

根目录 `VERSION` 文件是项目唯一版本号权威来源（例如 `0.1.0`）。所有组件统一读取或校验该版本：

- 前端构建注入：`import.meta.env.WALLET_VERSION`（`frontend/vite.config.ts`）与 `frontend/package.json`
- Node 后端与 OpenAPI：`backend/node/src/app.js`、`backend/node/package.json`、`shared/contracts/openapi.json`
- Python 后端与 FastAPI 文档：`backend/python/app/main.py`、`backend/python/pyproject.toml`
- Android 版本：`versionName` 自动对齐 `VERSION`；`versionCode` 按语义化版本单调递增规则自动派生（亦可通过 `ANDROID_VERSION_CODE` 显式覆盖）
- 交付归档、包内 `VERSION`、`manifest.json`、Git Tag 与 GitHub Release

支持标准 Semantic Versioning 及 Git Tag：

- 稳定版本：`0.1.0`、`0.1.1`、`0.2.0`、`1.0.0` → Tag：`v0.1.0`、`v0.1.1`、`v0.2.0`、`v1.0.0`
- 候选版本（RC）：`1.0.0-rc.1`、`1.0.0-rc.2` → Tag：`v1.0.0-rc.1`、`v1.0.0-rc.2`

使用 `scripts/version.mjs` 统一检查或升级版本（正常构建过程绝不自动改动跟踪文件，保持 Git 工作区干净）：

```bash
# 检查所有清单与 VERSION（及可选 Git Tag）是否一致
node scripts/version.mjs check
node scripts/version.mjs check --tag v0.1.0

# 升级并同步全部版本字段
node scripts/version.mjs set 0.2.0
```

### 2. Android `versionCode` 递增规则

未显式指定 `ANDROID_VERSION_CODE` 时，`scripts/version.mjs` 按 `major * 10_000_000 + minor * 100_000 + patch * 1_000 + stageOffset` 自动计算（上限 `200.99.99` < Android `2,100,000,000`）：

- `alpha.N`：`100 + N`（如 `0.1.0-alpha.1` → `100101`）
- `beta.N`：`300 + N`（如 `0.1.0-beta.1` → `100301`）
- `rc.N`：`500 + N`（如 `0.1.0-rc.1` → `100501`，`1.0.0-rc.1` → `10000501`）
- 正式稳定版：`900`（如 `0.1.0` → `100900`，`0.1.1` → `101900`，`1.0.0` → `10000900`）

这保证了从 `rc.1` → `rc.2` → 正式版 → 补丁版 → 次版本 → 主版本的每一次升级均可直接覆盖安装。若同版本号需紧急重打渠道包，可通过环境变量 `ANDROID_VERSION_CODE` 指定更大的整数。

### 3. 完整正式发布产物清单（以 `0.1.0` 为例）

GitHub Actions `release.yml` 正式发布共上传 **13 个附件**（10 个主要交付包 + 1 个兼容独立 HTML + 2 个元数据校验文件）：

1. `wealth-wallet-0.1.0-server-node-windows-x64-runtime.zip`
2. `wealth-wallet-0.1.0-server-node-windows-x64-self-contained.zip`
3. `wealth-wallet-0.1.0-server-python-windows-x64-runtime.zip`
4. `wealth-wallet-0.1.0-server-python-windows-x64-self-contained.zip`
5. `wealth-wallet-0.1.0-server-node-linux-x64-runtime.tar.gz`
6. `wealth-wallet-0.1.0-server-node-linux-x64-self-contained.tar.gz`
7. `wealth-wallet-0.1.0-server-python-linux-x64-runtime.tar.gz`
8. `wealth-wallet-0.1.0-server-python-linux-x64-self-contained.tar.gz`
9. `wealth-wallet-0.1.0-standalone.zip`
10. `wealth-wallet-0.1.0-android.apk`（正式签名 APK）
11. `wealth-wallet.html`（与 `standalone.zip` 内 `index.html` 复用同一次构建，字节级一致）
12. `manifest.json`（包含全部产物的 `projectName`、`version`、`gitCommit`、`gitBranch`、`gitDirty`、`buildTime`、`platform`、`architecture`、`backend`、`runtimeVersion`、`packageType`、`fileName`、`fileSize`、`sha256`、`buildStatus`）
13. `SHA256SUMS`（标准 GNU `sha256sum -c SHA256SUMS` 格式，不含元数据自身哈希，无循环依赖）

### 4. 正式版本发布步骤（Stable Release）

1. 在开发分支完成开发并在本机预验收：`.\run.ps1 release --skip-android`（或含签名全套 `release`）。
2. 如需更新版本号，执行 `node scripts/version.mjs set 0.2.0`，提交并通过 Pull Request 合入 `main`。
3. 等待 `main` 分支 `CI` 工作流全部通过（同时自动更新 GitHub Pages）。
4. 在本地切换到最新 `main` 并打附注标签推送：
   ```bash
   git checkout main
   git pull --ff-only origin main
   node scripts/version.mjs check --tag v0.2.0
   git tag -a v0.2.0 -m "Release v0.2.0"
   git push origin v0.2.0
   ```
5. GitHub Actions `release.yml` 自动校验 Tag 格式、`VERSION` 一致性、`origin/main` 祖先关系、全套 CI、双平台矩阵构建与离线验证、Android 正式签名及 13 项产物完整性，先创建 Draft Release 校验上传数量，再自动公开为正式 Release。

### 5. RC 候选版本发布（Release Candidate）

1. 在分支上执行 `node scripts/version.mjs set 1.0.0-rc.1`，通过 PR 合入 `main`。
2. 在 `main` 对应提交上创建并推送候选标签：
   ```bash
   git checkout main && git pull --ff-only origin main
   git tag -a v1.0.0-rc.1 -m "Release Candidate v1.0.0-rc.1"
   git push origin v1.0.0-rc.1
   ```
3. `release.yml` 识别 `-rc.1` 预发布后缀，自动创建标记为 **Pre-release** 的 GitHub Release（不会覆盖最新稳定版 `latest` 指针）。

### 6. Hotfix 紧急修复流程

遵循不引入额外长期分支的原则：

1. 从 `main` 最新稳定提交切出短期 `hotfix/<issue>` 分支：
   ```bash
   git checkout -b hotfix/fix-import main
   ```
2. 完成修复与回归测试，执行 `node scripts/version.mjs set 0.1.1` 递增补丁号。
3. 向 `main` 发起 Pull Request，等待 `ci.yml` 通过后合入 `main` 并删除短期 `hotfix/*` 分支。
4. 在 `main` 合入提交上推送 `v0.1.1` Tag，由 `release.yml` 自动发布补丁版本并由 `deploy-pages.yml` 更新在线文件版。

### 7. 重新打包与版本回滚

- **禁止静默覆盖已发布的正式版本**：`release.yml` 检测到同名 GitHub Release 已存在时会立即拒绝。若发布在 Draft 阶段前中途失败，修复问题后合入 `main` 并递增补丁号（如 `0.1.1`）或新 RC 号（如 `1.0.0-rc.2`）重新打 Tag 发布。
- **服务端离线包回滚**：升级前保留原运行目录及 `backups/before-upgrade-*` 数据库备份。若新版本异常，先停止新进程，恢复升级前备份的 `config/wallet.env`、`data/`、`backups/` 并切回旧版本解压目录启动。
- **GitHub Pages 回滚**：在 `main` 提交回滚修复后，`CI` 成功后自动部署；也可在 GitHub Actions 选择 `Deploy GitHub Pages` 从 `main` 手动触发重部署。

---

## English

- **Single Source of Truth**: Root `VERSION` governs Frontend, Node API, Python API, OpenAPI, Android `versionName`, archive names, `manifest.json`, and Git tag checks. Sync manifests with `node scripts/version.mjs set <semver>` and validate with `node scripts/version.mjs check [--tag vX.Y.Z]`.
- **Android `versionCode`**: Deterministically derived from SemVer (`major*10_000_000 + minor*100_000 + patch*1_000 + stageOffset`) so `alpha < beta < rc.N < final < next patch` upgrades seamlessly.
- **Stable, RC & Hotfix Releases**: Merge to `main` via PR (no extra long-lived branches), confirm `CI` passes, then push `vX.Y.Z` (Stable) or `vX.Y.Z-rc.N` (GitHub Pre-release) on `origin/main`. Existing published releases are never silently overwritten.
