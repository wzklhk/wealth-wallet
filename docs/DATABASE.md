# 数据库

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

完整列类型与数据库约束见 Alembic 迁移。SQLite、MySQL 和 PostgreSQL 共用同一套迁移。SQLite 启用外键约束，通过 `BEGIN IMMEDIATE` 串行化 API 写事务。MySQL 和 PostgreSQL 锁定 Alembic 版本行串行化 API 写事务，并用可重复读提供读取请求的一致视图。MySQL 应用表使用 InnoDB、`utf8mb4` 和区分大小写的二进制排序规则。账户归档后仍可读取归档前的快照和估值。快照余额按该笔 `currency` 的最小货币单位存储，欠款用负数表示。

账本图标使用 `ledgers.icon` 保存 Unicode 文本（包括 Emoji），空字符串使用默认图标。账本目录、估值结果和工作簿共用同一字段。

快照历史按日期分页时，先选出当前页中可见的日期，再通过同一条查询返回这些日期内的可见记录。这样各数据库都可以按完整日期分组分页。

迁移 `0003` 删除旧版账户的 `currency` 列并保留已有快照中的币种和余额。SQLite 需要 3.35 或更新版本。该迁移只支持升级。

迁移 `0004` 将旧负债账户的历史余额转换为负数，并删除账户的 `balance_type` 列。升级后同一账户可以在不同日期出现正数、零和负数，迁移只支持升级。

迁移 `0005` 将已有 `admin` 账号标为系统管理员，将旧默认显示名 `Admin` 更新为 `Administrator`，保留其他显示名、密码和账本授权。SQLite 快照主键改用自增序列，删除后原 ID 不会分配给新快照。账号的账本授权继续存放在 `user_ledgers`，没有新增业务表。迁移只支持升级。

迁移 `0006` 新增账户的 `currency` 列，按最近一笔快照的币种填充。没有快照的账户使用所在账本的统计币种。快照原始币种和余额继续用于历史估值。

迁移 `0007` 将 SQLite 账本和账户主键改为自增序列，保留已有数据和外键引用。删除后原 ID 不会分配给新建的账本或账户。该迁移只支持升级。删除账本或账户时，应用在同一事务内处理关联表及主记录。

## 跨数据库测试

后端测试默认使用临时 SQLite 文件。对 MySQL 或 PostgreSQL 运行相同的 API 和迁移测试时，将 `WEALTH_WALLET_TEST_DATABASE_URL` 指向专用测试库，再从 `backend/` 执行 `python -m pytest`。测试会按用例创建并清理独立的 MySQL 数据库或 PostgreSQL schema。MySQL 测试用户需要创建和删除这些数据库的权限，PostgreSQL 测试用户需要在该测试库中创建 schema 的权限。
