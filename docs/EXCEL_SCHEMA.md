# Wealth Wallet XLSX v2

在设置的导入导出页下载空白模板、选模块导出，或选择文件和范围后先预览、核对计数及错误，再保存。文件模式还要保存工作簿。跨设备建议先全量导出，目标使用空钱包。普通 XLSX 是明文，妥善保管。浏览器文件版原有 Office 加密文件需在文件版解锁并主动另存明文副本再交换。不会导出密码、会话、签名材料或 API 密钥。

subject 为 Wealth Wallet v2。兼容 v1 和未标记旧文件，未知版本拒绝。标准字段、中英文别名见 shared/domain/headers.json。业务键按文本匹配，保留前导零。日期用 Excel 日期或 YYYY-MM-DD，金额是主单位十进制文本，导入按币种精度校验转换为整数，不能用 Excel 数值单元格恢复已经舍入的长数字。保留 Unicode、布尔、换行和空值。普通文本按字符串输出，业务单元格拒绝公式和错误值。

导入快照、流水和汇率时保留单元格类型。数值单元格才可按[统一规则](NUMERIC_PRECISION_SPEC.md)修复浮点尾差，例如余额 `3704.099999999999`。十进制文本、CSV 和带币种或备注的文本不会自动舍入。`3704.101 CNY` 仍会被拒绝。长金额、精确汇率优先使用文本。公式和错误值的提示附工作表、行号及单元格地址。分析模板 JSON 的 Unicode 转义在分片拼接后解码，字段和版本保持不变。

| Sheet | 字段 |
| --- | --- |
| Metadata | version=2、exported_at、scope |
| Ledgers | ledger_key、name、type、description、base_currency、icon、color |
| Accounts | account_key、ledger_key、name、currency、type、institution、description、icon、color、sort_order、is_investable、opened_on |
| Account Snapshots | 日期和各账户列，值为余额、可选币种和换行备注。兼容 account_key、snapshot_date、balance、currency、notes 明细。空白跳过，零实录，负数负债 |
| Exchange Rates | base_currency、quote_currency、rate、rate_date、source |
| Financial Records | ledger_key、account_key（可空）、record_date、record_type、category、amount、currency、granularity、description |
| FinancialAnalysisTemplates | id、part、parts、config_json。按列表顺序连续写入，每项 JSON 含完整[工作台](FINANCIAL_ANALYSIS.md)，按最多 15000 个 Unicode 码点切片，part 从 1 递增，缺片、乱序或引用不存在拒绝导入 |

query.ledgerIds 和 accountId 在文件内为 ledger_key 和 account_key，导入由定义表映射到目标 ID。服务全量导出额外提供 Monthly Summary、Balance Sheet、Net Worth History，导入忽略这些计算结果。原有归档标记、成员权限、审计、作废流水及被替代报价不在通用业务交换范围，完整服务器灾备仍需数据库备份。

GET /api/exports/xlsx 的 query 和 POST /api/imports 的表单均支持 scope。all 默认全量，catalog 为账本账户，snapshots 为余额，records 为流水，rates 为汇率，templates 为分析模板。资产关联模块带定义表。模板单独导出只带引用所需的定义。指定部分 ledger_id 时排除个人模板。导入完整文件时选择模块仍会处理其定义表。

服务端沿用既有事务合并，按可访问账本名和类型、账户名及文件键识别，拒绝歧义和无写权限的目标。模板同名或同 ID 不同内容视为冲突。预览及任一错误回滚全部写入。离线设置默认追加，重复快照、汇率或冲突模板会中止，逐笔流水可重复追加。选择覆盖并确认会替换整个离线钱包。服务器不提供全库覆盖导入。上传限 5 MB，解压 25 MB，单表 5000 行，建议大库分模块或分账本处理。

## 财务分析图表样式

FinancialAnalysisTemplates 沿用原分片 JSON 和 schema_version 1，无新增列或工作表。图表的可选 seriesStyles 见[财务分析](FINANCIAL_ANALYSIS.md)。Node、Python、Standalone 与 Android 本地模式采用同一编码。无样式的旧工作簿仍按默认样式打开。

工作簿内，账本和账户样式键的冒号后使用工作簿引用字符串组成的 JSON 数组，如 `account:["0007"]`，避免前导零或标点丢失。仅导出模板时也带出样式引用的账户和所属账本定义。导入时将数组映射为目标库 ID 并排序。已删除或无权导出的成员无法映射时略过对应样式，避免错误关联。查询条件引用缺失仍按原规则报错。其他样式键原样保留。跨端交换应先更新各端，旧程序的严格校验可能拒绝新增字段。
