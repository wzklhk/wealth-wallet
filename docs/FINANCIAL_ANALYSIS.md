# 分析模板与查询

在财务分析展开查询条件，选择账本、账户、币种、范围和粒度，添加图表、调整顺序和列数。点「保存到指定模板」输入名称和描述。「保存模板」更新选中的工作台。「编辑模板」同时保存当前配置，箭头调整列表次序。选中名称即可重新查询。手机窄屏只改变 CSS 列数，切回桌面恢复保存的 1、2 或 3 列。现有图表没有独立的像素尺寸、自由坐标、公式或自定义指标编辑器。

旧服务前端只写当前源 localStorage 的 wealth-analytics-templates:用户ID。注销没有必然清空它，但其他站点、设备及清除存储后无法从服务器找回。旧离线版使用 filePreferences，关闭或重开即清空。新版本首次发现当前用户数据库为空且浏览器有旧项时，询问确认后迁入，成功才删除旧键。已经丢失的内存数据无法恢复。未命名图表草稿、侧栏宽度和外观仍属于设备或会话偏好。

服务端 0008 在 users 增加可空 analysis_json，按用户主键定位。GET /api/analysis-templates 返回 revision 和 items，PUT 原子替换有序集合，校验版本号、用户账本和账户权限。409 请刷新并重新编辑。每项包含 id、name、description、schema_version=1、created_at、updated_at、query、workspace。顺序由数组位置确定。workspace 包含 layout 和有序 charts，每张图保存 id、title、type、metric、dimension、indicators、showLegend 和可选的 seriesStyles。query 包含 ledgerIds、accountId、ledgerType、accountType、currency、granularity 和范围。保存配置后按当前数据查询，不保存图像或报表结果。删除或撤权导致失效的引用需先修正或删除对应模板。每用户最多 5000 个模板，集合 JSON 约限 150 万字符。

文件版要保存 .xlsx 后才可关闭，IndexedDB 和 Android SQLite 在持久化成功后才发布修改。服务器模板按账户隔离，本地模式每个钱包一套。

## 日期约定

- period=custom 保存 start 和 day，起止均包含，按本地日历 YYYY-MM-DD 传给后端。禁止反向、无效、未来结束日及超过 1840 天的日期差。
- period=recent 只保存 recent.count 正整数和 recent.unit。days、weeks 包含今天，回溯 N 天或 7N 天共计该天数。months、quarters、years 按自然月回退 N、3N、12N 个月，超出月份天数取月末。例如 2026-12-14 最近 12 个月从 2025-12-14 开始。范围上限分别是 1841 天、263 周、60 月、20 季度、5 年。
- 保留数字快捷选项 6、12、36，包含当前月，从第一个月的 1 日开始。手工编辑日期切换为固定模式。
- 每次执行前由共享 resolveTimeRange 取设备本地日期，只用 UTC 日历运算处理纯日期，避免时区偏移。粒度独立为 day、week、month、quarter、year。按自然季度分组，首末段截断至查询起止日。服务器仍执行自身的日期及权限校验。

## 折线和数据点

新增或编辑折线图、面积图、堆叠占比图时，展开「数据系列样式」，再展开目标系列。超过 5 条时可按显示名搜索。账本和资产分类按当前查询生成，首次展开可能需要加载历史分类。取消丢弃草稿，保存立即更新工作台。要跨设备保留，请再保存模板。单条恢复只去掉当前系列的覆盖值，全部恢复也清除暂时没有数据的系列配置。

| 字段 | 取值与默认值 |
| --- | --- |
| symbolMode | all 全部、auto 自动、none 不显示。普通和面积图默认 all，占比图默认 none，仅有一个有效点时默认 all。明确选择 none 始终生效 |
| symbol | circle、emptyCircle（默认）、rect、diamond、triangle |
| symbolSize | 2 至 12 的整数，默认 5 px |
| color | #RRGGBB，省略时按稳定键和主题选择调色板颜色 |
| lineWidth / lineType | 1 至 5 的整数，默认 2 px。solid（默认）、dashed、dotted |
| smooth / showLabel | 布尔值，默认都关闭。标签使用原金额或占比格式 |

统计粒度决定历史点，日期轴自行省略刻度。全部显示保留每个有效点，自动按图宽与标记大小选择可见标记，隐藏标记仍可沿轴查看提示。标签可单独开启，密集区可能重叠。数值为零时仍绘制，缺失仍留空，资产分类沿用原有的无值与补零规则。改变范围时保留当前图表并提示加载，只采用最新响应。空结果进入空状态，失败时清空旧结果并提示错误。财务分析使用即时更新，其他页面仍沿用原动画。

### 模板示例

版本 1 的 workspace.charts 中每张图可以包含以下字段。无样式的旧图表直接采用默认值，非法属性逐项忽略。

```json
{
  "seriesStyles": {
    "indicator:assets": { "symbol": "diamond", "color": "#10B981" },
    "indicator:liabilities": { "symbolMode": "none", "lineType": "dashed" }
  }
}
```

指标使用 indicator 加原指标键。账本和账户使用 ledger 或 account 加数字 ID，如 account:35。原资产分类按同名合并时，使用组内升序 ID，如 account:2,35。组成员改变即为另一组。其余维度使用 account_type、ledger_type、institution、currency、investable 加原始分类值，以冒号分隔。文本分类本身改名视为新分类。语言、排序和短期无数据不会删除样式。自动颜色在有限调色板内可能重复，可手工指定。
