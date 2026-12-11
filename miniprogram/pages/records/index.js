const withPageState = require('../../utils/page-state')
const api = require('../../utils/business-api')
const { getUserMessage } = require('../../utils/user-feedback')
const { navigateTo } = require('../../utils/interaction')
const FILTERS = [{ value: 'all', label: '全部' }, { value: 'completed', label: '已完成' }, { value: 'pending', label: '待到店' }, { value: 'cancelled', label: '取消与缺席' }, { value: 'distribute', label: '权益派发' }]
Page(withPageState({
data: { runtime: {}, targetUserId: '', targetUserName: '', filter: 'all', filters: FILTERS, isSelf: true, user: null, assets: null, summary: { all: 0, completed: 0, pending: 0, cancelled: 0, distribute: 0, groupUsed: 0, privateUsed: 0 }, records: [], nextOffset: 0, hasMore: false, loadingMore: false, moreError: '' },
onLoad(options) {
const targetUserId = options && options.userId ? String(options.userId).trim() : ''
const targetUserName = options && options.userName ? decodeURIComponent(String(options.userName)) : ''
this.setData({ targetUserId, targetUserName })
},
onShow() { this.syncPageData() },
onHide() { this._recordsRequest = (this._recordsRequest || 0) + 1 },
onUnload() { this._recordsRequest = (this._recordsRequest || 0) + 1 },
async syncPageData() {
const request = (this._recordsRequest || 0) + 1
this._recordsRequest = request
this.setData({ records: [], nextOffset: 0, hasMore: false, loadingMore: false, moreError: '' })
const runtime = await getApp().getRuntimeSnapshotAsync()
if (request !== this._recordsRequest) return
this.setData({ runtime })
if (!runtime.isAuthenticated) { this.setData({ user: null, assets: null }); return }
const payload = { filter: this.data.filter, offset: 0, limit: 20 }
if (this.data.targetUserId) payload.targetUserId = this.data.targetUserId
const result = await api.getUserCourseRecords(payload)
if (request !== this._recordsRequest) return
this.setData({
isSelf: Boolean(result.isSelf), user: result.user || null, assets: result.assets || null,
summary: result.summary || { all: 0, completed: 0, pending: 0, cancelled: 0, distribute: 0, groupUsed: 0, privateUsed: 0 },
records: Array.isArray(result.records) ? result.records : [],
nextOffset: Number(result.nextOffset || 0), hasMore: Boolean(result.hasMore),
})
},
onReachBottom() { this.onLoadMore() },
async onLoadMore() {
if (!this.data.hasMore || this.data.pageBusy || this.data.pageError || this.data.loadingMore) return
const request = this._recordsRequest
this.setData({ loadingMore: true, moreError: '' })
try {
const payload = { filter: this.data.filter, offset: this.data.nextOffset, limit: 20 }
if (this.data.targetUserId) payload.targetUserId = this.data.targetUserId
const result = await api.getUserCourseRecords(payload)
if (request !== this._recordsRequest) return
const seen = new Set(this.data.records.map((item) => item.id))
const appended = (result.records || []).filter((item) => !seen.has(item.id))
this.setData({ records: this.data.records.concat(appended), nextOffset: Number(result.nextOffset || 0), hasMore: Boolean(result.hasMore) })
} catch (error) {
if (request === this._recordsRequest) this.setData({ moreError: getUserMessage(error, '加载更多失败，请重试') })
} finally {
if (request === this._recordsRequest) this.setData({ loadingMore: false })
}
},
onFilter(event) {
const filter = event.currentTarget.dataset.filter
if (!FILTERS.some((item) => item.value === filter) || filter === this.data.filter) return
this.setData({ filter }); this.syncPageData()
},
goLogin() { navigateTo({ url: '/pages/login/index?returnTo=profile' }) },
}))
