const { showFeedback, navigateTo, reLaunch } = require('../../utils/interaction')
const { getUserMessage } = require('../../utils/user-feedback')
const withPageState = require('../../utils/page-state')
const businessApi = require('../../utils/business-api')
const { dateKey } = require('../../utils/schedule-calendar')
const currentMonth = () => dateKey(new Date()).slice(0, 7)
function canUseWorkspace(runtime) {
return Boolean(runtime && runtime.isAuthenticated && (runtime.isStaff || ['coach', 'admin'].includes(runtime.role)))
}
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
performanceType: 'all', performanceRows: [],
performance: null, performanceBusy: false, performanceError: '', performanceExpanded: false,
performanceMonth: currentMonth(), latestMonth: currentMonth(), performanceYear: '', latestYear: currentMonth().slice(0, 4),
},
onLoad(options = {}) {
this._openPerformance = options.section === 'performance'
},
onShow() {
const latestMonth = currentMonth()
if (latestMonth !== this.data.latestMonth) this.setData({ latestMonth, latestYear: latestMonth.slice(0, 4), performanceYear: '', performanceMonth: latestMonth, performance: null })
return this.syncPageData()
},
async loadPerformance() {
const { runtime, performanceMonth: month, performanceYear: year } = this.data
if (!canUseWorkspace(runtime)) return
const request = this._performanceRequest = (this._performanceRequest || 0) + 1
const pageRequest = this._syncRequestId
const current = () => this._performanceRequest === request && this._syncRequestId === pageRequest &&
this.data.runtime.userProfile?.id === runtime.userProfile.id && this.data.performanceMonth === month && this.data.performanceYear === year
this.setData({ performanceBusy: true, performanceError: '' })
try {
const performance = await businessApi.getOwnCoachPerformance(year ? { year } : { month })
if (year && (performance.year !== year || !Array.isArray(performance.months))) throw new Error('跟进与报表资料暂时无法读取，请稍后重试')
if (current()) {
this._performanceData = performance
this.presentPerformance(this.data.performanceType)
}
} catch (error) {
if (current()) this.setData({ performanceBusy: false, performanceError: getUserMessage(error, '跟进与报表资料暂时无法读取，请稍后重试') })
}
},
presentPerformance(type) {
const { byType, ...all } = this._performanceData
const reports = { all, ...byType }
const labels = { all: '全部', group: '团课', private: '私教', unknown: '未记录' }
const performanceRows = byType ? Object.keys(labels).filter(key => reports[key]).map(key => {
const { taught, checkins, incomeText } = reports[key]
return { type: key, label: labels[key], taught, checkins, incomeText }
}) : []
const performanceType = performanceRows.some(row => row.type === type) ? type : 'all'
this.setData({ performance: reports[performanceType], performanceType, performanceRows, performanceBusy: false })
},
onPerformanceType(event) {
if (!this.data.performance || !this._performanceData) return
this.presentPerformance(event.currentTarget.dataset.type)
},
showMonthlyComparison() {
if (this.data.performanceYear) return
const year = this.data.performanceMonth.slice(0, 4)
this.setData({ performanceYear: year, performance: null })
return this.loadPerformance()
},
onPerformanceYear(event) {
const year = event.detail.value
if (!/^\d{4}$/.test(year) || year > this.data.latestYear || year === this.data.performanceYear) return
const selected = year + this.data.performanceMonth.slice(4)
this.setData({ performanceYear: year, performanceMonth: selected > this.data.latestMonth ? this.data.latestMonth : selected, performance: null })
return this.loadPerformance()
},
openPerformanceMonth(event) {
if (!this.data.performanceYear) return
const month = event.currentTarget.dataset.month || this.data.performanceMonth
if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || month > this.data.latestMonth) return
this.setData({ performanceMonth: month, performanceYear: '', performance: null, performanceExpanded: true })
return this.loadPerformance()
},
onPerformanceMonth(event) {
const month = event.detail.value
if (month === this.data.performanceMonth || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || month > this.data.latestMonth) return
this.setData({ performanceMonth: month, performance: null })
return this.loadPerformance()
},
togglePerformance() {
this.setData({ performanceExpanded: !this.data.performanceExpanded })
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
if (!canUseWorkspace(runtime)) return
if (this._openPerformance) {
this._openPerformance = false
this.setData({ performanceExpanded: true }, () => wx.pageScrollTo({ selector: '#performance', duration: 200 }))
}
const performanceRequest = this.loadPerformance()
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
this._performanceData = null
this.setData({ performanceType: 'all', performanceRows: [], performance: null, performanceExpanded: false, performanceError: '', performanceBusy: false, performanceYear: '', performanceMonth: currentMonth() })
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
