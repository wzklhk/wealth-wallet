# 数据库

Python 迁移位于 [Alembic](../backend/python/migrations/versions)，两端遵守 [公共版本清单](../shared/schemas/database.json)。每次调整表结构时必须为同一版本编写两端升级逻辑并运行往返测试。升级备份和还原见[迁移指南](MIGRATION.md)。货币小数位以 [精度表](../shared/domain/currencies.json) 为准。

```mermaid
erDiagram
    users ||--o{ user_ledgers : joins
    ledgers ||--|{ user_ledgers : has
    ledgers ||--o{ accounts : contains
    accounts ||--o{ account_snapshots : has
    ledgers ||--o{ financial_records : contains
    accounts o|--o{ financial_records : references
```

| 表 | 字段和约束 |
| --- | --- |
| users | id、唯一 username、password_hash、display_name、base_currency、language、is_active、is_admin、created_at、updated_at |
| ledgers | id、name、type、description、base_currency、icon、color、is_archived、archived_at、created_at、updated_at |
| user_ledgers | 联合主键 user_id 和 ledger_id，role、include_in_total、is_hidden、sort_order、created_at。每个账本至少有一个已启用 OWNER |
| accounts | id、ledger_id、name、currency（新增快照的默认币种）、type、institution、description、icon、color、sort_order、is_investable、is_archived、opened_on、archived_at、created_at、updated_at |
| account_snapshots | id、account_id、snapshot_date、balance、currency、notes、created_by、created_at、updated_at。账户和日期唯一，余额为有符号整数 |
| exchange_rates | id、base_currency、quote_currency、rate、rate_date、source、supersedes_id、created_at。修正保留原记录 |
| financial_records | id、ledger_id、可选 account_id、record_date、record_type、category、amount、currency、granularity、period_start、period_end、description、created_by、created_at、updated_at、voided_at |
| sessions | 会话令牌摘要、用户、过期时间 |
| login_limits | 登录限流计数及窗口 |

完整列类型与数据库约束见 [Node.js 迁移程序](../backend/node/src/migrate.js)。新库直接创建 `0007` 结构，旧库按 `alembic_version` 中的版本执行所需升级，未知版本会被拒绝。运行 `.\run.ps1 migrate` 或 `bash run.sh migrate` 可独立执行迁移。SQLite、MySQL 和 PostgreSQL 共用同一套迁移。SQLite 启用外键约束，在写事务起始处对版本表执行不修改记录的 UPDATE，先取得写锁再读取权限。MySQL 和 PostgreSQL 锁定 `alembic_version` 版本行串行化 API 写事务，并用可重复读提供读取请求的一致视图。MySQL 应用表使用 InnoDB、`utf8mb4` 和区分大小写的二进制排序规则。账户归档后仍可读取归档前的快照和估值。快照余额按该笔 `currency` 的最小货币单位存储，欠款用负数表示。

账本图标使用 `ledgers.icon` 保存 Unicode 文本（包括 Emoji），空字符串使用默认图标。账本目录、估值结果和工作簿共用同一字段。

快照历史按日期分页时，先选出当前页中可见的日期，再在同一读取事务中返回这些日期内的可见记录。这样各数据库都可以按完整日期分组分页。

迁移 `0003` 删除旧版账户的 `currency` 列并保留已有快照中的币种和余额。SQLite 需要 3.35 或更新版本。该迁移只支持升级。

迁移 `0004` 将旧负债账户的历史余额转换为负数，并删除账户的 `balance_type` 列。升级后同一账户可以在不同日期出现正数、零和负数，迁移只支持升级。

迁移 `0005` 将已有 `admin` 账号标为系统管理员，将旧默认显示名 `Admin` 更新为 `Administrator`，保留其他显示名、密码和账本授权。SQLite 快照主键改用自增序列，删除后原 ID 不会分配给新快照。账号的账本授权继续存放在 `user_ledgers`，没有新增业务表。迁移只支持升级。

迁移 `0006` 新增账户的 `currency` 列，按最近一笔快照的币种填充。没有快照的账户使用所在账本的统计币种。快照原始币种和余额继续用于历史估值。

迁移 `0007` 将 SQLite 账本和账户主键改为自增序列，保留已有数据和外键引用。删除后原 ID 不会分配给新建的账本或账户。该迁移只支持升级。删除账本或账户时，应用在同一事务内处理关联表及主记录。

## 测试

运行 `npm --prefix backend/node test`。测试使用独立的临时 SQLite 文件及内存库，覆盖鉴权、事务回滚、金额精度、历史版本升级、加密转换和恢复。

要在 MySQL 或 PostgreSQL 上运行同一套 API 用例，可将环境变量 `WEALTH_WALLET_TEST_DATABASE_URL` 指向专用测试库。每个用例独立创建并清理随机命名的 MySQL 数据库或 PostgreSQL schema，测试账号需有相应创建与删除权限。加密与文件恢复用例始终使用临时 SQLite。
