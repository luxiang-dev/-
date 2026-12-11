const { showFeedback, navigateTo, reLaunch, setClipboardData, showActionSheet } = require('../../../utils/interaction')
const { getUserMessage } = require('../../../utils/user-feedback')
const withPageState = require('../../../utils/page-state')
const businessApi = require('../../../utils/business-api')
function cacheKey(runtime) {
const id = runtime && runtime.currentStore && runtime.currentStore.id ? runtime.currentStore.id : 'default'
return 'admin:dashboard:' + id
}
Page(withPageState({
data: {
runtime: {},
pageData: {},
hasPermission: false,
activeTab: 'grant',
},
onLoad(options) {
if (options && options.tab === 'manual') this.setData({ activeTab: 'manual' })
},
onShow() {
this.syncPageData()
},
async syncPageData() {
const app = getApp()
const initial = app.getRuntimeSnapshot()
this.hydratePageData(initial)
const requestId = (this._syncRequestId || 0) + 1
this._syncRequestId = requestId
const runtime = await app.getRuntimeSnapshotAsync()
if (this._syncRequestId !== requestId) return
if (!runtime.isAuthenticated) { reLaunch({ url: '/pages/login/index' }); return }
this.hydratePageData(runtime)
try {
const pageData = await businessApi.getAdminDashboardData({ storeId: runtime.currentStore.id })
if (this._syncRequestId !== requestId) return
app.setViewCache(cacheKey(runtime), pageData)
this.setData({ runtime, pageData, hasPermission: runtime.role === 'admin', pageError: '' })
} catch (error) {
if (this._syncRequestId !== requestId) return
this.setData({
pageError: getUserMessage(error, '加载失败，请重试'),
runtime,
pageData: app.getAdminPageData(),
hasPermission: runtime.role === 'admin',
})
}
},
hydratePageData(runtime) {
const app = getApp()
if (!runtime || !runtime.isAuthenticated) return false
const cached = app.getViewCache(cacheKey(runtime))
this.setData({
runtime,
pageData: cached || app.getAdminPageData(),
hasPermission: runtime.role === 'admin',
})
return Boolean(cached)
},
onSelectTab(event) {
const tab = event.currentTarget.dataset.tab
if (tab && tab !== this.data.activeTab) this.setData({ activeTab: tab })
},
onOpenStorePicker() {
const stores = this.data.runtime.stores || []
if (!stores.length) { showFeedback({ title: '暂无可选门店，请先启用门店', icon: 'none' }); return }
showActionSheet({
itemList: stores.map((item) => item.name),
success: (res) => {
if (stores[res.tapIndex]) { getApp().switchStore(stores[res.tapIndex].id); this.syncPageData() }
},
})
},
onExport() {
const rows = (this.data.pageData.auditLogs || []).map((item) => [item.time, item.operatorName, item.targetName, item.packageName, item.amount, item.payType, item.remark].map((v) => String(v || '').replace(/[\t\r\n]/g, ' ')).join('\t'))
if (!rows.length) { showFeedback({ title: '暂无记录可复制', icon: 'none' }); return }
setClipboardData({ data: '日期\t操作人\t学员\t套餐\t实收金额\t收款方式\t备注\n' + rows.join('\n'), success: () => showFeedback({ title: '已复制，可粘贴到表格', icon: 'none' }) })
},
onOpenCorrections() {
const id = this.data.runtime && this.data.runtime.currentStore ? this.data.runtime.currentStore.id : ''
navigateTo({ url: '/pages/workspace/adjust/index?storeId=' + encodeURIComponent(id) })
},
onRetry() {
this.syncPageData()
},
}))
