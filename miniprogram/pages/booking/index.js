const { showModal } = require('../../utils/interaction')
const { getUserMessage } = require('../../utils/user-feedback')
const withPageState = require('../../utils/page-state')
const withPublicShare = require('../../utils/public-share')
const businessApi = require('../../utils/business-api')
const { confirmAction, showFeedback, navigateTo, openClassRoster } = require('../../utils/interaction')
const WEEKDAY_LABELS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']
function pad2(value) {
return String(value).padStart(2, '0')
}
function getDateKey(date) {
return date.getFullYear() + '-' + pad2(date.getMonth() + 1) + '-' + pad2(date.getDate())
}
function buildNextSevenDays() {
const today = new Date()
const dates = []
for (let index = 0; index < 7; index += 1) {
const current = new Date(today)
current.setDate(today.getDate() + index)
dates.push({
key: getDateKey(current),
label: index === 0 ? pad2(current.getMonth() + 1) + '/' + pad2(current.getDate()) + ' 今日' : pad2(current.getMonth() + 1) + '/' + pad2(current.getDate()) + ' ' + WEEKDAY_LABELS[current.getDay()],
displayMonthDay: pad2(current.getMonth() + 1) + '/' + pad2(current.getDate()),
displayWeekday: index === 0 ? '今日' : WEEKDAY_LABELS[current.getDay()],
})
}
return dates
}
const DEFAULT_DATE_KEY = buildNextSevenDays()[0].key
function bookingShareCard({ filters, pageData, runtime }) {
  const isPrivate = filters.type === 'private'
  const store = pageData.currentStore || runtime.currentStore
  return {
    title: 'ONE 泰拳格斗馆 · ' + (isPrivate ? '私教训练' : '团体训练') + '预约',
    imageUrl: isPrivate ? '/images/backgrounds/training-private.jpg' : '/images/backgrounds/training-group.jpg',
    params: {
      type: isPrivate ? 'private' : 'group',
      dateKey: filters.dateKey,
      coachId: isPrivate && filters.coachId !== 'all' ? filters.coachId : '',
      storeId: store && store.id,
    },
    previewParams: { storeName: store && String(store.name || '').slice(0, 32) },
  }
}
function decorateSchedule(schedule) {
const timeParts = String(schedule.timeRange || '').split(' - ')
const bookedCount = Number(schedule.bookedCount || 0)
const capacity = Number(schedule.capacity || 0)
return Object.assign({}, schedule, {
timeStart: timeParts[0] || '--:--',
timeEnd: timeParts[1] || '--:--',
progressPercent: capacity > 0 ? Math.min(100, Math.round((bookedCount / capacity) * 100)) : 0,
})
}
function normalizeCoach(coach) {
const specialties = Array.isArray(coach.specialties) ? coach.specialties : []
return Object.assign({}, coach, {
title: coach.title || '场馆人员', titleIsDefault: !coach.title,
specialties,
specialtiesText: specialties.join(' / '),
summaryText: specialties.length ? specialties.join(' / ') : (coach.bio || ''),
avatarText: (coach.name || '教').slice(0, 1),
searchText: [coach.name || '', coach.title || '', specialties.join(' '), coach.levelLabel || '', coach.bio || ''].join(' ').toLowerCase(),
})
}
function coachOptions(coaches, value, limit) {
const keyword = String(value || '').trim().toLowerCase()
const visible = []
for (const coach of coaches) {
if (keyword && !coach.searchText.includes(keyword)) continue
if (visible.length === limit) return { visibleCoachOptions: visible, hasMoreCoachOptions: true }
visible.push(coach)
}
return { visibleCoachOptions: visible, hasMoreCoachOptions: false }
}
function decorateBookingPageData(pageData, filters, coachKeyword, coachOptionsLimit = 20) {
const safeData = pageData || {}
const normalizedCoaches = (safeData.coaches || []).map(normalizeCoach)
const selectedCoach = normalizedCoaches.find((item) => item.id === (filters && filters.coachId))
return Object.assign({}, safeData, {
filters: Object.assign({}, safeData.filters, filters || {}),
coaches: normalizedCoaches,
...coachOptions(normalizedCoaches, coachKeyword, coachOptionsLimit),
privateCoachPreview: normalizedCoaches.slice(0, 3),
selectedCoach: selectedCoach || null,
resultCount: (safeData.schedules || []).length,
dates: buildNextSevenDays(),
schedules: (safeData.schedules || []).map(decorateSchedule),
})
}
function buildBookingCacheKey(runtime, filters) {
const safeRuntime = runtime || {}
const safeFilters = filters || {}
const userId = safeRuntime.userProfile && safeRuntime.userProfile.id ? safeRuntime.userProfile.id : 'guest'
const storeId = safeRuntime.currentStore && safeRuntime.currentStore.id ? safeRuntime.currentStore.id : 'default'
return [
'booking',
userId,
storeId,
safeFilters.type || 'group',
safeFilters.coachId || 'all',
safeFilters.dateKey || DEFAULT_DATE_KEY,
].join(':')
}
Page(withPageState(withPublicShare({
data: {
runtime: {}, staffUpcoming: false,
pageData: {},
filters: {
type: 'group',
coachId: 'all',
dateKey: DEFAULT_DATE_KEY,
},
coachPickerVisible: false,
coachKeyword: '',
coachOptionsLimit: 20,
bookingId: '',
privateStart: '10:00', privateEnd: '11:00', privatePending: null, privateSubmitting: false,
},
onLoad(options) {
this._explicitType = options.type === 'private' || options.type === 'group'
const type = options.type === 'private' ? 'private' : 'group'
const dates = buildNextSevenDays()
this._sharedStoreId = typeof options.storeId === 'string' ? options.storeId : ''
this.setData({ filters: Object.assign({}, this.data.filters, {
type,
coachId: type === 'private' ? options.coachId || 'all' : 'all',
dateKey: dates.some((date) => date.key === options.dateKey) ? options.dateKey : dates[0].key,
}) })
},
onShow() {
const today = buildNextSevenDays()[0].key
if (this.data.filters.dateKey < today) this.setData({ filters: Object.assign({}, this.data.filters, { dateKey: today }) })
return this.syncPageData({ reuse: true })
},
hydratePageData(runtime) {
const app = getApp()
const target = this._sharedStoreId ? { ...runtime, currentStore: { id: this._sharedStoreId } } : runtime
const cacheKey = buildBookingCacheKey(target, this.data.filters)
if (this._loadedBookingKey === cacheKey && this.data.bookingReady) return true
const cachedPageData = app.getViewCache(cacheKey)
this._loadedBookingKey = cachedPageData ? cacheKey : null
let pageData = cachedPageData
if (!pageData) {
pageData = app.getBookingPageData(this.data.filters)
const previousStore = this.data.runtime.currentStore
const previousCoaches = this.data.pageData.coaches
if (this.data.filters.type === 'private' && previousStore && runtime.currentStore &&
previousStore.id === runtime.currentStore.id && previousCoaches && previousCoaches.length) {
pageData = { ...pageData, coaches: previousCoaches }
}
}
this.setData({
runtime, bookingReady: Boolean(cachedPageData),
pageData: decorateBookingPageData(pageData, this.data.filters, this.data.coachKeyword, this.data.coachOptionsLimit),
})
return Boolean(cachedPageData)
},
async syncPageData({ reuse = false } = {}) {
const app = getApp()
const initialRuntime = app.getRuntimeSnapshot()
if (!initialRuntime.isStaff) {
this.resetStaffFilters()
this.hydratePageData(initialRuntime)
}
this.restorePrivatePending(initialRuntime)
const requestId = (this._syncRequestId || 0) + 1
this._syncRequestId = requestId
try {
let runtime = await app.getRuntimeSnapshotAsync()
if (this._syncRequestId !== requestId) return
if (runtime.isStaff) {
  await this.loadStaffBookings(runtime, requestId)
  return
}
if (this.data.runtime.isStaff) {
this.resetStaffFilters()
this.hydratePageData(runtime)
}
const storeId = this._sharedStoreId || runtime.currentStore.id
const loadBooking = (id) => businessApi.getBookingViewData({
userId: app.globalData.userProfile.id,
storeId: id,
filters: this.data.filters,
includeScheduleDates: false,
})
const cached = reuse && !this._sharedStoreId && app.getViewCache(buildBookingCacheKey(runtime, this.data.filters), { maxAge: 5000 })
let pageData = cached || await loadBooking(storeId)
if (this._syncRequestId !== requestId) return
if (this._sharedStoreId) {
if (!pageData.currentStore) {
this._sharedStoreId = ''
const stores = pageData.stores || []
const fallbackStore = stores.find((store) => store.id === runtime.currentStore.id) || stores[0]
if (fallbackStore) {
pageData = await loadBooking(fallbackStore.id)
if (this._syncRequestId !== requestId) return
this._sharedStoreId = pageData.currentStore ? pageData.currentStore.id : ''
}
}
}
runtime = { ...runtime, currentStore: pageData.currentStore || runtime.currentStore, stores: pageData.stores || runtime.stores }
this._loadedBookingKey = buildBookingCacheKey(runtime, this.data.filters)
if (!cached) app.setViewCache(this._loadedBookingKey, pageData)
this.setData({
runtime, bookingReady: true,
storeIndex: (runtime.stores || []).findIndex((store) => store.id === runtime.currentStore.id),
pageData: decorateBookingPageData(pageData, this.data.filters, this.data.coachKeyword, this.data.coachOptionsLimit),
})
this.restorePrivatePending(runtime)
} catch (error) {
if (this._syncRequestId !== requestId) {
return
}
this.setData({ pageError: getUserMessage(error, "加载失败，请重试") })
const runtime = app.getRuntimeSnapshot()
if (!runtime.isStaff) this.hydratePageData(runtime)
}
},
resetStaffFilters() {
if (this.data.staffUpcoming || this.data.filters.type === 'all' || this.data.runtime.isStaff) {
const dates = buildNextSevenDays()
const { type, dateKey } = this.data.filters
this.setData({ staffUpcoming: false, filters: { type: type === 'private' ? type : 'group', coachId: 'all', dateKey: dates.some(day => day.key === dateKey) ? dateKey : dates[0].key } })
}
},
onStaffScope(event) {
if (!this.data.runtime.isStaff) return
const staffUpcoming = event.currentTarget.dataset.scope === 'upcoming'
if (staffUpcoming === this.data.staffUpcoming) return
this.setData({ staffUpcoming })
return this.syncPageData()
},
onStaffDate(event) {
if (!this.data.runtime.isStaff) return
this.setData({ staffUpcoming: false, filters: { ...this.data.filters, dateKey: event.detail.value } })
return this.syncPageData()
},
async loadStaffBookings(runtime, requestId) {
  if (!this.data.runtime.isStaff && !this._explicitType) this.setData({ filters: { ...this.data.filters, type: 'all' } })
  const upcoming = this.data.staffUpcoming
  const { filters } = this.data
  const { type, dateKey } = filters
  this._loadedBookingKey = null
  const storeId = this._sharedStoreId || runtime.currentStore.id
  const key = runtime.role + ':' + (upcoming ? 'upcoming:' : '') + buildBookingCacheKey({ ...runtime, currentStore: { id: storeId } }, filters)
  if (this._staffKey !== key || !this.data.runtime.isStaff) {
    this._staffKey = null
    this.setData({ runtime, bookingReady: false, pageData: { filters, dates: buildNextSevenDays(), schedules: [] } })
  }
  const result = await businessApi.getCoachBookingsViewData(upcoming ? { type, upcoming: true } : { type, dateKey, storeId })
  if (this._syncRequestId !== requestId) return
  const schedules = result.classes.filter(item => !upcoming || (item.isUpcoming && (type === 'all' || item.type === type))).map((item) => ({
    ...item,
    venue: item.storeName,
    progressText: item.bookedCount + ' / ' + item.capacity,
  }))
  const stores = result.stores || runtime.stores || []
  const currentStore = result.currentStore || stores.find((store) => store.id === storeId) || {}
  this._staffKey = key
  this.setData({ bookingReady: true, runtime: { ...runtime, stores, currentStore }, storeIndex: stores.findIndex((store) => store.id === currentStore.id), pageData: decorateBookingPageData({ schedules }, filters) })
},
onEditClass(event) {
  const id = event.currentTarget.dataset.scheduleId
  if (this.data.runtime.isStaff && id) navigateTo({ url: '/pages/workspace/adjust/index?classId=' + encodeURIComponent(id) })
},
onOpenRoster(event) {
  const id = event.currentTarget.dataset.scheduleId
  if (this.data.runtime.isStaff) openClassRoster(id)
},
onTypeChange(event) {
const type = event.currentTarget.dataset.type
if (type === 'all' && !this.data.runtime.isStaff) return
const filters = this.data.filters
if (type === filters.type || this.data.privateSubmitting) return
if (filters.type === 'private') this._privateCoachId = filters.coachId
const coachId = type === 'private' ? this._privateCoachId || 'all' : 'all'
this.setData({ filters: { ...filters, type, coachId }, coachPickerVisible: false }, () => this.syncPageData())
},
onStoreChange(event) {
const stores = this.data.runtime.stores || []
const store = stores[Number(event.detail.value)]
if (!store) return
const app = getApp()
app.globalData.stores = stores
app.switchStore(store.id)
this._sharedStoreId = store.id
return this.syncPageData()
},
updateCoachOptions(keyword, limit) {
const options = coachOptions(this.data.pageData.coaches || [], keyword, limit)
this.setData({
coachPickerVisible: true, coachKeyword: keyword, coachOptionsLimit: limit,
'pageData.visibleCoachOptions': options.visibleCoachOptions,
'pageData.hasMoreCoachOptions': options.hasMoreCoachOptions,
})
},
onOpenCoachPicker() {
if (this.data.filters.type !== 'private' || this.data.privatePending || this.data.privateSubmitting) return
this.updateCoachOptions('', 20)
},
onCloseCoachPicker() {
this.setData({ coachPickerVisible: false, coachKeyword: '', coachOptionsLimit: 20 })
},
onCoachKeywordInput(event) {
if (this.data.coachPickerVisible) this.updateCoachOptions(event.detail.value, 20)
},
onCoachListLower() {
if (!this.data.coachPickerVisible || !this.data.pageData.hasMoreCoachOptions) return
this.updateCoachOptions(this.data.coachKeyword, this.data.coachOptionsLimit + 20)
},
onOpenCoachProfile(event) {
if (this.data.privateSubmitting) return
const coachId = event.currentTarget.dataset.coachId
if (coachId) {
this.onCloseCoachPicker()
navigateTo({ url: '/pages/coach/index?coachId=' + encodeURIComponent(coachId) })
}
},
onChangeCoach() {
if (this.data.filters.type !== 'private' || this.data.privatePending || this.data.privateSubmitting) return
const filters = { ...this.data.filters, coachId: 'all' }
const pageData = { ...this.data.pageData, privateBusyTimes: [] }
this._syncRequestId = (this._syncRequestId || 0) + 1
this.setData({
filters,
coachPickerVisible: false,
coachKeyword: '',
coachOptionsLimit: 20,
pageBusy: false,
pageError: '',
pageData: decorateBookingPageData(pageData, filters, ''),
})
},
onCoachChange(event) {
if (this.data.filters.type !== 'private' || this.data.privatePending || this.data.privateSubmitting) return
this.setData({
filters: Object.assign({}, this.data.filters, {
coachId: event.currentTarget.dataset.coachId,
}),
coachPickerVisible: false,
coachKeyword: '',
}, () => {
this.syncPageData()
})
},
onDateChange(event) {
if (this.data.filters.type === 'private' && this.data.privateSubmitting) return
if (event.currentTarget.dataset.dateKey === this.data.filters.dateKey && !this.data.pageError) return
this.setData({
filters: Object.assign({}, this.data.filters, {
dateKey: event.currentTarget.dataset.dateKey,
}),
}, () => {
this.syncPageData({ reuse: true })
})
},
onPrivateTime(event) {
if (this.data.privatePending || this.data.privateSubmitting) return
const field = event.currentTarget.dataset.field
if (['privateStart', 'privateEnd'].includes(field)) this.setData({ [field]: event.detail.value })
},
restorePrivatePending(runtime) {
if (!runtime.isAuthenticated || !runtime.userProfile.id) { this.setData({ privatePending: null }); return }
let pending
try { pending = wx.getStorageSync('private-pending:' + runtime.userProfile.id) } catch (_) {}
this.setData({ privatePending: pending && pending.requestId ? pending : null })
},
async applyReservation(result, context, direct) {
const app = getApp()
for (const prefix of ['booking:', 'profile:', 'workspace:']) app.removeViewCacheByPrefix(prefix)
showFeedback({ title: result.message || '预约成功', icon: 'success' })
const { runtime, filters, pageData } = this.data
if (context.request !== this._syncRequestId || context.key !== buildBookingCacheKey(runtime, filters)) return
if (runtime.userProfile?.id && runtime.userProfile.id !== app.globalData.userProfile.id) return
const update = result.assetUpdate
const schedules = pageData.schedules || []
const index = schedules.findIndex(item => item.id === result.scheduleId)
const validSlot = direct ? direct.date === filters.dateKey && direct.storeId === runtime.currentStore.id && direct.coachId === filters.coachId
: index >= 0 && result.scheduleId === context.id && Number.isInteger(result.nextBookedCount) && result.capacity > 0
// 旧云函数或幂等重放没有完整的事务结果，重新核对余额和占用时段。
if (!validSlot || result.repeated || !result.scheduleId || !update || update.prefix !== filters.type || !Number.isSafeInteger(update.count) || typeof update.unlimited !== 'boolean' || typeof update.expiry !== 'string' || typeof update.unlimitedExpiry !== 'string') {
return this.syncPageData()
}
const asset = 'pageData.assets.' + update.prefix
const patch = {
[asset + 'Count']: update.count, [asset + 'Expiry']: update.expiry,
[asset + 'Unlimited']: update.unlimited, [asset + 'UnlimitedExpiry']: update.unlimitedExpiry,
}
if (!direct) {
const bookedCount = result.nextBookedCount, capacity = result.capacity
patch['pageData.schedules[' + index + ']'] = decorateSchedule({
...schedules[index], bookedCount, capacity, isBooked: true, isFull: bookedCount >= capacity,
progressText: bookedCount + '/' + capacity + ' 人',
})
}
if (filters.type === 'private') {
const timeRange = direct ? direct.start + ' - ' + direct.end : schedules[index].timeRange
const busy = (pageData.privateBusyTimes || []).filter(item => item.id !== result.scheduleId)
patch['pageData.privateBusyTimes'] = busy.concat({ id: result.scheduleId, timeRange }).sort((a, b) => a.timeRange.localeCompare(b.timeRange))
}
this.setData(patch)
},
async onBookPrivate() {
if (this._isBooking || this.data.privateSubmitting || this.data.pageBusy || this.data.pageError) return
const app = getApp(), runtime = this.data.runtime
if (!runtime.isAuthenticated) { navigateTo({ url: '/pages/login/index?returnTo=booking&type=private' }); return }
const pending = this.data.privatePending
if (runtime.isStaff && !pending) return
const coach = (this.data.pageData.coaches || []).find(c => c.id === this.data.filters.coachId)
if (!pending && !coach) { showFeedback({ title: '请先选择预约教练', icon: 'none' }); return }
if (!pending && this.data.privateEnd <= this.data.privateStart) { showFeedback({ title: '结束时间须晚于开始时间', icon: 'none' }); return }
const slot = !pending && (this.data.pageData.schedules || []).find(s =>
  s.coachId === coach.id && s.dateKey === this.data.filters.dateKey.slice(5) &&
  s.timeStart === this.data.privateStart && s.timeEnd === this.data.privateEnd && !s.isBooked && !s.isFull)
if (slot) return this.bookSchedule(slot.id)
const context = { key: buildBookingCacheKey(runtime, this.data.filters), request: this._syncRequestId }
this.setData({ privateSubmitting: true })
try {
const current = await app.getRuntimeSnapshotAsync({ force: true })
if (!current.isAuthenticated || current.userProfile.id !== runtime.userProfile.id) { navigateTo({ url: '/pages/login/index?returnTo=booking&type=private' }); return }
let payload = pending
if (!payload) {
const unlimited = this.data.pageData.assets.privateUnlimitedExpiry >= this.data.filters.dateKey
if (!await confirmAction({ title: '确认私教训练预约', contentParts: [coach.name + '\n' + this.data.filters.dateKey + ' ' + this.data.privateStart + ' - ' + this.data.privateEnd + '\n' + runtime.currentStore.name + '\n', { text: unlimited ? '使用期限内无限次权益，不扣减次数余额。' : '本次预约使用 1 次私教训练权益。' }, '\n', { text: '请私下与教练确认训练安排。开课前 2 小时可取消。' }] })) return
payload = { storeId: runtime.currentStore.id, storeName: runtime.currentStore.name, coachId: coach.id, coachName: coach.name, date: this.data.filters.dateKey, start: this.data.privateStart, end: this.data.privateEnd, requestId: 'private_' + Date.now() + '_' + Math.random().toString(36).slice(2) }
// 写入前先保存请求；网络结果不明时重进页面继续核对原预约，避免重复扣课。
wx.setStorageSync('private-pending:' + runtime.userProfile.id, payload)
this.setData({ privatePending: payload })
}
const result = await businessApi.createPrivateBooking(payload)
wx.removeStorageSync('private-pending:' + runtime.userProfile.id)
this.setData({ privatePending: null })
await this.applyReservation(result, context, payload)
} catch (error) {
if (error.code === 'CREATE_PRIVATE_BOOKING_ERROR') {
wx.removeStorageSync('private-pending:' + runtime.userProfile.id); this.setData({ privatePending: null })
}
showModal({ title: '预约未完成', content: getUserMessage(error), showCancel: false, confirmText: '知道了' })
} finally { this.setData({ privateSubmitting: false }) }
},
onBook(event) {
return this.bookSchedule(event.currentTarget.dataset.scheduleId)
},
async bookSchedule(scheduleId) {
if (this.data.privatePending || this.data.privateSubmitting || this.data.runtime.isStaff || this._isBooking || this.data.pageBusy || this.data.pageError) return
const app = getApp()
if (!this.data.runtime.isAuthenticated) {
navigateTo({ url: '/pages/login/index?returnTo=booking&type=' + this.data.filters.type })
return
}
const schedule = (this.data.pageData.schedules || []).find((item) => item.id === scheduleId)
if (!schedule || schedule.isBooked || schedule.isFull) return
const balance = schedule.type === 'group' ? this.data.pageData.assets.groupCount : this.data.pageData.assets.privateCount
const prefix = schedule.type === 'group' ? 'group' : 'private'
const unlimited = this.data.pageData.assets[prefix + 'UnlimitedExpiry'] >= this.data.filters.dateKey
if (!unlimited && Number(balance) < 1) {
showModal({ title: '训练权益不足', content: '此场次需要 1 次' + schedule.typeLabel + '权益。请到馆购买或联系场馆人员补充权益。', showCancel: false, confirmText: '知道了' })
return
}
const context = { id: scheduleId, key: buildBookingCacheKey(this.data.runtime, this.data.filters), request: this._syncRequestId }
this._isBooking = true
try {
const confirmed = await confirmAction({ title: '确认这次训练', confirmText: '确认预约',
contentParts: [schedule.title, '\n' + schedule.dateLabel + ' ' + schedule.timeRange + '\n' + schedule.venue + '\n', unlimited ? { text: '使用期限内无限次权益，不扣减次数余额。' } : { text: '将扣除 1 次权益，剩余 {0} 次。开课前 2 小时可取消。', values: [Number(balance) - 1] }] })
if (!confirmed || context.request !== this._syncRequestId) return
this.setData({ bookingId: scheduleId })
const result = await businessApi.createBooking({ scheduleId, remark: '小程序预约' })
await this.applyReservation(result, context)
} catch (error) {
showModal({ title: '预约未完成', content: getUserMessage(error), showCancel: false, confirmText: '知道了' })
} finally {
this._isBooking = false
this.setData({ bookingId: '' })
}
},
}, {
  path: '/pages/booking/index',
  getCard: bookingShareCard,
  getPreview(options, data) {
    const { title, imageUrl } = bookingShareCard(data)
    const storeName = typeof options.storeName === 'string' ? options.storeName.slice(0, 32) : ''
    return { title, imageUrl, description: [storeName, data.filters.dateKey].filter(Boolean).join(' · ') }
  },
})))
