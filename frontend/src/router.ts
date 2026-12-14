import { createRouter, createWebHashHistory, createWebHistory } from 'vue-router'
import { android, files } from './config/capabilities'
const Dashboard = () => import('./views/Dashboard.vue')

export const router = createRouter({
  history: files || android ? createWebHashHistory() : createWebHistory(),
  routes: [
    { path: '/', component: Dashboard },
    { path: '/ledgers', component: () => import('./views/Ledgers.vue') },
    { path: '/accounts', component: () => import('./views/Accounts.vue') },
    { path: '/snapshots', component: () => import('./views/Snapshots.vue') },
    { path: '/finance', component: () => import('./views/Finance.vue') },
    { path: '/analytics', component: () => import('./views/Analytics.vue') },
    { path: '/settings', component: () => import('./views/Settings.vue') },
    { path: '/:pathMatch(.*)*', redirect: '/' },
  ],
})
