# 在 Google Colab 使用财富钱包

[打开 main 的 Notebook](https://colab.research.google.com/github/wzklhk/wealth-wallet/blob/main/colab.ipynb) 或在 Colab 的「文件 → 打开笔记本 → GitHub」输入 `https://github.com/wzklhk/wealth-wallet`，选择 `main/colab.ipynb`。链接需要文件已发布到该分支。私有副本先允许 Colab 读取对应仓库，再修改首个代码块的 REPO 并设置 PRIVATE=True。只读令牌在隐藏提示框输入，临时 GIT_ASKPASS 只读取子进程变量，不带入 URL 或仓库配置。先审核代码，不在共享运行时使用个人数据。

## 第一次运行

1. 选 CPU，按顺序运行或 Run All。首次需要访问 npm、PyPI，缺少合适的 Node 时从 nodejs.org 下载并核对 SHA-256。Linux x64 自动补齐 Node 24.11.1 和 npm。需要 Python 3.11+、Git、venv、tar、Notebook 的 requests。后端依赖安装在仓库 .venv，不升级内核包。
2. 需要 Drive 时先修改第 2 节配置并授权。输入 SQLCipher 密钥和新库管理员初始密码（8 至 128 个字符）。已有库必须输入原密钥，初始密码不会重置已有账号。密钥和登录密码请分开保管。无需把它们写进 .env、Notebook 或云盘。
3. `prepare → initialize（恢复、migrate、检查）→ build → start` 复用 scripts/run.mjs。看到 Ready 后可在第 5 节设 LOGIN=True 登录，空库用户名为 admin。重复执行使用同一 wallet。更新代码、切换后端或调整存储前先执行 `wallet.stop()`，确认备份完成，再重启内核。更新时第 1 节设 UPDATE=True，执行后改回 False，重启内核并重新运行。仅允许干净 main 快进。
4. 末节设 STOP=True 并执行，或直接调用 `wallet.stop()`。成功返回备份名。若备份失败，保留运行时并执行 `wallet.archive.save()` 重试。正常停止先结束服务写入，再完成快照。异常断开不会保证执行任何清理或备份。

### 配置

Notebook 在调用 Wallet 前设置进程环境。仓库 .env.example 只提供键名参考。更改第 2 节的 backend 为 `"node"` 使用 Fastify。即使使用 Node，备份仍需要 Python 维护工具。

| 键 | 默认及含义 |
| --- | --- |
| APP_RUNTIME | Notebook 固定 colab。其他入口未设置时沿用原行为 |
| APP_MODE、BACKEND_TYPE | server、python。离线导出命令单独传入 standalone |
| COLAB_DRIVE_ENABLED | false。true 时调用 drive.mount 并使用 MyDrive/WealthWallet/backups |
| COLAB_AUTO_BACKUP | false。true 时服务就绪后启动单个定时任务 |
| COLAB_BACKUP_INTERVAL_SECONDS | 300，正整数 |
| COLAB_BACKUP_KEEP | 10，正整数。仅清理本次会话的旧快照，保留历史关系元数据 |
| DATABASE_URL、BACKUP_DIR | 从 /content/ww-temp 或 /content/ww-drive 派生本地库和维护目录 |
| FRONTEND_PORT、BACKEND_PORT | 未指定则选择空闲端口。仅监听 127.0.0.1，API_BASE_URL 指向本地后端 |

### 访问与分析

[Colab FAQ](https://research.google.com/colaboratory/faq.html) 限制无关的 Web 服务和免费托管运行时以 Web UI 替代 Notebook 的用法。不要托管服务、开隧道、保活或绕过限制。平台允许的交互计算场景可短时设 PREVIEW=True，使用 [官方窗口接口](https://github.com/googlecolab/colabtools/blob/main/google/colab/output/_util.py)。生产前端以 / 为基址，已有同源 /api、Cookie、请求头和路由刷新回退保持原样。若代理路径、浏览器 Cookie 或平台限制导致失败，关闭预览，使用下面的 API 或导出离线 HTML。不要降低 CSP 或认证要求。

- `client.templates()` 取自己的有序模板，按名称选择 ID，例如 `template_id = next(t["id"] for t in templates if t["name"] == "月报")`。调用 `report = client.report(template_id)`，或用 `client.report()` 取默认月报。查询时重新读取模板，用前端 resolveTimeRange 和 analyticsQueryParams 计算固定或相对范围。日期按运行时当地日历，跨时区对照时请统一日期。图表顺序和布局保存在模板 workspace，完整渲染使用原 Vue 页面。
- `history(report)` 返回资产、净值、收入、支出和相邻期间资产差额。首期或缺失时差额为空，保留 complete、estimated。金额来自服务端，用共享精度 Decimal 计算差额。图表浮点值仅供绘图。汇率、估值、缺失余额与沿用规则见[分析指南](../docs/FINANCIAL_ANALYSIS.md)及 Web 端。可按同一用户、币种、日期和范围对照 /api/analytics。
- `report["allocations"]["currency"]` 可换用 account、ledger、account_type 等维度。钱包对应本次登录可访问的账本集合。用 `client.snapshots()` 看有权限的历史实录。数据较敏感，默认只打印统计数量。

### 持久化与恢复

默认临时模式不会访问 Drive。即使手动备份，临时运行时被回收也可能失去全部文件。需要持久化请从首次初始化起选择 Drive，切换不会搬运临时数据。工作库留在本地，使用现有 SQLCipher SQLite Backup API 捕获已提交事务，校验完整性、外键、表、alembic_version，上传关闭后的加密文件并回读核对摘要。JSON 元数据为明文，含 UTC 时间、SQLite 版本、user_version、Schema、来源和 SHA-256。摘要检测传输损坏，不能认证来源。只恢复可信备份。

- `wallet.archive.save()` 手动备份，`wallet.archive.list()` 列出历史。定时失败查看 `wallet.archive.error`。Drive 授权允许 Notebook 代码访问文件，可能存在延迟、配额和同步错误。请独立验证云端文件。最后一次成功备份以后的变更可能丢失。
- 新运行时仅在本地无库时自动恢复唯一最新备份。已有本地库优先。恢复历史先 `wallet.stop()`，核对文件名，再 `before = wallet.archive.recover(name, confirm=True)` 和 `wallet.start()`。恢复会清除旧会话和限流记录，重新登录。before 指向本地 protected 目录的替换前加密副本。旧迁移版本须在独立副本升级到当前版本后再备份。
- 各会话写独立 UUID 文件，通过父备份检测分叉。发现冲突会警告并保留双方，停止自动选择及清理。Drive 不提供这里可依赖的跨主机互斥，延迟同步可能推迟冲突检测。停止全部写入，等同步后分别保留两套文件，空运行时用 `wallet.initialize(source=name)` 选定版本。核对后将原 backups 目录整体归档，另建空目录并从选定的本地库手动备份。不会自动合并。不要同时操作同一份本地工作库。

### Excel、离线和测试

按第 6 节启用上传，预览 counts、errors 后在独立单元运行一次 `result = client.exchange(data, commit=True)` 并检查 saved。重复提交需要重新预览。失败沿用 API 的工作表、行号、字段或单元格及原因，文件级错误和部分约束错误没有字段。导出下载为明文，用后清理运行时上传文件、exports 和输出。沿用 [XLSX v2](../docs/EXCEL_SCHEMA.md)，账本、账户、币种、快照、汇率、流水和模板可跨端交换。用户身份、密码、成员授权及审计历史不在该格式中，需要加密数据库备份。

第 8 节启用 `wallet.run("build", "standalone")` 并下载 dist/standalone/index.html，然后在本地打开并导入工作簿。HTML 不打包财务数据。可运行 `wallet.run("test")` 与 `wallet.run("test", "standalone")`。详见[测试报告](../docs/testing/colab/test-report.md)。

### 排查

| 现象 | 处理 |
| --- | --- |
| Git failed | 核对仓库、main、令牌读取权限和网络，不要把令牌粘到地址里 |
| 安装中断 | 检查网络、磁盘和 Python 版本，重试 prepare。Linux 缺少 ensurepip 时需要支持 --python 的 pip |
| 端口冲突或启动超时 | 先停自己的旧服务，移除手动端口设置，再准备和构建。不要结束未知进程 |
| 校验失败或无法打开库 | 核对原密钥、Schema 和 Drive 同步，保留原文件，选择另一份可信备份 |
| HTTP 401、403 | 重新登录并核对成员权限。预览失败时直接使用 Notebook |
