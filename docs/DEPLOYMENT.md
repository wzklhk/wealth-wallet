# 部署与运维

请从仓库根目录运行 `.\run.ps1`（Windows）或 `bash run.sh`（Linux 和 macOS）。默认模式安装所需依赖、构建前端、执行迁移并启动服务。已构建前端时可用 `start` 跳过构建。默认仅监听 127.0.0.1，数据目录为 `data/`。将 `.env.example` 复制为 `.env` 后可调整数据库位置、端口与备份目录。运行时无需向外部服务发送财务数据。

使用 `dev` 启动开发环境时，从 `http://127.0.0.1:5173` 访问。Vite 将 `/api` 转发至 FastAPI，代理地址默认跟随后端的 `APP_HOST` 和 `APP_PORT`，也可以通过 `WEALTH_API_ORIGIN` 指定。

管理员点击「获取汇率」时，后端通过 HTTPS 向 Frankfurter 查询所选币种对和日期。请求只包含两个币种代码和日期。表单使用服务返回的实际报价日期，管理员核对后手动保存。手动填写汇率可离线完成。 [Frankfurter API](https://frankfurter.dev/)

## 转换旧版加密数据库

应用使用原生 SQLite，数据库和全量备份为明文。若已有旧版加密数据库或备份，请先停止服务，用原密码将其导出到一个新的明文 SQLite 文件。使用 `PRAGMA integrity_check` 确认新库可读后，将 `DATABASE_URL` 指向新库。 [SQLCipher 导出步骤](https://www.zetetic.net/sqlcipher/encrypting-plaintext-databases/#decrypting-a-sqlcipher-database)

## 备份与恢复

系统管理员可以通过设置下载 SQLite 全量备份。全量备份可能包含所有用户的敏感数据，请妥善保管。普通用户可导出授权账本的 Excel 或 JSON。

恢复会替换同一实例全部用户的数据。关闭财富钱包进程后，从根目录运行 `python -m app.maintenance restore <备份路径> --confirm`（使用脚本创建的虚拟环境，并设置 `PYTHONPATH=backend`）。工具校验完整性和迁移版本，先创建恢复前备份，再通过 SQLite 备份 API 写入并清除会话。

## 服务器部署

Docker Compose 示例将服务限制在宿主机回环地址。通过 HTTPS 反向代理访问，`APP_ENV=server` 会启用 Secure Cookie。启动前配置至少 32 个字符的随机 `SETUP_TOKEN`，并在受控网络完成初始化。示例 Nginx 配置需填入实际域名和证书路径。持久化数据与备份，并验证恢复流程。具有服务器文件访问权限的管理员可以读取未加密 SQLite 文件。完整的 PostgreSQL 验证、自动备份及外部集成在后续阶段完成。

## Excel 导入

模板的 `ledger_key` 和 `account_key` 是工作簿内的引用键。向现有账本导入时，定义工作表按账本名称和类型、账户名称和资产负债属性匹配。同一账本有多个同名且同资产负债属性的账户时，导入会提示匹配歧义。每笔余额的币种填写在 `Account Snapshots` 工作表的 `currency` 列。旧工作簿中的快照行缺少币种时，使用 `Accounts` 工作表中对应账户的旧币种。

可在导入时提交字段映射 JSON，将模板字段映射到已有工作簿的表头。日期使用 ISO 格式或 Excel 日期，金额和汇率建议保存为文本以保留完整精度。汇率 CSV 支持 UTF-8。导入预览会执行校验并回滚，提交遇到任一行错误时整批回滚。
