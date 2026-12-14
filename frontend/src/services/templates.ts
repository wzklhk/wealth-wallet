import { repository } from '../repositories/factory'
import { readAnalyticsTemplates, type AnalyticsTemplate } from '../analytics-templates'

type Envelope = {revision:number; items:unknown[]}
const path = '/analysis-templates'
export function encodeTemplate(item: AnalyticsTemplate) {
  const query = {...item.query}
  const now = new Date().toISOString()
  return { ...item, id:item.id || Array.from(crypto.getRandomValues(new Uint8Array(16)), n=>n.toString(16).padStart(2,'0')).join(''), schema_version:1, description:item.description ?? '',
    created_at:item.created_at || now, updated_at:item.updated_at || now,
    query: query.period === 'custom' ? {...query,recent:undefined} : {...query,start:undefined,day:undefined} }
}
export function templateRepository() {
  let revision: number | undefined
  function decode(value:Envelope) {
    const items = readAnalyticsTemplates(JSON.stringify(value.items))
    if (items.length !== value.items.length) throw Error('Invalid saved templates')
    revision = value.revision
    return items
  }
  return {
    async load() { return decode((await repository.get<Envelope>(path)).data) },
    async save(items:AnalyticsTemplate[]) {
      if (revision === undefined) throw Error('Load templates first')
      return decode((await repository.put<Envelope>(path,{revision, items:items.map(encodeTemplate)})).data)
    },
  }
}
