import { parse } from 'csv-parse/sync'
import { fromBufferPromise } from 'yauzl'
import { check, ApiError } from './common.js'
import { sheets, rates, readRows, readWorkbook } from './workbook-format.js'

export { sheets, reports, snapshots, records, rates, workbook } from './workbook-format.js'

async function validateZip(buffer) {
  const zip = await fromBufferPromise(buffer)
  try {
    let size = 0
    for await (const entry of zip.eachEntry()) {
      check(size + entry.uncompressedSize <= 25000000, 413, 'Uncompressed workbook exceeds 25 MB')
      for await (const part of await zip.openReadStreamPromise(entry)) {
        size += part.length
        check(size <= 25000000, 413, 'Uncompressed workbook exceeds 25 MB')
      }
    }
  } finally {
    zip.close()
  }
}
export async function uploaded(buffer, filename, mapping) {
  for (const [name, aliases] of Object.entries(mapping))
    check(
      Object.hasOwn(sheets, name) &&
        aliases &&
        typeof aliases === 'object' &&
        !Array.isArray(aliases) &&
        Object.values(aliases).every((v) => typeof v === 'string'),
      422,
      'Field mapping must use a sheet name and canonical-to-uploaded header pairs',
    )
  try {
    if (filename.toLowerCase().endsWith('.csv')) {
      let content
      try {
        content = new TextDecoder('utf8', { fatal: true }).decode(buffer)
      } catch {
        content = new TextDecoder('gb18030', { fatal: true }).decode(buffer)
      }
      return readRows(rates, parse(content, { relax_column_count: true }), mapping, [], true)
    }
    check(filename.toLowerCase().endsWith('.xlsx'), 422, 'Choose an .xlsx workbook or a .csv file')
    await validateZip(buffer)
    return await readWorkbook(buffer, mapping)
  } catch (error) {
    if (error instanceof ApiError) throw error
    throw new ApiError(422, 'Cannot read the workbook or CSV')
  }
}
