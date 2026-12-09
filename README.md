# Wealth Wallet

以余额快照为核心的本地财富管理系统。按账本跟踪资产、负债和历史净值，支持家庭共享账本与多个币种。

## 启动

安装 Python 3.11+ 和 Node.js 22+。首次安装依赖需要网络，运行时可离线。

- Windows 下双击根目录的 `run.bat`，也可以在 PowerShell 中运行 `./run.bat`。
- 在 Linux 或 macOS 中运行 `bash scripts/start-local.sh`。

看到终端显示 `Uvicorn running on` 后，打开 [Wealth Wallet](http://127.0.0.1:8000)，在首次设置页创建管理员。使用期间保持终端窗口打开，按 `Ctrl+C` 停止服务。

创建账本与账户后，在余额快照页面登记余额。外币余额可在设置中填入历史汇率。添加其他用户需要系统管理员权限；在账本页面分配成员角色。

详见 [部署与运维](docs/DEPLOYMENT.md)、[架构](docs/ARCHITECTURE.md) 和 [数据库](docs/DATABASE.md)。接口文档位于本机 `/docs`。

## 开发验证

在项目的 Python 环境中安装 `./backend[test]`，从 `backend/` 运行 `python -m pytest`。从 `frontend/` 运行 `npm test` 与 `npm run build`。初始迁移及后续迁移均使用 `python -m alembic -c backend/alembic.ini upgrade head` 从仓库根目录执行。

如需试用样例，请将 `DATABASE_URL` 指向一份单独的空数据库，先执行迁移，再从 `backend/` 运行 `python -m app.demo` 并为演示账号设置密码。
