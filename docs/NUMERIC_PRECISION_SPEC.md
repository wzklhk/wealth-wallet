# 财务数值精度规范

金额以主单位十进制字符串交换，以最小单位整数持久化。汇率保存为十进制文本。精度参数在 [numeric.json](../shared/domain/numeric.json)，币种小数位在 [currencies.json](../shared/domain/currencies.json)。Vue、独立 HTML、Android WebView、Node 使用同一个 [numeric.js](../shared/domain/numeric.js)。Python 的 [numeric.py](../backend/python/app/numeric.py) 读取相同配置。应用包内包含 Decimal，独立版不从网络加载。

## 字段

所有小数位均按去掉无效尾零后的十进制值判断。金额字段先校验 13 位整数和 6 位小数上限，再校验币种 d 位及有符号整数范围。当前 d 为 0 至 4。业务金额须满足绝对值小于 10^13，乘 10^d 后为整数且绝对值不超过 9223372036854775807。

| 字段 | 整数位 / 小数位 | 负值、零、空值 | 存储及展示 |
|---|---|---|---|
| 余额、债务、调整 | 13 / min(6,d) | 可负、可零、必填 | 整数最小单位，显示 d 位 |
| 收入、支出、投资收益或损失、转入转出 | 13 / min(6,d) | 非负、可零、必填，方向由类型决定 | 同上 |
| 汇率 | 14 / 16 | 大于等于 10^-16 且小于 10^14，必填 | 文本，不补固定尾零 |
| 资产、负债总额、净值、收支汇总、投资净损益 | 派生，受计算精度限制 / d | 资产负债总额非负，净值和损益可负。允许零，缺少依据时可空 | 不写回原记录，按 d 位输出 |
| 增长率、储蓄率 | 派生，受计算精度限制 / 4 | 可负可零，基数非正或数据不完整时为空 | 无持久化，按比例传输，页面百分比最多 1 位 |
| 资产占比 | 1 / 12 | 0 到 1，总额非正或不完整时为空 | 同上 |

没有独立基金份额、资产数量、单价或投资收益率字段。新增时应单独定义范围、精度、方向、空值及持久化方式，不套用金额规则。缺失快照保留 MISSING，沿用保留 CARRIED_FORWARD，实录含零保留 UPDATED。空白横表格跳过。分母为零时通用除法报错，业务指标在除法前处理不可用状态。

## 运算及输出

常规算术 384 位有效数字，汇率倒数和路径积 64 位，采用 ROUND_HALF_EVEN。沿用逐笔折算到目标币种后再汇总的规则。金额录入超精度拒绝，换算和展示才按规定舍入。计算结果不参与原始数据回写。纯计数、日期、索引、图形坐标可以使用原生数值。提示框按数据索引取原始字符串。

```js
import { add, validate, serialize, format } from './numeric.js'
import { minor, major } from './common.js'

const amount = validate('3704.10', 'amount')
const units = minor(amount, 'CNY')
major(units, 'CNY')                  // '3704.10'
serialize(add('0.1', '0.2'))         // '0.3'
format('1.005', 2)                   // '1.00'
```

parse / deserialize 解析有限十进制，serialize 输出无指数文本。validate 负责业务字段，normalize 仅供外部数值入口。add、subtract、multiply、divide、sum、average 返回 Decimal。compare、equals、min、max、abs 用于比较和取值。round 返回 Decimal，format 返回定长文本。Python 在 localcontext(CALC) 或 localcontext(FX) 内使用 Decimal 运算，通过 as_minor、as_major、quantize、decimal_text 转换。不要把浮点运算结果传入 Decimal 补救精度。

## 入口及兼容

1. API 优先传字符串。Node 保留 JSON 数值原文，Python 财务路由使用 NumberToken，第三方汇率同样保留词法值。客户端不得先将长数字转为 Number。财务文本最多 100 字符，允许正负号、小数点和科学计数法。非法字符、非有限数、空值、越界值不可替换成零。
2. XLSX 数字保留来源类型直到字段校验。文本、CSV 和手工输入不做尾差修正。公式、缓存公式结果和错误单元格拒绝。快照、流水、汇率均以字符串导出。模板 JSON 先转义可能跨 XML 块的代理对，再分片，读入拼接后解码。
3. 只对外部数值中超过字段小数上限且有效位数为 16 或 17 的值尝试 15 位有效数字候选。原值及候选整数位不得越界，候选必须符合小数限制。误差上限取 10^-9、原值绝对值乘 8.881784197001252×10^-16、字段最小步长的一半三者最小值。仍须通过符号、币种和存储校验。合法的高精度汇率原样保留。外部数值与真实尾差无法绝对区分，要求严格逐位传递时必须使用文本。
4. JS normalizationCounts() 和 Python NORMALIZATIONS 仅累计进程内金额、汇率修正次数。重复预览可能重复计数，不记录账户、原值、用户名或单元格内容。
5. SQLite 和服务端保持定点整数及汇率 TEXT，Android 用 Long.parseLong 和游标字符串，独立模式以整数文本保存。禁止对汇率文本做字典序大小比较、隐式浮点聚合或将图表坐标用于计算。不得假设已被 Excel 或旧客户端舍入的数据可逆。
