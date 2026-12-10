# 财富钱包（Wealth Wallet）

以余额快照为核心的本地财富管理系统。按账本跟踪资产、负债和历史净值，支持家庭共享账本与多个币种。

## 启动

安装 Python 3.11+ 和 Node.js 22+。首次安装依赖需要网络，运行时可离线。

SQLite 默认使用 SQLCipher 加密。首次创建加密库时，程序会将缺失的 `SQLITE_PASSWORD` 自动生成并写入 `.env`。如需使用明文 SQLite，在 `.env` 中设置 `SQLITE_ENCRYPTION=false`。已有加密库需要原口令。配置和格式转换步骤见 [部署与运维](docs/DEPLOYMENT.md#sqlite-加密与格式转换)。

- Windows 下在项目根目录打开 PowerShell，运行 `.\run.ps1`。如果 PowerShell 的执行策略阻止了脚本运行，可用 `powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\run.ps1` 单独启动一次。
- 在 Linux 或 macOS 中运行 `bash run.sh`。

两个脚本接受相同的命令，例如 `.\run.ps1 dev` 或 `bash run.sh dev`。

| 命令 | 行为 |
| --- | --- |
| 无参数或 `default` | 构建前端、执行数据库迁移并启动 FastAPI |
| `build` | 仅构建前端，产物位于 `frontend/dist/` |
| `start` | 使用已有前端产物，执行数据库迁移并启动 FastAPI |
| `dev` | 执行数据库迁移并启动支持热重载的 FastAPI 和 Vite，从 [Vite](http://127.0.0.1:5173) 访问 |
| `help` | 显示用法，也可使用 `-h` 或 `--help` |

默认启动后，看到终端显示 `Uvicorn running on`，就可以打开 [财富钱包](http://127.0.0.1:8888) 登录。空数据库首次启动时会自动创建管理员 `admin`。如果没有预设 `ADMIN_PASSWORD`，在 `.env` 中查看自动生成的初始密码。系统管理员登录后可在「设置 → 账号管理」创建账号。创建账号和修改密码时都要输入两遍新密码，至少 8 个字符，无需满足特定字符组合。使用期间保持终端窗口打开，按 `Ctrl+C` 停止服务。

「余额快照」页面直接显示历史快照，按日期从新到旧排列。同一天的记录集中在一张卡片里，点击日期可展开或收起明细。可按账本和账户筛选，并逐笔查看、编辑或删除。有写入权限的用户可点击「新增快照」登记一个账户的余额，或点击「批量登记余额」在同一天登记多个账户。欠款填写负数，例如信用卡欠款 500 元填 `-500`。同一账户的每笔快照可以使用不同币种。外币余额可在设置中手动填入汇率，也可点击「获取汇率」联网填入参考报价，再确认保存。账本所有者可在账本页面分配成员角色。

内置 `admin` 的默认显示名为 `Administrator`。在「设置 → 账号管理 → 个人资料」可查看资料，点击「修改」后可编辑，再选择保存或取消。管理员可在「设置 → 账号管理 → 工作区用户」创建账号、按账本分配所有者、编辑者或查看者角色，以及调整或撤销已有授权。系统管理员可管理所有账本的快照，普通账号的操作范围由账本角色决定。

估值使用统计日当天或更早的最近一笔快照。统计日及以前没有快照时，账户余额按 0 计入，账户明细保留「无快照」状态。

界面支持简体中文和英文。登录页右上角的语言下拉框会记住浏览器的选择。登录后在页面右上角选择语言会保存到当前账户，也可在「设置 → 个人资料」中修改。

详见 [部署与运维](docs/DEPLOYMENT.md)、[架构](docs/ARCHITECTURE.md) 和 [数据库](docs/DATABASE.md)。接口文档位于本机 `/docs`。

## 开发验证

在项目的 Python 环境中安装 `./backend[test]`，从 `backend/` 运行 `python -m pytest`。从 `frontend/` 运行 `npm test` 与 `npm run build`。初始迁移及后续迁移均使用 `python -m alembic -c backend/alembic.ini upgrade head` 从仓库根目录执行。

如需试用样例，请将 `DATABASE_URL` 指向一份单独的空数据库，先执行迁移，再从 `backend/` 运行 `python -m app.demo` 并为演示账号设置密码。
