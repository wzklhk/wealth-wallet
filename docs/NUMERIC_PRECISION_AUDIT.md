# 数值精度审计

范围覆盖 Vue 表单、渲染与文件模式，两个后端，SQLite 和服务器数据库定义，分析模板及 Android 桥。审计依据为源码、版本化迁移和隔离测试库，未读取个人账本内容。

| 位置 | 原风险或检查结果 | 处置 |
|---|---|---|
| shared/domain/common.js、schemas.js | 依赖导入时全局 Decimal 设置，字段超限提示笼统 | 独立 Decimal 构造器，按字段验证并输出十进制字符串，分开说明整数位、小数位、正数约束 |
| shared/domain/report-engine.js，Python services/reporting.py、api/reports.py | 已用 Decimal，但精度散落，Python 金额乘汇率曾在 64 位附近舍入 | 共用算术及比率配置，经过路径计算再以常规精度乘金额。保留缺失、沿用和实录状态 |
| Node app.js、entries.js，Python api/decimal_route.py、services/rate_quotes.py | Node 已保留 JSON 字面量，Python 默认 JSON 浮点解析可能损失最小单位 | 保留原数值词法及类型。API 字段名、路由、字符串响应和旧数值输入兼容 |
| workbook-format.js、snapshot_tables.py、workbooks.py | 快照横表过早转字符串，旧修补仅覆盖快照。ExcelJS 读取长模板时可能切断代理对 | 数字与文本分流，快照、流水、汇率共用验证。模板增加 JSON 转义，保留 v1/v2 导入和原字段 |
| frontend/src/format.ts、account-table.ts、analytics-charts.ts、Dashboard.vue、AnalyticsChart.vue | 比例格式化、正值筛选和部分提示框使用近似数，排序另有手写定点算法 | Decimal 比较、按币种展示、提示框回查原值。坐标和刻度仍为图形近似值 |
| Vue 表单、excel/model.ts、requests.ts、workbook.ts | 表单金额为文本，编辑时应保持原精度。预览、负债符号和流水方向已有十进制逻辑 | 复用统一构造器。保留表单自身语法，科学计数法支持在 API 和文件入口 |
| backend/node/src/migrate.js、db.js，Python models.py 和 migrations | 余额和流水从初始版本即为 BIGINT，汇率为文本。无已知历史浮点财务列 | 不改七张表、版本号及迁移。SQLite safeIntegers，MySQL bigNumberStrings，PostgreSQL int8 文本，Python int。SQL 用日期和键筛选，金额在应用层汇总 |
| Android WalletDb.java、platform/native.ts、独立 HTML | 超过 JS 安全整数的最小单位经过桥或 JSON 时有丢位风险 | 维持字符串和 64 位整数，扩展设备数据库回读与回滚断言。远程按 HTTPS 传输，WebView 复用共享包 |
| 备份与恢复 | 可直接恢复精确存储，不能恢复此前已丢失的原始精度 | 保持已有加密、备份、恢复和事务机制，不清空用户数据 |

扫描覆盖原生 Number、parseFloat、parseInt、Math、toFixed、reduce、四则运算、SQL 聚合、Python float、原生 Float/Double 和 JSON 解析。保留时间、索引、排序序号、字符串拼接、尺寸、图形渲染等非财务用途。新增 Node 静态测试检查关键文件中的常见误用，无法替代对隐式转换和业务含义的代码审查。

## 限制

- 误差判断是有上限的启发式。已被客户端或 Excel 数值单元格舍入的长数字无法恢复。外部自建 REAL 列、非项目迁移产生的数据库不在本次修复范围。
- 本轮不增加新财务字段，不修改汇率选路、历史估算、月汇总优先级。历史报表在精度边界可能因消除中间舍入而改变末位。
- 分片转义可能增加模板体积，仍受原有文件大小和行数限制。旧版本已保存的替换字符无法反推。环境验证边界见[测试报告](NUMERIC_PRECISION_TEST_REPORT.md)。
