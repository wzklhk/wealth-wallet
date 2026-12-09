import { ElMessageBox } from 'element-plus'
import { i18n } from './i18n'

export function confirm(message: string) {
  return ElMessageBox.confirm(message, {
    confirmButtonText: i18n.global.t('common.confirm'),
    cancelButtonText: i18n.global.t('common.cancel'),
  })
}
