import { ElMessageBox } from 'element-plus'
import { i18n } from './i18n'

export function confirm(message: string, confirmButtonText = i18n.global.t('common.confirm')) {
  return ElMessageBox.confirm(message, {
    confirmButtonText,
    cancelButtonText: i18n.global.t('common.cancel'),
  })
}
