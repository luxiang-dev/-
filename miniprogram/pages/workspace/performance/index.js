const { getUserMessage } = require('../../../utils/user-feedback')
const withPageState = require('../../../utils/page-state')
const businessApi = require('../../../utils/business-api')
const { currentMonth, canUseWorkspace, performanceKey } = require('../performance-data')
function initialPerformance() {
  const latestMonth = currentMonth()
  return {
    performanceType: 'all', performanceRows: [],
    performance: null, performanceBusy: false, performanceError: '', performanceExpanded: false,
    performanceMonth: latestMonth, latestMonth, performanceYear: '', latestYear: latestMonth.slice(0, 4),
  }
}
Page(withPageState({
data: Object.assign({ runtime: {}, hasPermission: false }, initialPerformance()),
onShow() { return this.syncPageData(true) },
hydratePageData(runtime) {
const hasPermission = canUseWorkspace(runtime)
if (!hasPermission || this.data.runtime.userProfile?.id !== runtime.userProfile.id) {
this._performanceData = null
this.setData(initialPerformance())
}
this.setData({ runtime, hasPermission })
},
async syncPageData(reuse = false) {
const app = getApp()
const id = this._syncRequestId = (this._syncRequestId || 0) + 1
this.hydratePageData(app.getRuntimeSnapshot())
const runtime = await app.getRuntimeSnapshotAsync()
if (id !== this._syncRequestId) return
this.hydratePageData(runtime)
if (!canUseWorkspace(runtime)) return
const latestMonth = currentMonth()
if (latestMonth !== this.data.latestMonth) this.setData({ latestMonth, latestYear: latestMonth.slice(0, 4), performanceYear: '', performanceMonth: latestMonth, performance: null })
if (reuse && !this.data.performanceYear) {
const cached = app.getViewCache(performanceKey(runtime, this.data.performanceMonth), { maxAge: 15000 })
if (cached) {
this._performanceData = cached
this.setData({ performanceError: '' })
return this.presentPerformance(this.data.performanceType)
}
}
return this.loadPerformance()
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
if (!year && month === this.data.latestMonth) getApp().setViewCache(performanceKey(runtime, month), performance)
this._performanceData = performance
this.presentPerformance(this.data.performanceType)
}
} catch (error) {
if (current()) this.setData({ performanceBusy: false, performanceError: getUserMessage(error, '跟进与报表资料暂时无法读取，请稍后重试') })
}
},
presentPerformance(type) {
const byType = this._performanceData.byType
const all = Object.assign({}, this._performanceData)
delete all.byType
const reports = Object.assign({ all }, byType)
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
}))
