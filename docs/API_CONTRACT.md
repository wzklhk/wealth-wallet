# 两个 HTTP 后端的共同约定

[OpenAPI 基线](../shared/contracts/openapi.json) 基于恢复后的 FastAPI 路由及请求模型，补充了响应字段、会话及写入头，覆盖 41 条路径、58 个方法与路径组合。两端运行时均可访问后端 /docs 及 /openapi.json。Fastify 的 {id} 和 FastAPI 的 {ledger_id} 等占位符表示同一个路径位置。测试按占位符位置比较。返回值的部分动态对象在 OpenAPI 中未细化，另见 [前端 DTO](../frontend/src/types.ts) 和 [契约测试](../scripts/contract-test.mjs)。

- 地址前缀 /api。GET /health 返回 status=ok。POST /auth/login 接收 username 和 password，签发 HttpOnly、SameSite=Strict 的 wealth_session Cookie。所有写操作带 X-Wealth-Request 请求头，值为 1。APP_ENV=server 启用 Secure，需经 HTTPS 访问。
- 账本成员分 OWNER、EDITOR、VIEWER，权限详见架构文档。未登录 401，权限不足或缺少写入头 403，不可见或不存在 404，冲突 409，体积超限 413，参数校验 422，限流 429。错误码为 HTTP 状态码，detail 是消息或含 loc、msg、type 的数组。校验器原文可能存在差异。
- 账本、账户、快照、流水通常创建返回 201，更新及查询 200，删除 204。批量快照预览及提交返回 200。使用 offset 从 0 开始，limit 通常默认 100，账户默认 500，常规分页上限 500，用户列表上限 200。快照按日期和 ID 倒序，paginate_by_date=true 按日期分页。账户按账本、排序值、ID，账本按成员排序值、名称、ID。
- 日期 YYYY-MM-DD，审计时间按 UTC 无时区后缀的 ISO 日期时间。金额和汇率建议总用十进制字符串传输。库内整数最小货币单位，超出精度拒绝，折算按目标币种半偶舍入。汇率按最短路径、日期优先再按币种代码。明细保留缺失、实录和沿用状态。
- 请求分类历史时（include_allocation_history=true），/analytics 和 /dashboard 附加 allocation_accounts。该数组将授权范围内各历史期出现过的账户去重为 {id, name}，以便识别期末已归档的系列。账本沿用 history[].ledgers。分类汇总与金额不变。
- GET 和 PUT /analysis-templates 使用当前用户和 `{revision,items}`，冲突返回 409。版本 1 的每张图可以带 [seriesStyles](FINANCIAL_ANALYSIS.md)。GET /exports/xlsx 和 POST /imports 接受 [scope](EXCEL_SCHEMA.md)。
- GET /dashboard 和 /analytics 使用 start、day、granularity 和可重复 ledger_id 等参数，/analytics/balance-sheet 返回时点评估。GET /exports/xlsx 及 multipart POST /imports 用于跨模式交换。preview 默认为 true，saved 和 errors 表示实际导入结果。GET /exports/json 用于读取。
- 先分别运行两种服务模式的 test，再构建一次服务前端，运行 `node scripts/contract-test.mjs`。测试使用临时 SQLite、回环端口 18887（检查 18886 未启动 API）和随机密码，需两端依赖。覆盖方法与路径集合、会话、错误、CRUD、余额、报表、双向切换和端口释放。可传入空测试目录进行额外工作簿交换，勿传入个人数据目录。

金额、余额和汇率优先传十进制字符串，兼容未加引号的 JSON 数值。仅数值来源可能触发受限尾差处理，见[精度规范](NUMERIC_PRECISION_SPEC.md)。返回财务数值使用十进制字符串或业务定义的 null。
