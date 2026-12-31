const { navigateTo, reLaunch, openClassRoster } = require('../../utils/interaction')
const { getUserMessage } = require('../../utils/user-feedback')
const withPageState = require('../../utils/page-state')
const businessApi = require('../../utils/business-api')
const { currentMonth, canUseWorkspace, performanceKey } = require('./performance-data')
const { COACH_QUICK_ACTIONS } = require('../../utils/app-config')
function decorateTodayClass(item) {
const timeParts = String(item.timeRange || '').split(' - ')
return Object.assign({}, item, {
timeStart: timeParts[0] || '--:--',
timeEnd: timeParts[1] || '--:--',
})
}
function decorateWorkspacePageData(pageData) {
const safeData = pageData || {}
return Object.assign({}, safeData, {
quickActions: COACH_QUICK_ACTIONS,
todayClasses: (safeData.todayClasses || []).map(decorateTodayClass),
})
}
function buildWorkspaceCacheKey(runtime) {
const userId = runtime && runtime.userProfile && runtime.userProfile.id ? runtime.userProfile.id : 'guest'
const storeId = runtime && runtime.currentStore && runtime.currentStore.id ? runtime.currentStore.id : 'default'
return 'workspace:' + userId + ':' + storeId
}
Page(withPageState({
data: {
runtime: {},
pageData: {},
hasPermission: false,
pageLoading: false,
avatarText: '',
performance: null, performanceError: '', performanceMonth: currentMonth(),
},
onShow() { return this.syncPageData(true) },
async loadPerformance(reuse = false) {
const { runtime } = this.data
if (!canUseWorkspace(runtime)) return
const id = this._syncRequestId
const app = getApp()
const month = currentMonth()
const key = performanceKey(runtime, month)
this.setData({ performanceMonth: month, performanceError: '', performance: null })
try {
const cached = reuse === true && app.getViewCache(key, { maxAge: 15000 })
const result = cached || await businessApi.getOwnCoachPerformance({ month })
if (id !== this._syncRequestId) return
if (!cached) app.setViewCache(key, result)
const { taught, checkins, incomeText } = result
this.setData({ performance: { taught, checkins, incomeText } })
} catch (error) {
if (id === this._syncRequestId) this.setData({ performanceError: getUserMessage(error, '跟进与报表资料暂时无法读取，请稍后重试') })
}
},
async syncPageData(reuse = false) {
const app = getApp()
const initialRuntime = app.getRuntimeSnapshot()
const hadCachedData = this.hydratePageData(initialRuntime)
const requestId = (this._syncRequestId || 0) + 1
this._syncRequestId = requestId
if (!hadCachedData && !(this.data.pageData && this.data.pageData.todayClasses)) {
this.setData({ pageLoading: true })
}
const runtime = await app.getRuntimeSnapshotAsync()
if (this._syncRequestId !== requestId) {
return
}
if (!runtime.isAuthenticated) {
reLaunch({ url: '/pages/login/index' })
return
}
this.hydratePageData(runtime)
if (!canUseWorkspace(runtime)) return
const performanceRequest = this.loadPerformance(reuse)
try {
const pageData = await businessApi.getWorkspaceViewData({
storeId: runtime.currentStore.id,
coachId: runtime.userProfile.id,
})
if (this._syncRequestId !== requestId) {
return
}
app.setViewCache(buildWorkspaceCacheKey(runtime), pageData)
this.setData({
runtime,
workspaceReady: true, pageData: decorateWorkspacePageData(pageData),
hasPermission: canUseWorkspace(runtime),
avatarText: runtime.userProfile.nickname ? runtime.userProfile.nickname.slice(0, 1) : '教',
})
} catch (error) {
if (this._syncRequestId !== requestId) {
return
}
this.setData({ pageError: getUserMessage(error, "加载失败，请重试") })
this.setData({
runtime,
pageData: this.data.workspaceReady ? this.data.pageData : decorateWorkspacePageData(app.getWorkspacePageData()),
hasPermission: canUseWorkspace(runtime),
avatarText: runtime.userProfile.nickname ? runtime.userProfile.nickname.slice(0, 1) : '教',
})
} finally {
if (this._syncRequestId === requestId) this.setData({ pageLoading: false })
await performanceRequest
}
},
hydratePageData(runtime) {
const app = getApp()
if (!canUseWorkspace(runtime) || runtime.userProfile.id !== this.data.runtime.userProfile?.id) {
this.setData({ performance: null, performanceError: '' })
}
if (!runtime || !runtime.isAuthenticated) {
this.setData({ hasPermission: false, workspaceReady: false, pageData: {} })
return false
}
const cachedPageData = app.getViewCache(buildWorkspaceCacheKey(runtime))
const keep = this.data.workspaceReady && buildWorkspaceCacheKey(this.data.runtime) === buildWorkspaceCacheKey(runtime)
const pageData = cachedPageData || (keep ? this.data.pageData : app.getWorkspacePageData())
this.setData({
runtime, workspaceReady: Boolean(cachedPageData || keep),
pageData: decorateWorkspacePageData(pageData),
hasPermission: canUseWorkspace(runtime),
avatarText: runtime.userProfile.nickname ? runtime.userProfile.nickname.slice(0, 1) : '教',
pageLoading: false,
})
return Boolean(cachedPageData)
},
onTapAction(event) {
const { actionId } = event.currentTarget.dataset
const routeMap = {
manual: '/pages/workspace/manual/index',
distribute: '/pages/workspace/distribute/index',
schedule: '/pages/workspace/schedule/index',
}
const targetPath = routeMap[actionId]
if (!targetPath) {
return
}
navigateTo({ url: targetPath })
},
goClassDetail(event) {
openClassRoster(event.currentTarget.dataset.classId)
},
}))
