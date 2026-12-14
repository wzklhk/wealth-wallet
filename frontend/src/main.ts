import { createApp } from 'vue'
import { createPinia } from 'pinia'
import { ElCollapse, ElCollapseItem, ElConfigProvider, ElDialog, ElOption, ElSelect } from 'element-plus'
import 'element-plus/es/components/collapse/style/css'
import 'element-plus/es/components/collapse-item/style/css'
import 'element-plus/es/components/collapse-transition/style/css'
import 'element-plus/es/components/dialog/style/css'
import 'element-plus/es/components/select/style/css'
import 'element-plus/es/components/message/style/css'
import 'element-plus/es/components/message-box/style/css'
import 'element-plus/theme-chalk/dark/css-vars.css'
import App from './App.vue'
import { i18n } from './i18n'
import { router } from './router'
import './style.css'

createApp(App).use(createPinia()).use(router).use(i18n)
  .component('ElCollapse', ElCollapse)
  .component('ElCollapseItem', ElCollapseItem)
  .component('ElConfigProvider', ElConfigProvider)
  .component('ElDialog', ElDialog)
  .component('ElOption', ElOption)
  .component('ElSelect', ElSelect)
  .mount('#app')

if (import.meta.env.WALLET_ANDROID === 'true') {
  Object.assign(window,{walletBack() {
    const overlay = [...document.querySelectorAll<HTMLElement>('.el-message-box__close, .el-dialog__headerbtn, .mobile-scrim')]
      .filter(el=>el.getClientRects().length).at(-1)
    if (overlay) { overlay.click(); return true }
    if (router.currentRoute.value.path !== '/') { router.back(); return true }
    return false
  }})
  document.addEventListener('visibilitychange',()=>{
    if (!document.hidden) window.dispatchEvent(new Event('wallet-resume'))
  })
}
