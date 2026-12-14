import { i18n, importSheetLabel } from './i18n'

// The API returns English detail strings to existing clients. Translate known details at the UI boundary.
const chineseDetails: Record<string, string> = {
  'Account not found': '找不到该账户',
  'Account opening date cannot be in the future': '开户日期不能晚于今天',
  'Active user not found': '找不到该已启用用户',
  'Ambiguous account name in the selected ledger': '所选账本中有多个同名账户',
  'Ambiguous ledger name and type': '有多个账本的名称和类型相同',
  'An active system administrator is required': '必须保留至少一位已启用的系统管理员',
  'Archived account': '账户已归档',
  'Archived ledger': '账本已归档',
  "Assign another active owner for this user's ledgers first": '请先为该用户的账本指定另一位已启用的所有者',
  'A ledger must keep an active owner': '账本必须保留至少一位已启用的所有者',
  'A record cannot change ledgers': '不能变更记录所属的账本',
  'A quote already exists for this currency pair and date': '该币种对在所选日期已有汇率',
  'Cannot disable the current administrator': '不能停用当前登录的管理员',
  'Cannot disable the built-in administrator': '不能停用内置管理员',
  'Cannot read the workbook or CSV': '无法读取工作簿或 CSV',
  'Choose a valid historical range of up to five years': '请选择不超过五年的有效历史区间',
  'Choose a reference rate date up to today': '请选择今天或更早的汇率日期',
  'Choose a valuation date up to today': '请选择今天或更早的统计日期',
  'Choose a ledger for the snapshot table': '请选择要导入余额快照的账本',
  'Choose an .xlsx workbook or a .csv file': '请选择 .xlsx 工作簿或 .csv 文件',
  'Choose two different currencies': '请选择两种不同的币种',
  'Confirm a correction to the current quote. Historical reports may change.': '请确认修正当前汇率。历史报表可能会变化。',
  'Confirm changes to existing snapshots. Historical reports will recalculate.': '请确认修改已有快照。历史报表将重新计算。',
  'Could not create a valid SQLite backup': '无法创建有效的 SQLite 备份',
  'Could not reach the reference rate provider': '暂时无法连接汇率来源，可以重试或手动填写',
  'Current password is incorrect': '当前密码不正确',
  'Database constraint violation': '违反数据库约束',
  'Database unavailable. Verify migrations and retry.': '数据库不可用。请检查迁移状态后重试。',
  'Duplicate account and date in the batch': '批量操作中有重复的账户和日期',
  'Edit the existing monthly summary or use a distinct category': '请编辑已有月度汇总或使用其他分类',
  'Endpoint not found': '找不到该接口',
  'Enter a nonnegative amount for this record type': '此记录类型要求输入非负金额',
  'Explicitly confirm removing accounts with nonzero balances from current totals': '请确认从当前统计中移除余额非零的账户',
  'Field mapping must be a JSON object': '字段映射必须是 JSON 对象',
  'Field mapping must use a sheet name and canonical-to-uploaded header pairs': '请按工作表名称配置字段映射，将模板字段对应到上传文件的列标题',
  'Financial record not found': '找不到该财务记录',
  'Insufficient ledger permissions': '账本权限不足',
  'Invalid legacy balance type': '旧版工作簿的资产负债属性无效',
  'Invalid username or password': '用户名或密码不正确',
  'Invalid workbook or CSV': '工作簿或 CSV 无效',
  'Ledger not found': '找不到该账本',
  'Member not found': '找不到该成员',
  'Maximum 5000 rows per sheet': '每张业务表最多支持 5000 条记录',
  'Method Not Allowed': '不支持此请求方法',
  'Missing or repeated workbook key': '工作簿中有缺失或重复的键',
  'Missing same-origin request header': '缺少同源请求头',
  'Monthly period overlaps the ledger archive date': '月度区间与账本归档日期重叠',
  'Monthly summaries are entered for the entire ledger': '月度汇总须按整个账本录入',
  'No import rows found': '未找到可导入的行',
  'No reference rate available for this currency pair and date': '该币种对在所选日期暂无参考汇率',
  'Not Found': '找不到请求的资源',
  'Only administrators may edit shared exchange rates': '只有系统管理员可以编辑共享汇率',
  'Opening date must precede existing snapshots and cannot be in the future': '开户日期不得晚于已有快照日期或今天',
  'Preview requires one date and unique accounts': '预览要求快照日期相同，且账户不能重复',
  'Record account must belong to the ledger': '关联账户必须属于该账本',
  'Record date falls on or after the archive date': '记录日期不能等于或晚于归档日期',
  'Sign in to continue': '请登录后继续',
  "Snapshot date is outside the account's lifetime": '快照日期超出账户的有效时间范围',
  'Snapshot date cannot be in the future': '快照日期不能晚于今天',
  'Snapshot date falls on or after the archive date': '快照日期不能等于或晚于归档日期',
  'Snapshot not found': '找不到该快照',
  'System administrator required': '此操作需要系统管理员权限',
  'The operation conflicts with existing data': '该操作与已有数据冲突',
  'The quote to correct is unavailable': '要修正的汇率已不可用',
  'The reference rate provider returned an invalid quote': '汇率来源返回了无效报价，可以重试或手动填写',
  'Try again later': '请稍后重试',
  'Uncompressed workbook exceeds 25 MB': '工作簿解压后超过 25 MB',
  'Unknown export format': '不支持该导出格式',
  'Upload exceeds 5 MB': '上传文件超过 5 MB',
  'User not found': '找不到该用户',
  'Username already exists': '用户名已存在',
  'Workbook has no recognized import sheets': '工作簿没有可识别的导入工作表',
}

const detailPatterns: Array<[RegExp, string]> = [
  [/^Amount exceeds ([A-Z]{3}) precision or storage range$/, '金额超出 $1 的精度或存储范围'],
  [/^Provide the referenced (\w+) in its definition sheet$/, '请在对应的定义工作表中提供引用的 $1'],
  [/^(.+): field mapping contains unknown canonical fields$/, '$1中的字段映射包含未知的模板字段'],
  [/^(.+): one header cannot map to two fields$/, '$1中的同一列标题映射到了两个字段'],
  [/^(.+): duplicate column (.+)$/, '$1中存在重复列 $2'],
  [/^(.+): duplicate account columns$/, '$1中存在重复的账户列'],
  [/^(.+): every balance column needs an account name$/, '$1中的每个余额列都需要账户名称'],
  [/^(.+): account column (.+) is missing from Accounts$/, '$1中的账户列 $2 未在「账户」工作表中定义'],
  [/^(.+): row (\d+) has a balance without an account column$/, '$1 第 $2 行存在没有对应账户列的余额'],
  [/^(.+): invalid date on row (\d+)$/, '$1 第 $2 行的日期无效'],
  [/^(.+): duplicate date on row (\d+)$/, '$1 第 $2 行的日期重复'],
  [/^(.+): missing columns (.+)$/, '$1缺少列 $2'],
  [/^(.+): maximum 5000 rows$/, '$1最多支持 5000 行'],
  [/^(.+): maximum 5000 balances$/, '$1每次最多导入 5000 条余额'],
  [/^(.+): too many columns$/, '$1的列数超出限制'],
  [/^(.+): row (\d+) column ([A-Z]+\d+): use values instead of formulas or error cells$/, '$1 第 $2 行 $3 请填写值，避免使用公式或错误单元格'],
  [/^(.+): use values instead of formulas or error cells$/, '请在「$1」中填写值，避免使用公式或错误单元格'],
]

export function translateApiDetail(detail: string) {
  if (i18n.global.locale.value !== 'zh-CN') return detail
  if (Object.hasOwn(chineseDetails, detail)) return chineseDetails[detail]
  const localized = detail.replace(/^[^:]+(?=: )/, prefix => importSheetLabel(prefix))
  for (const [pattern, message] of detailPatterns) {
    if (pattern.test(localized)) return localized.replace(pattern, message)
  }
  return localized
}

const validationPatterns: Array<[RegExp, string]> = [
  [/^Value error, Each ledger can have only one role$/, '每个账本只能分配一个角色'],
  [/^Value error, Unsupported ISO 4217 currency$/, '不支持该 ISO 4217 币种'],
  [/^Field required$/, '必填字段'],
  [/^Extra inputs are not permitted$/, '不允许额外的字段'],
  [/^String should have at least (\d+) characters?$/, '至少需要 $1 个字符'],
  [/^String should have at most (\d+) characters?$/, '最多允许 $1 个字符'],
  [/^String should match pattern (.+)$/, '格式须匹配 $1'],
  [/^Input should be greater than or equal to (.+)$/, '数值不得小于 $1'],
  [/^Input should be less than or equal to (.+)$/, '数值不得大于 $1'],
  [/^Input should be greater than (.+)$/, '数值须大于 $1'],
  [/^Input should be less than (.+)$/, '数值须小于 $1'],
  [/^Decimal input should have no more than (\d+) (?:digits in total|digits)$/, '数字最多允许 $1 位'],
  [/^Decimal input should have no more than (\d+) decimal places$/, '小数最多允许 $1 位'],
  [/^Decimal input should have no more than (\d+) digits before the decimal point$/, '整数部分最多允许 $1 位'],
  [/^Input should be a finite number$/, '请输入有限数值'],
  [/^Input should be a valid (?:decimal|number)(?:, .+)?$/, '请输入有效数值'],
  [/^Input should be a valid integer(?:, .+)?$/, '请输入有效整数'],
  [/^Input should be a valid date(?: or datetime)?(?:, .+)?$/, '请输入有效日期'],
  [/^Input should be a valid boolean(?:, .+)?$/, '请输入有效的布尔值'],
  [/^Input should be a valid string$/, '请输入有效文本'],
]

export function translateValidation(message: string) {
  if (i18n.global.locale.value !== 'zh-CN') return message
  message = message.replace(/^Value error, (?=Decimal input|Input should be)/, '')
  for (const [pattern, translation] of validationPatterns) {
    if (pattern.test(message)) return message.replace(pattern, translation)
  }
  return message
}

export function translateImportError(message: string) {
  if (i18n.global.locale.value !== 'zh-CN') return message
  const translated = translateApiDetail(message)
  if (translated !== message) return translated
  return message.split('; ').map(detail => {
    const field = /^(\w[\w.]*): (.+)$/.exec(detail)
    return field ? `${field[1]}: ${translateValidation(field[2])}` : detail
  }).join('; ')
}
