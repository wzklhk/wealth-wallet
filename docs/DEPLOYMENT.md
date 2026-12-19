# 部署与运维

正式包的操作见[离线部署与升级 / Offline deployment](OFFLINE.md)，构建、清理、版本与流水线见[构建指南](BUILD.md)、[发布指南](RELEASE.md)和[CI/CD 架构](CICD.md)。以下配置表适用于源码入口。

## GitHub Pages 文件版

在仓库 Settings → Pages 中选择 GitHub Actions 作为发布来源，访问地址保持 `https://wzklhk.github.io/wealth-wallet/`。`.github/workflows/deploy-pages.yml` 仅允许在 `main` 分支的 `CI` 工作流成功后自动部署对应最新 Commit（防止较旧的 CI 覆盖较新的 `main` 部署，严格禁止 `feature/*`、`bugfix/*`、`hotfix/*` 等开发分支及 Pull Request 触发生产部署）。如需手动重新部署，可从 Actions → Deploy GitHub Pages 在 `main` 分支触发 `workflow_dispatch`，工作流会先完整执行 `ci.yml` 验证，通过后再构建 `APP_MODE=standalone STANDALONE_STORAGE=file` 单文件 `index.html` 并发布。

GitHub Pages 只提供静态页面，工作簿由浏览器在本地处理。需要登录、共享账本或服务器数据库时，按下文部署服务版。

## 启动和配置

在根目录准备 .env，执行 `.\run.ps1` 或 `bash run.sh`。从源码运行需要 Node.js 22.13+ 和 npm，推荐 Node 24。Python 服务另需 Python 3.11+ 和 venv。首次安装需要能获取依赖的网络及受支持的驱动二进制包。启动前检查端口，数据库和备份相对路径以仓库为基准。系统环境同名变量优先。切换配置后重启，修改离线存储后重建。请勿在前端目录放置密码。纯前端安装及复制见 [STANDALONE](STANDALONE.md)。

### 临时配置

`run.ps1` 和 `run.sh` 都将参数转交给 `scripts/run.mjs`。同名配置按命令行、进程环境、根目录 `.env`、默认值的顺序取值。省略子命令时执行 `default`，原有的 `build`、`start`、`dev`、`test` 等命令和 `demo --language en` 等选项仍可使用。

```powershell
.\run.ps1 APP_MODE=standalone AUTO_OPEN_BROWSER=false
.\run.ps1 build APP_MODE=standalone 'STANDALONE_OUTPUT_DIR=dist/offline wallet'
.\run.ps1 APP_MODE=server dev BACKEND_TYPE=node FRONTEND_PORT=9108
```

```bash
bash run.sh APP_MODE=standalone STANDALONE_STORAGE=indexeddb
bash run.sh dev APP_MODE=server BACKEND_TYPE=python FRONTEND_PORT=9108
```

- 每个 `KEY=VALUE` 必须是一个参数，等号两边不加空格。键名使用字母、数字和下划线，首字符不能是数字。项目配置使用大写键名。
- 同一键重复时最后一次生效。只在首个等号处分隔，值可以包含等号，带空格的参数用引号包住。空值仍需满足该配置的校验规则。
- 覆盖值仅传给本次启动的进程及其子进程，不修改父终端或 `.env`。已生成的 HTML 和 APK 保留构建时的设置。
- 命令行可能出现在历史记录和进程列表中。密码、密钥、含凭据的连接串请通过受保护的环境变量传入。带覆盖参数启动空库时，若需生成新凭据，后端会提示预设缺少的密码并停止，以免写入 `.env`。不带覆盖参数时保留原有首次初始化流程。

### 配置项

| 键 | 默认值 | 取值和作用 |
| --- | --- | --- |
| APP_MODE | server | server、standalone 或 android。显式配置优先于旧 VITE_EXCEL_MODE |
| BACKEND_TYPE | python | python 或 node。旧开关为 false 且未显式设 APP_MODE 时沿用 node |
| APP_ENV | production | 支持 production、development、local 和启用 Secure Cookie 的 server。仅 dev 命令启动 Vite |
| FRONTEND_HOST / FRONTEND_PORT | 127.0.0.1 / 8888 | 统一访问地址，生产由后端监听，dev 由 Vite 监听。主机名或 IPv4，端口 1–65535，兼容 APP_HOST / APP_PORT |
| BACKEND_HOST / BACKEND_PORT | 127.0.0.1 / 8000 | 仅 dev 使用，API 端口须与 Vite 端口不同 |
| API_BASE_URL | 后端地址加 /api | 仅 dev 设置 Vite 的 HTTP(S) 上游 /api，浏览器仅访问同源 /api |
| APP_NAME | Wealth Wallet | API 标题，非空 |
| DEFAULT_LANGUAGE / DEFAULT_CURRENCY | zh-CN / CNY | zh-CN 或 en，币种取 shared/domain/currencies.json 中的代码 |
| DATABASE_URL | sqlite:///./data/wealth_wallet.db | SQLite 文件、MySQL 或 PostgreSQL |
| MIGRATION_DATABASE_URL | 未设置 | 同一库的迁移账号，可单独授权 |
| MYSQL_SSL_CA / MYSQL_SERVER_PUBLIC_KEY | 未设置 | 可选 PEM 文件，根目录相对路径或绝对路径 |
| SQLITE_ENCRYPTION / SQLITE_PASSWORD | true / 空 | true 或 false。仅新加密库允许自动生成口令 |
| ADMIN_PASSWORD / DEMO_PASSWORD | 空 | 初始管理员或演示账号密码，8–128 字符。只给新管理员自动生成 |
| BACKUP_DIR | ./backups | SQLite 备份目录 |
| STANDALONE_OUTPUT_DIR | dist/standalone | 仓库内独立目录，禁止与源码、数据库或服务器产物共用 |
| STANDALONE_STORAGE | file | file 或 indexeddb |
| AUTO_OPEN_BROWSER | false | true 或 false，仅在启动或离线构建成功后打开 |

## 独立部署

`default` 构建后启动，`build` 生成含全部生产依赖的 `dist/runtime-<backend>/`，`start` 复用已有构建。Fastify 或 FastAPI 直接提供页面、静态资源和 API，只监听 `FRONTEND_HOST:FRONTEND_PORT`。原有的 `BACKEND_HOST`、`BACKEND_PORT` 和 `API_BASE_URL` 仅在 `dev` 下生效。即使设置了 `APP_ENV=development`，也需显式运行 `dev` 才会开启双端口热更新。

可以单独将 `dist/runtime-<backend>/app/dist/server` 发布到静态 Web 服务，非资源路径回退到 index.html，将 /api/ 原样代理给后端并转发 Cookie。保留 X-Wealth-Request，限制上传体积，外部访问配置 HTTPS 并设 APP_ENV=server。不要公开项目根目录。部署跨主机时只允许前端代理访问后端。

开发人员也可独立运行后端，保留仓库中的 shared。Node 执行 `npm --prefix backend/node ci`，然后 `npm --prefix backend/node start`。Python 使用独立环境，在 backend/python 内安装 `python -m pip install ".[test]"`，执行 `python -m alembic upgrade head`，再执行 `python -m app.start`。后端直接运行时也从根目录加载配置。根脚本是日常统一入口。

空数据库首次启动时会创建管理员 `admin`。可预先设置 8–128 个字符的 `ADMIN_PASSWORD`，留空时会生成随机密码并写入 `.env`。已有 `admin` 账号时，若缺少此配置，启动会提示填写该账号当前的登录密码。修改配置只影响首次建号，已有账号的密码可在应用中修改。只有系统管理员可在「设置 → 账号管理」创建账号。

已登录用户点击「获取汇率」时，后端通过 HTTPS 向 Frankfurter 查询所选币种对和日期。请求只包含两个币种代码和日期。表单使用服务返回的实际报价日期，用户核对后手动保存。手动填写汇率可离线完成。 [Frankfurter API](https://frankfurter.dev/)

## 数据库连接

在 `.env` 中按部署环境设置一个 `DATABASE_URL`，首次配置可从 `.env.example` 复制。也可以通过同名进程环境变量覆盖该配置。

| 数据库 | `DATABASE_URL` 示例 |
| --- | --- |
| SQLite（默认） | `sqlite:///./data/wealth_wallet.db` |
| MySQL 8.0.17+ | `mysql://wallet:password@127.0.0.1:3306/wealth_wallet?charset=utf8mb4` |
| PostgreSQL | `postgresql://wallet:password@127.0.0.1:5432/wealth_wallet` |

MySQL 和 PostgreSQL 分别使用 mysql2 和 pg 驱动。旧连接串前缀 `mysql+pymysql://` 和 `postgresql+psycopg://` 也可以继续使用。连接串中的用户名和密码如包含 `@`、`/` 或 `%` 等保留字符，需进行 URL 百分号编码。

MySQL 可通过 `MYSQL_SSL_CA` 指定用于验证服务器的 CA 证书并开启 TLS。使用 `caching_sha2_password` 的本地实例如果出现 `PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED`，可将 `MYSQL_SERVER_PUBLIC_KEY` 设为该实例可信 RSA 公钥文件的路径。两项均使用 PEM 格式，相对路径从项目根目录解析。容器部署时需一并挂载对应文件并传入环境变量。

使用 MySQL 或 PostgreSQL 时，先创建目标数据库并授予应用账号读写权限。MySQL 使用 InnoDB，PostgreSQL 数据库使用 UTF-8 编码。启动脚本和容器默认使用 `DATABASE_URL` 执行所选后端的迁移。若应用账号只有数据读写权限，可为迁移程序 临时设置 `MIGRATION_DATABASE_URL`，使用同一数据库上有建表、修改表及读写权限的账号。API 服务仍使用 `DATABASE_URL`。

如果 MySQL 报 `CREATE command denied ... for table 'alembic_version'`，请让数据库管理员提供迁移账号。该账号需要在目标库拥有 `SELECT`、`INSERT`、`UPDATE`、`DELETE`、`CREATE`、`ALTER`、`DROP`、`INDEX` 和 `REFERENCES` 权限。应用账号还需能对 `alembic_version` 执行 `SELECT ... FOR UPDATE`。 [MySQL 授权](https://dev.mysql.com/doc/refman/8.0/en/grant.html) [MySQL 锁定读](https://dev.mysql.com/doc/refman/8.0/en/innodb-locking-reads.html)

如果同一个账号负责迁移和运行，请用一致的库名写法授予权限。MySQL 默认将库级 `GRANT` 中的 `_` 视为通配符，给 `wealth\_wallet` 和 `wealth_wallet` 分别授权，可能导致迁移权限被先匹配的授权遮蔽。可通过 `SELECT CURRENT_USER()` 和 `SHOW GRANTS` 检查当前匹配的账号及授权。 [MySQL 库名匹配规则](https://dev.mysql.com/doc/refman/8.4/en/grant.html)

在仓库根目录，设置临时连接串并运行 `.\run.ps1 migrate` 或 `bash run.sh migrate`。迁移成功后清除 `MIGRATION_DATABASE_URL`，再正常启动。Compose 部署可用 `docker compose run --rm -e MIGRATION_DATABASE_URL wallet node --experimental-strip-types backend/node/src/cli.js migrate`，随后用常规配置启动服务。

修改连接串后，应用使用目标库里的数据。若需在新库中继续使用原有账本，可先从原库导出 Excel，再导入新库，并重新设置用户及其账本授权。

## SQLite 加密与格式转换

在仓库根目录的 `.env` 或进程环境中设置 `SQLITE_ENCRYPTION`。省略此项或设置为 `true` 时，应用、迁移、Demo 和全量备份使用 SQLCipher 4 兼容格式。首次创建加密库时，如果 `SQLITE_PASSWORD` 留空，程序会生成随机口令并写入 `.env`。打开已有加密库时，缺少密码会提示填写原口令。启动日志只显示自动生成的配置项和文件位置。设置为 `false` 时，应用及全量备份使用原生 SQLite，无需数据库口令。

切换已有数据库的模式前，先停止服务，将 `DATABASE_URL` 保持指向源文件，并设置 `SQLITE_PASSWORD`。加密时该密码用于新库，解密时该密码用于打开源库。以下为 Node 示例，Python 对应命令见 [迁移指南](MIGRATION.md)。首次使用运维命令前在仓库根目录运行 `npm --prefix backend/node ci` 安装后端依赖。以下命令均从根目录运行。

- 将明文库转换为加密库，运行 `node --experimental-strip-types backend/node/src/cli.js encrypt ./data/wallet-encrypted.db`。
- 将加密库转换为明文库，运行 `node --experimental-strip-types backend/node/src/cli.js decrypt ./data/wallet-plaintext.db`。

命令保留源文件，生成通过完整性校验的新副本。完成后将 `DATABASE_URL` 指向新文件，设置对应的 `SQLITE_ENCRYPTION`，再启动服务。旧备份也可以按相同步骤转换。

## 备份与恢复

系统管理员可以通过设置下载 SQLite 全量备份，也可以运行 `node --experimental-strip-types backend/node/src/cli.js backup`。备份与应用数据库采用相同的加密模式，加密备份使用当前 `SQLITE_PASSWORD`。普通用户可导出授权账本的 Excel 或 JSON，这些导出文件为明文。

恢复会替换同一实例全部用户的数据。关闭财富钱包进程后，从根目录运行 `node --experimental-strip-types backend/node/src/cli.js restore <备份路径> --confirm`。备份与目标数据库须使用相同的加密模式，加密时还须使用同一密码。工具校验完整性和迁移版本，先创建恢复前备份，清除待恢复副本中的会话和限流记录后再替换目标数据库。

MySQL 和 PostgreSQL 由数据库管理员使用数据库原生工具做全量备份与恢复，例如 `mysqldump` 或 `pg_dump`。应用内授权账本的 Excel 和 JSON 导出适用于三种数据库。

## 服务器部署

现有 Docker Compose 示例使用 Node 服务，将服务限制在宿主机回环地址。通过 HTTPS 反向代理访问，`APP_ENV=server` 会启用 Secure Cookie。Compose 从宿主机环境或 `.env` 读取预设配置。SQLite 连接串使用容器内路径，MySQL 或 PostgreSQL 连接串使用容器能访问的数据库主机名和端口。自动生成的口令写入数据卷中的 `/app/data/.env`，容器重建后仍可读取。转换已有 SQLite 卷时，停止服务，再用 `docker compose run --rm wallet node --experimental-strip-types backend/node/src/cli.js encrypt /app/data/wallet-encrypted.db` 或对应的 `decrypt` 命令。示例 Nginx 配置需填入实际域名和证书路径。持久化数据与备份，并验证恢复流程。

## Excel 与 CSV 导入导出

Excel 模板和导出的 `Account Snapshots` 工作表都按日期排列。首列表头跟随当前界面语言显示为 `时间` 或 `Date`，其余列表头为账户名称。导入识别两种表头。快照 CSV 可用相同布局上传，支持 UTF-8、带 BOM 的 UTF-8 和 GB18030（含常见的 GBK）。日期可填 `2025-01-03`、`2025/1/3` 或 Excel 日期。同一天只填一行。空白余额跳过，`0` 记为实录余额，欠款填负数。独立快照表的纯金额使用账本统计币种，指定币种可写成 `-100.25 USD`。备注写在同一单元格的第二行起。

在「设置 → 导入导出」选择账本后，下载的模板会带上该账本的账户列。上传独立快照表时请选择有编辑权限的目标账本。导入按账户名称匹配，首次出现余额时自动建立新账户，遇到多个同名账户时提示歧义。

完整工作簿按 `Ledgers` 和 `Accounts` 的定义导入。`ledger_key` 和 `account_key` 是工作簿内的引用键。账本按名称和类型匹配，账户按账本和名称匹配。同名账户的导出快照列标题会附带账户引用键，导回原账本时可用该键区分同名账户。导出的 `Accounts` 表包含账户币种，快照金额与账户币种不同时会附上实录币种代码。导入日期横表的纯金额时，优先使用工作簿定义的账户币种，旧工作簿未定义账户币种时使用其中的账本统计币种。旧版逐笔快照表仍可导入，缺少 `currency` 时可使用 `Accounts` 中对应账户的币种。旧工作簿中标记为负债的账户，其正余额在导入时自动转换为负数。

Excel 模板和导出的所有工作表都按当前界面语言显示列标题。文件中的工作表名称沿用模板中的英文名称，导入预览和错误提示按界面语言显示工作表名称。可导入的工作表和汇率 CSV 支持中文标题、英文标题和旧版字段名。自定义字段映射 JSON 使用旧版字段名作为键，例如 `{"Ledgers":{"name":"我的账本标题"}}`。

金额和汇率建议保存为文本以保留完整精度。只有系统管理员可以通过 Excel 或 CSV 批量新增共享汇率。每次最多导入 5000 条余额。导入预览会执行校验并回滚，提交遇到任一行错误时整批回滚。
