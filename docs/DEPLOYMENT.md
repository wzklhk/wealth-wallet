# 部署与运维

请从仓库根目录运行 `.\run.ps1`（Windows）或 `bash run.sh`（Linux 和 macOS）。默认模式安装所需依赖、构建前端、执行迁移并启动服务。已构建前端时可用 `start` 跳过构建。默认仅监听 127.0.0.1，数据目录为 `data/`。将 `.env.example` 复制为 `.env` 后可调整数据库位置、端口与备份目录。运行时无需向外部服务发送财务数据。

使用 `dev` 启动开发环境时，从 `http://127.0.0.1:5173` 访问。Vite 将 `/api` 转发至 FastAPI，代理地址默认跟随后端的 `APP_HOST` 和 `APP_PORT`，也可以通过 `WEALTH_API_ORIGIN` 指定。

## SQLite 密码与旧库转换

通过环境变量或根目录的 `.env` 设置 `SQLITE_PASSWORD`，建议用密码管理器生成并保存一条唯一的随机密码。应用、Alembic 迁移、Demo 命令和全量备份使用同一密码打开 SQLCipher 数据库。请单独保管密码和备份文件。丢失密码将无法打开数据库或备份。

已有明文数据库时，先停止服务，将 `DATABASE_URL` 指向旧库，并设置 `SQLITE_PASSWORD`。从根目录运行以下命令。Windows 使用前一段，Linux 和 macOS 使用后一段。

```powershell
$env:PYTHONPATH = 'backend'
.venv\Scripts\python.exe -m pip install -e ./backend
.venv\Scripts\python.exe -m app.maintenance encrypt ./data/wealth_wallet.encrypted.db
```

```bash
export PYTHONPATH=backend
.venv/bin/python -m pip install -e ./backend
.venv/bin/python -m app.maintenance encrypt ./data/wealth_wallet.encrypted.db
```

命令读取旧库并生成经过完整性检查的加密副本。将 `DATABASE_URL` 改为 `sqlite:///./data/wealth_wallet.encrypted.db` 后重新启动，确认账本数据可用，再妥善处置旧的明文库和明文备份。转换旧版明文备份时，也可将 `DATABASE_URL` 临时指向备份文件并执行 `encrypt`。

## 备份与恢复

系统管理员可以通过设置下载加密的 SQLite 全量备份。普通用户可导出授权账本的 Excel 或 JSON 文件，这些导出文件为明文。

恢复会替换同一实例全部用户的数据。关闭 Wealth Wallet 进程后，从根目录运行 `python -m app.maintenance restore <备份路径> --confirm`（使用脚本创建的虚拟环境，并设置 `PYTHONPATH=backend`）。备份与目标数据库须使用当前 `SQLITE_PASSWORD`。工具校验完整性和迁移版本，创建加密的恢复前备份，再写入数据并清除旧会话。

## 服务器部署

Docker Compose 示例将服务限制在宿主机回环地址。通过 HTTPS 反向代理访问，`APP_ENV=server` 会启用 Secure Cookie。启动前配置 `SQLITE_PASSWORD` 和至少 32 个字符的随机 `SETUP_TOKEN`，并在受控网络完成初始化。示例 Nginx 配置需填入实际域名和证书路径。持久化数据与备份，并验证恢复流程。完整的 PostgreSQL 验证、自动备份及外部集成在后续阶段完成。

## Excel 导入

模板的 `ledger_key` 和 `account_key` 是工作簿内的引用键。要向现有账本导入快照，在定义工作表中填写对应的账本名称、类型、账户名称、原始币种和资产负债属性。可在导入时提交字段映射 JSON，将模板字段映射到已有工作簿的表头。日期使用 ISO 格式或 Excel 日期，金额和汇率建议保存为文本以保留完整精度。汇率 CSV 支持 UTF-8。导入预览会执行校验并回滚，提交遇到任一行错误时整批回滚。
