# GitHub Actions CI/CD 架构与配置 / CI/CD Workflows

[中文](#中文) · [English](#english)

## 中文

### 1. 核心设计原则与 SHA-256 Git 仓库兼容

本仓库采用 **Git SHA-256 对象格式**（`git rev-parse --show-object-format` 为 `sha256`，Commit SHA 为 64 位十六进制）。旧版 `actions/checkout@v4` 默认按 SHA-1 初始化本地工作区且仅识别 40 位哈希，会导致 `fatal: couldn't find remote ref (exit code 128)`。

所有工作流统一升级至原生支持 SHA-256 仓库初始化与 Node 24 运行时的官方 Action（`actions/checkout@v7.0.1`、`actions/setup-node@v7.2.0`、`actions/setup-python@v7`、`actions/setup-java@v6`、`actions/upload-artifact@v7`、`actions/download-artifact@v8`），并在关键作业检出后显式校验 `git rev-parse HEAD` 与目标 Commit SHA 完全一致。

核心防线：
1. 所有开发分支均可运行 CI，但绝不触发生产 CD。
2. 仅 `main` 分支通过 CI 的最新提交允许部署 GitHub Pages。
3. 仅位于 `origin/main` 提交历史上的语义化版本 Tag（`v*`）允许触发正式 GitHub Release。
4. 开发分支手动打包仅产出带分支名、短哈希与构建号标识的 Actions 测试产物（Debug APK，不接触生产签名密钥）。
5. 最小权限原则：所有工作流默认 `contents: read`，仅 `deploy-pages.yml` 的 `deploy` 作业拥有 `pages: write`，仅 `release.yml` 的最终 `publish` 作业拥有 `contents: write`。

### 2. 四大工作流职责与触发策略

| 工作流文件 | 触发事件 | 允许分支 / 引用 | 主要行为 | 生产权限 / 密钥 |
| --- | --- | --- | --- | --- |
| `.github/workflows/ci.yml` | `push`、`pull_request`（目标 `main`）、`workflow_dispatch`、`workflow_call` | 所有分支 | 版本一致性、CLI/Clean 安全测试、前端 `vue-tsc` + Vitest + Standalone 构建验证、Node/Python 后端测试、双后端契约往返测试。已开 PR 的开发分支自动跳过重复的 `push` 执行 | 只读，无生产 Secret |
| `.github/workflows/package.yml` | `workflow_dispatch`、`workflow_call` | 手动可选任意分支（测试包）；`release_mode=true` 仅由 `release.yml` 调用 | 按 `platform`（`all`/`windows`/`linux`）、`target`（`all`/`node`/`python`/`standalone`/`android`）、`variant`（`all`/`runtime`/`self-contained`）定向构建、离线测试、Linux `unshare --net` 网络隔离复验并汇总 `manifest.json` + `SHA256SUMS` | 默认无 Secret；仅 `release_mode=true` 的 `android-release` 作业访问 Android 签名密钥 |
| `.github/workflows/deploy-pages.yml` | `workflow_run`（`CI` 在 `main` 成功完成后）、`workflow_dispatch`（仅限 `main`） | 仅 `main` | 检出通过 CI 的确切 Commit（手动触发先调用 `ci.yml`），校验未落后于最新 `origin/main` 后构建 `STANDALONE_STORAGE=file` 单文件 `index.html` 部署至 GitHub Pages | `deploy` 作业拥有 `pages: write`、`id-token: write` |
| `.github/workflows/release.yml` | `push` tags `v*` | 对应 Commit 必须属于 `origin/main` 历史 | 校验附注/轻量 Tag、SemVer、`VERSION` 一致性、`git merge-base --is-ancestor`、防覆盖检查 → 调用 `ci.yml` → 调用 `package.yml`（全矩阵 + 正式签名 APK）→ 校验全部 13 个文件与哈希 → Draft 上传核验后公开正式 Release / Pre-release | 仅最终 `publish` 作业拥有 `contents: write` |

### 3. CI/CD 流程图

```mermaid
flowchart TD
  DevPush["开发分支 Push / PR -> main"] --> CI["ci.yml (去重门禁 + 前后端/契约/Clean安全测试)"]
  MainPush["main 分支 Push"] --> MainCI["ci.yml (main 全量验证)"]
  MainCI -->|"workflow_run: success & 最新 origin/main"| Pages["deploy-pages.yml (构建 standalone file HTML -> GitHub Pages)"]
  ManualPages["手动触发 deploy-pages.yml (仅限 main)"] --> MainCI

  ManualPkg["手动触发 package.yml (任意分支, 可选平台/目标/变体)"] --> MatrixTest["定向矩阵打包 (Debug APK, 无生产密钥)"]
  MatrixTest --> TestArtifact["上传带 branch-sha-run 标识的 Actions 测试产物"]

  TagPush["git push origin vX.Y.Z / vX.Y.Z-rc.N"] --> Validate["release.yml: validate (SemVer + VERSION + origin/main 祖先 + 防覆盖)"]
  Validate --> RelCI["调用 ci.yml 验证精确 Tag Commit"]
  RelCI --> RelPkg["调用 package.yml (Windows/Linux x Node/Python + Standalone + 正式签名 Android)"]
  RelPkg --> Verify13["release-verify.mjs (校验 10 主包 + HTML + manifest.json + SHA256SUMS)"]
  Verify13 --> Draft["创建 Draft Release 并核对 13 项附件"]
  Draft -->|"稳定版 -> Latest / 候选版 -> Pre-release"| Publish["公开 GitHub Release"]
```

### 4. GitHub Secrets 与仓库设置清单

正式发布 Android Release APK 前，在仓库 **Settings → Secrets and variables → Actions → Repository secrets** 配置以下四项密钥：

| Secret 名称 | 说明与生成方式 |
| --- | --- |
| `ANDROID_KEYSTORE_BASE64` | 正式签名密钥库（`.jks` / `.keystore`）的 Base64 单行字符串（Linux：`base64 -w 0 release.jks`；PowerShell：`[Convert]::ToBase64String([IO.File]::ReadAllBytes('release.jks'))`） |
| `ANDROID_KEY_ALIAS` | 密钥库中的 Key Alias |
| `ANDROID_KEYSTORE_PASSWORD` | Keystore 密码 |
| `ANDROID_KEY_PASSWORD` | Key 私钥密码 |

仓库设置要求：
1. **Settings → Pages → Build and deployment**：Source 选择 **GitHub Actions**（保持现有访问地址 `https://wzklhk.github.io/wealth-wallet/`）。
2. **Settings → Branches**：建议为 `main` 开启分支保护规则，要求 Pull Request 通过 `Config, Packaging Safety & Frontend` 与 `Node & Python Backends + Contract` 状态检查后再合入。
3. **Settings → Environments**：确认 `github-pages` 环境仅允许 `main` 分支部署。

---

## English

All four workflows (`ci.yml`, `package.yml`, `deploy-pages.yml`, `release.yml`) use `actions/checkout@v7.0.1` to natively support this repository's 64-character **SHA-256** Git object format, verifying `git rev-parse HEAD` after checkout.

- **`ci.yml`** runs on branch pushes, PRs to `main`, manual dispatch, and `workflow_call`, deduplicating branch pushes when an open PR to `main` already runs `pull_request` CI.
- **`package.yml`** builds selectable `(platform, target, variant)` combinations into Actions Artifacts (using Debug APKs without secrets on manual runs, and exposing Android signing secrets exclusively to `android-release` when invoked by `release.yml`).
- **`deploy-pages.yml`** deploys `APP_MODE=standalone STANDALONE_STORAGE=file` only for `main` commits verified by `CI`, blocking non-`main` branches and stale runs.
- **`release.yml`** validates SemVer tag format, `VERSION` parity, and `git merge-base --is-ancestor <tag^{commit}> origin/main` (supporting both annotated and lightweight tags), runs `ci.yml` and `package.yml`, verifies all 13 release deliverables, uploads to a Draft Release, confirms asset count, and publishes (marking `-rc.*` as Pre-release).
