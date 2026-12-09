# 架构

Vue 3、Vite、TypeScript、Vue I18n、Element Plus、Pinia、Vue Router、Axios 和 ECharts 构成浏览器界面。FastAPI 路由位于 `backend/app/api/`，统一使用 `/api` 前缀。后端通过 SQLAlchemy 访问 SQLite，使用 Alembic 迁移，使用 openpyxl 读写工作簿。FastAPI 可以同源托管前端构建产物。

界面文案维护在 `frontend/src/locales/`，页面通过 Vue I18n 的 `t()` 按键引用，新增文案时同步更新中英文语言包。登录后的语言来自用户资料，登录前优先使用浏览器保存的偏好，其次使用服务端的 `DEFAULT_LANGUAGE`。同一语言设置用于 Element Plus、图表、日期和金额展示。`frontend/src/api-errors.ts` 负责翻译界面可识别的 API 错误，保留 API 和导入导出文件的原有格式。

登录后的语言按钮通过 `PATCH /api/users/me/language` 更新当前账户的语言偏好。

浏览器使用 HttpOnly 会话 Cookie。会话令牌以 SHA-256 摘要存储，密码以 Argon2id 存储。浏览器与 API 同源，写请求要求 `X-Wealth-Request: 1` 请求头。公开注册默认关闭，系统管理员管理用户，账本所有者管理成员。系统管理员仍须拥有账本成员资格才能通过财务 API 访问该账本。

历史估值采用统计日及以前的最近余额，归档日期保留历史范围。历史日期采用该日的汇率；今天采用该日及以前最新可用的记录，估值返回来源与日期。无法折算的账户保留明细并标记汇总不完整。金额 API 使用主货币单位的十进制字符串。

月度汇总按账本、月份、类型、分类和币种覆盖对应明细。留空分类的月度汇总覆盖当月同类型、同币种的全部明细；本月汇总从录入日开始用于统计。汇总和逐笔记录均不会自动改写快照。作废的记录保留在数据库中，从日常查询、报表和导出中移除。Phase 2 的推算支出、完整归因和目标模拟由后续工作实现。
