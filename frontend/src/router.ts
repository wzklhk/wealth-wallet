import { createRouter, createWebHistory } from 'vue-router'
const Dashboard = () => import('./views/Dashboard.vue')

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/', component: Dashboard },
    { path: '/ledgers', component: () => import('./views/Ledgers.vue') },
    { path: '/accounts', component: () => import('./views/Accounts.vue') },
    { path: '/snapshots', component: () => import('./views/Snapshots.vue') },
    { path: '/finance', component: () => import('./views/Finance.vue') },
    { path: '/analytics', component: Dashboard, props: { analytics: true } },
    { path: '/settings', component: () => import('./views/Settings.vue') },
    { path: '/:pathMatch(.*)*', redirect: '/' },
  ],
})
