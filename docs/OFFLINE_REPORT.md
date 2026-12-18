# 离线交付实施报告 / Offline delivery report

2026-12-18 · Wealth Wallet 0.1.0 · 基线 `2686939eafc622f19215ddd5a1430b99c3c7105b20de18838f0e5b33fc78c60c`。在未提交的工作区构建，归档元数据标记 dirty。未创建提交、Tag、GitHub Release 或触发部署。命令与兼容要求见[中英文部署指南](OFFLINE.md)。

## 架构与交付

项目实际使用 Vue 3、Vite、Fastify 5 和 FastAPI/Uvicorn。保留双后端、七张业务表、Alembic 版本、现有 API 与 Excel 协议。原有后端已能用同一端口提供 Vue、SPA 刷新、API 和文档，旧 build 只构建前端，旧 start 可能安装依赖。新 start 检查所选构建，包内启动器独立于仓库和包管理器。

- Node 的 ESM 混用 JS、可擦除 TS 和 JSON 导入。构建机执行类型检查，擦除 TypeScript 并调整相对导入。按 npm 锁文件在干净目录安装生产依赖，保留 Knex 动态加载、@wallet/domain、Argon2 与 better-sqlite3-multiple-ciphers 原生模块。自包含包复制官方 Node 可执行文件和许可证。
- Python 从 pyproject.toml 递归解析已安装发行包、版本范围、平台条件和 extras。按 wheel 文件记录复制 SQLCipher、Argon2、Pydantic、Excel、数据库驱动及资源。保留 Alembic 与 shared 数据。以 -I -S -B 运行，仅加入包内应用与依赖目录。Windows 使用完整 CPython 标准库和 DLL，Linux 使用 uv 管理的可迁移 CPython。服务启动无需 Node。两个文档入口在 Python 包中使用本地 Swagger UI。
- 构建白名单来自 Git 跟踪的服务与 shared 文件以及新生成的前端。配置只带模板。升级采用新目录，默认持久化位置在 app 之外。Node 和 Python 继续使用各自已有的迁移前备份及失败停止逻辑。日志输出到终端。
- 扫描前端、Android 原生桥与后端的网络调用。图表、图标、样式、Excel 和核心库均本地构建。远程模式仅连接用户配置的服务，手动查询参考汇率时访问 Frankfurter，两个后端都有 5 秒超时设置，可离线手填。未发现核心启动依赖广告、AI、CDN 或自动下载。文档链接、开发工具安装和 CI 下载均在运行流程之外。

## 文件清单

| 范围 | 文件 |
| --- | --- |
| 构建与清理 | scripts/run.mjs、scripts/delivery.mjs、scripts/collect.py、.gitignore、.dockerignore |
| 离线入口 | deploy/offline/server.mjs、server.py、wallet.env.example、README.md，deploy/Dockerfile |
| 后端 | backend/node/src/app.js、config.js、db.js，backend/python/app/config.py、main.py |
| 前端配置 | frontend/mode.mjs、frontend/vite.config.ts |
| 测试 | scripts/config.test.mjs、delivery.test.mjs、offline-test.mjs、contract-test.mjs、browser-test.mjs |
| 发布与文档 | .github/workflows/delivery.yml、README.md、docs/DEPLOYMENT.md、docs/TESTING.md、docs/OFFLINE.md、docs/OFFLINE_REPORT.md |

## 产物与结果

构建目录为 dist/runtime-node、dist/runtime-python、dist/standalone、dist/android。Linux 构建目录在独立 Ubuntu 工作区，归档集中在仓库 release/。服务包采用前缀 `wealth-wallet-0.1.0-server-`。下表中 runtime 和 self-contained 各对应一个文件。配置后 Windows 执行 start.bat，Linux 执行 ./start.sh。

| 平台与后端 | 运行时 | runtime | self-contained | 禁用外网 |
| --- | --- | --- | --- | --- |
| windows-x64 Node | Node 24.11.1 | PASS ZIP | PASS ZIP | NOT TESTED |
| windows-x64 Python | CPython 3.12.4 | PASS ZIP | PASS ZIP | NOT TESTED |
| linux-x64 Node | Node 24.11.1 | PASS TAR.GZ | PASS TAR.GZ | PASS |
| linux-x64 Python | CPython 3.11.15 | PASS TAR.GZ | PASS TAR.GZ | PASS |

PASS 表示实际完成归档校验、解压、独立脚本启动和 HTTP 验证。测试控制器位于源码工作区，服务在随机临时目录运行，不从源码目录启动。runtime 的外部解释器取自同平台自包含包，移到独立目录，PATH 只含该运行时和必需系统工具。self-contained 恢复内置解释器后将外部语言运行时移出 PATH。Linux 使用 WSL Ubuntu 24.04 x64、glibc 2.39，在独立网络命名空间中只启用 lo。Windows 采用进程级路径隔离，未切断宿主机网络。两者均未对宿主机卸载软件，未使用全新物理机镜像。

| 检查 | 状态 | 实测范围 |
| --- | --- | --- |
| 启动、清理与配置 | PASS | 10 项，包括无构建、参数优先级、拒绝覆盖数据、清理保留持久化文件 |
| Node 后端 | PASS | 23 项，含跨用户权限、角色变更、批量回滚、迁移与备份恢复 |
| Python 后端 | PASS | 62 项，含 SQLite 加密、迁移、精度与 API，另有一条 Starlette 测试客户端弃用警告 |
| 外部数据库 | SKIPPED | pytest 1 项需要独立数据库服务器，本轮未提供 MySQL 或 PostgreSQL |
| Vue | PASS | 13 个测试文件、75 项测试 |
| 服务包业务 | PASS | 登录、退出、未授权、账本 CRUD、账户、余额快照、币种和汇率、收支金额、仪表盘、日季分析、模板冲突和重启持久化、XLSX 导出再导入。对照 OpenAPI 的 58 个操作签名，未逐个调用全部 58 个操作 |
| 异常与迁移 | PASS | 中文空格路径、目录自动创建、无效数据路径、损坏库、缺失与错误配置、端口冲突、删除原生模块、缺失静态页、伪造不兼容运行时元数据。临时明文库回退到 0007 结构，检查自动升级到 0008、原用户数据和升级前备份。Linux 另测只读文件系统 |
| 后端互换 | PASS | 断网执行加密与明文各 3 个阶段，Node 和 Python 交替打开数据库，调用离线 Excel 编解码器 |
| Standalone | PASS | wealth-wallet-0.1.0-standalone.zip 中的 HTML 与实测文件一致。Chrome 161、Edge 159 的 offline 浏览器上下文直接打开 file://，文件和 IndexedDB 两种模式通过，含钱包与 Excel 流程 |
| Android 构建 | PASS | wealth-wallet-0.1.0-android-debug.apk，12,160,064 字节。apksigner 校验 v2 签名，aapt 确认 minSdk 33、targetSdk 36 及版本。APK 包含 index.html 与 JS |
| 校验和与归档 | PASS | SHA256SUMS 覆盖 8 个服务包、Standalone ZIP、APK、Android 元数据和第三方声明。检查归档条目，未发现用户库、实际配置、常见密钥文件、虚拟环境或 Python 缓存 |
| 发现并修复的中间失败 | FAIL → PASS | Node 静态目录参数类型、Vitest 端口误判、Windows 架构探测、第三方文件名解压错误、临时目录清理均修复后复测。最终这些项目无已知失败 |
| 其他未实测 | NOT TESTED | Windows 完全断网和只读 ACL、真实错误版本解释器、Firefox、Android 真机安装与布局及远程切换、正式签名 APK、Docker 镜像、GitHub 托管工作流、ARM64、真实历史生产库升级 |

## 复现与发布

先按 [OFFLINE](OFFLINE.md) 在各目标平台执行 package。Windows 在禁用网卡的测试虚拟机中运行以下前两条即可重复自动化流程。测试控制器需要 Node 24、仓库、系统 tar 与 release 目录。纯生产虚拟机可只放对应包，从隔离局域网另一台测试机验证 HTTP。确保测试端口 18886、18887、18889 空闲。

```bash
node scripts/offline-test.mjs node
node scripts/offline-test.mjs python
unshare -Urn bash -ec 'ip link set lo up; node scripts/offline-test.mjs node; node scripts/offline-test.mjs python'
unshare -Urn bash -ec 'ip link set lo up; node scripts/contract-test.mjs'
```

最后一条要求两种后端都完成 build 且 frontend 已安装测试依赖。若系统禁用非特权用户命名空间，在 CI 使用独立网络命名空间并降权到构建用户。Standalone 按 docs/TESTING.md 准备 Playwright，设置 WALLET_BROWSERS=chrome,msedge 并传入两个 index.html。Android 用 adb install 安装到 API 33+ 测试设备，飞行模式新建钱包、导入导出、重启，再切回联网测试 HTTPS 服务和横竖屏。正式签名需提供原签名材料。Docker 本机守护进程不可用，后续可用 docker compose build 在构建机验证。

新增工作流在提交和 PR 上构建，手动触发保留 Actions 产物。仅推送已存在且与应用版本匹配的 v 标签才运行发布步骤，正式 Android 需要 ANDROID_KEYSTORE_BASE64、ANDROID_KEY_ALIAS、ANDROID_KEYSTORE_PASSWORD、ANDROID_KEY_PASSWORD。原 Pages 工作流保持不变。YAML 完成语法解析，未远程执行。建议下一轮在干净 Windows 虚拟机完成禁网验收，补设备测试，并将 Python 各平台依赖与运行时哈希固化。当前 Python 依据版本范围和构建环境收集，确切版本保存在 app/dependencies.json 中。

## English summary

All eight native server archives passed extraction, launch, API, Excel, restart and persistence checks. Both backends also upgraded a synthetic SQLite revision 0007 and preserved a verified backup. Linux tests used a loopback-only network namespace. Windows tests isolated runtime lookup but did not block all egress. Standalone passed offline Chrome and Edge tests. The debug APK passed build and signature checks. Device tests, production signing, clean Windows VM verification and hosted publication remain unverified. No release was published.
