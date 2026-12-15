const { showFeedback, navigateTo, reLaunch } = require('../../utils/interaction')
const { getUserMessage } = require('../../utils/user-feedback')
const withPageState = require('../../utils/page-state')
const businessApi = require('../../utils/business-api')
function decorateTodayClass(item) {
const timeParts = String(item.timeRange || '').split(' - ')
return Object.assign({}, item, {
timeStart: timeParts[0] || '--:--',
timeEnd: timeParts[1] || '--:--',
})
}
function decorateWorkspacePageData(pageData) {
const safeData = pageData || {}
const actions = (safeData.quickActions || []).slice()
if (!actions.some((item) => item && item.id === 'bookings')) {
actions.unshift({ id: 'bookings', title: '课程表', desc: '查看全部待上团课、私教预约与学员名单。' })
}
return Object.assign({}, safeData, {
quickActions: actions,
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
},
onShow() {
this.syncPageData()
},
async syncPageData() {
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
hasPermission: ['coach', 'admin'].includes(runtime.role),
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
hasPermission: ['coach', 'admin'].includes(runtime.role),
avatarText: runtime.userProfile.nickname ? runtime.userProfile.nickname.slice(0, 1) : '教',
})
} finally {
this.setData({ pageLoading: false })
}
},
hydratePageData(runtime) {
const app = getApp()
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
hasPermission: ['coach', 'admin'].includes(runtime.role),
avatarText: runtime.userProfile.nickname ? runtime.userProfile.nickname.slice(0, 1) : '教',
pageLoading: false,
})
return Boolean(cachedPageData)
},
onTapAction(event) {
const { actionId } = event.currentTarget.dataset
if (actionId === 'class') {
const next = (this.data.pageData.todayClasses || []).find((item) => item.bookedCount > item.checkedCount + item.absentCount)
if (next) this.goClassDetail({ currentTarget: { dataset: { classId: next.id } } })
else showFeedback({ title: '今日没有待核销的场次', icon: 'none' })
return
}
const routeMap = {
bookings: '/pages/workspace/bookings/index',
manual: '/pages/workspace/manual/index',
distribute: '/pages/workspace/distribute/index',
class: '/pages/workspace/class/index',
schedule: '/pages/workspace/schedule/index',
}
const targetPath = routeMap[actionId]
if (!targetPath) {
return
}
navigateTo({ url: targetPath })
},
goMyCourseBookings() {
navigateTo({ url: '/pages/workspace/bookings/index' })
},
goClassDetail(event) {
const { classId } = event.currentTarget.dataset
navigateTo({
url: '/pages/workspace/class/index?classId=' + classId,
})
},
}))
