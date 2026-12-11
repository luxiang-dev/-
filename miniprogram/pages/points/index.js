const withPageState = require('../../utils/page-state')
const businessApi = require('../../utils/business-api')
const { getUserMessage } = require('../../utils/user-feedback')
const { navigateTo, setClipboardData, showFeedback } = require('../../utils/interaction')
Page(withPageState({
data: { runtime: {}, pageData: null, nextOffset: 0, hasMore: false, loadingMore: false, moreError: '' },
onShow() { this.syncPageData() },
onHide() { this._syncRequestId = (this._syncRequestId || 0) + 1 },
onUnload() { this._syncRequestId = (this._syncRequestId || 0) + 1 },
async syncPageData() {
const request = (this._syncRequestId || 0) + 1
this._syncRequestId = request
const runtime = await getApp().getRuntimeSnapshotAsync()
if (request !== this._syncRequestId) return
this.setData({ runtime, pageData: null, nextOffset: 0, hasMore: false, loadingMore: false, moreError: '' })
if (!runtime.isAuthenticated) return
const pageData = await businessApi.getPointsViewData({ offset: 0, limit: 20 })
if (request === this._syncRequestId) {
this.setData({ pageData, nextOffset: Number(pageData.nextOffset || (pageData.records || []).length), hasMore: Boolean(pageData.hasMore) })
}
},
onReachBottom() { this.onLoadMore() },
async onLoadMore() {
if (!this.data.hasMore || this.data.pageBusy || this.data.pageError || this.data.loadingMore || !this.data.pageData) return
const request = this._syncRequestId
this.setData({ loadingMore: true, moreError: '' })
try {
const next = await businessApi.getPointsViewData({ offset: this.data.nextOffset, limit: 20 })
if (request !== this._syncRequestId) return
const existing = this.data.pageData.records || []
const seen = new Set(existing.map((r) => r.id))
const merged = existing.concat((next.records || []).filter((r) => !seen.has(r.id)))
this.setData({
pageData: Object.assign({}, this.data.pageData, { records: merged }),
nextOffset: Number(next.nextOffset || merged.length),
hasMore: Boolean(next.hasMore),
})
} catch (error) {
if (request === this._syncRequestId) this.setData({ moreError: getUserMessage(error, '加载更多失败，请重试') })
} finally {
if (request === this._syncRequestId) this.setData({ loadingMore: false })
}
},
goLogin() { navigateTo({ url: '/pages/login/index?returnTo=profile' }) },
onCopyInviteCode() {
if (!this.data.pageData || this.data.pageBusy || this.data.pageError) return
setClipboardData({ data: this.data.pageData.inviteCode, success: () => showFeedback({ title: '邀请码已复制', icon: 'success' }) })
},
}))
