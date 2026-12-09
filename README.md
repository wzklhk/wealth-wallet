# Wealth Wallet

以余额快照为核心的本地财富管理系统。按账本跟踪资产、负债和历史净值，支持家庭共享账本与多个币种。

## 启动

安装 Python 3.11+ 和 Node.js 22+。首次安装依赖需要网络，运行时可离线。

将 `.env.example` 复制为 `.env`，为 `SQLITE_PASSWORD` 设置一条独立生成的随机密码。SQLite 数据库和全量备份都需要此密码。已有明文数据库时，请先按[部署文档](docs/DEPLOYMENT.md#sqlite-密码与旧库转换)转换。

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

默认启动后，看到终端显示 `Uvicorn running on`，就可以打开 [Wealth Wallet](http://127.0.0.1:8000)。首次访问时，在设置页创建管理员。使用期间保持终端窗口打开，按 `Ctrl+C` 停止服务。

创建账本与账户后，在余额快照页面登记余额。外币余额可在设置中填入历史汇率。添加其他用户需要系统管理员权限；在账本页面分配成员角色。

界面支持简体中文和英文。登录页右上角可切换语言，浏览器会记住选择。登录后可点击页面右上角的语言按钮直接切换，选择会保存到当前账户，也可在「设置 → 个人资料」中修改。

详见 [部署与运维](docs/DEPLOYMENT.md)、[架构](docs/ARCHITECTURE.md) 和 [数据库](docs/DATABASE.md)。接口文档位于本机 `/docs`。

## 开发验证

在项目的 Python 环境中安装 `./backend[test]`，从 `backend/` 运行 `python -m pytest`。从 `frontend/` 运行 `npm test` 与 `npm run build`。初始迁移及后续迁移均使用 `python -m alembic -c backend/alembic.ini upgrade head` 从仓库根目录执行。

如需试用样例，请将 `DATABASE_URL` 指向一份单独的空数据库，先执行迁移，再从 `backend/` 运行 `python -m app.demo` 并为演示账号设置密码。
