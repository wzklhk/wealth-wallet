# 版本升级和数据迁移

## 升级已有安装

停止旧进程。记录当前分支、数据库地址、加密状态和原始口令，安全保存原 .env 和数据库备份。不要复制示例覆盖现有 .env。先在副本上验证升级。旧版 VITE_EXCEL_MODE=true 在没有 APP_MODE 时继续打开文件版，false 选择 Node 服务。旧 APP_HOST 和 APP_PORT 映射到前端，原来合并托管的 API 改由同源 /api 转发。旧 Excel 产物不会被改写，请重新构建并使用新入口。

两个后端只读写一个 alembic_version 版本行，目标 0008，新增可空 users.analysis_json，现有用户首次读取为空集合。Python 使用 Alembic，Node 通过 Knex 执行对应升级。历史 SQLite 版本升级前自动创建 before-upgrade 备份。数据库服务器升级前用原生工具创建一致性备份并验证恢复。不要并发执行迁移。未知版本应停下核对，勿手改版本号。历史升级含不可逆步骤，回退时请使用升级前备份和对应旧代码。

只需改 BACKEND_TYPE，保持 APP_MODE=server 和数据库连接、加密选项、密码不变。默认入口执行迁移，也可单独运行 `.\run.ps1 migrate` 或 `bash run.sh migrate`。登录后核对用户权限、账户数、最近快照和历史净值。无需重新注册或导入数据。SQLCipher 打不开时核对原密码及驱动，勿关闭加密尝试替代。

## SQLite 运维

已安装依赖后，从仓库根目录选择当前后端命令。下例中 BACKUP 是备份文件的绝对路径。恢复会替换所有用户数据，需停服，备份与当前库须处于相同版本和加密设置。恢复工具会先校验文件、创建恢复前备份并清除会话。升级前旧版本备份应在隔离目录按旧版本打开，核对后切换 DATABASE_URL。

```powershell
node --experimental-strip-types backend/node/src/cli.js backup
node --experimental-strip-types backend/node/src/cli.js restore "BACKUP" --confirm

.\.venv\Scripts\python.exe -m backend.python.app.maintenance backup
.\.venv\Scripts\python.exe -m backend.python.app.maintenance restore "BACKUP" --confirm
```

Linux/macOS 将 Python 路径换为 `.venv/bin/python`。两端都支持 `encrypt 新路径` 和 `decrypt 新路径`，只向新文件写入，核验后手动修改数据库地址和加密选项。原始密码和文件需分别安全保存。

## 个人数据交换

1. 服务器「设置 → 导入导出」选择有权访问的账本，导出 Excel。离线版打开这个文件，核对币种、余额、净值和汇率日期。
2. 反向迁移时，若手中是加密 .xlsx 或旧版 .wwx，先在离线版解锁，用「另存为」确认生成明文 .xlsx。服务器只接收明文工作簿，先预览再提交。批量新增公共汇率需要管理员，账本需具备写权限。任一行校验失败时整批回滚。
3. 导入按账本名称及类型、账户名称与引用键匹配。请留意重名、已存在快照、历史归档时间和汇率冲突。对照预览结果检查新增与复用行数。跨模式交换只覆盖五表，完整系统恢复请使用数据库备份。

[标准 v2](EXCEL_SCHEMA.md) 在工作簿 subject 写入 Wealth Wallet v2，兼容 v1 和未标记的旧表。Ledgers 用 ledger_key，Accounts 用 account_key 并引用 ledger_key。Account Snapshots 为日期横表或旧明细表。Financial Records 引用账本及可选账户，Exchange Rates 使用币种对和日期。金额用主单位十进制文本，日期用 YYYY-MM-DD 或 Excel 日期。未知的 Wealth Wallet 版本拒绝导入。另见 [格式约定](../shared/schemas/exchange.json)。
