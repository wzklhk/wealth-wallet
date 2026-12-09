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
| accounts | id、ledger_id、name、type、balance_type、currency、institution、description、icon、color、sort_order、is_investable、is_archived、opened_on、archived_at、created_at、updated_at |
| account_snapshots | id、account_id、snapshot_date、balance、currency、notes、created_by、created_at、updated_at。账户和日期唯一，余额为非负整数 |
| exchange_rates | id、base_currency、quote_currency、rate、rate_date、source、supersedes_id、created_at。修正保留原记录 |
| financial_records | id、ledger_id、可选 account_id、record_date、record_type、category、amount、currency、granularity、period_start、period_end、description、created_by、created_at、updated_at、voided_at |
| sessions | 会话令牌摘要、用户、过期时间 |
| login_limits | 登录限流计数及窗口 |

完整列类型与数据库约束见 Alembic 初始迁移。SQLite 使用 SQLCipher 加密，以 `SQLITE_PASSWORD` 解锁后才读写，并启用外键约束。写事务串行化。快照存在后冻结账户币种和资产负债属性。账户归档后仍可读取归档前的快照和估值。
