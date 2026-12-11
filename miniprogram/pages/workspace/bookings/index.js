const { navigateTo, reLaunch } = require('../../../utils/interaction')
const { getUserMessage } = require('../../../utils/user-feedback')
const withPageState = require('../../../utils/page-state')
const businessApi = require('../../../utils/business-api')
const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']
function buildDateStrip(todayStr, classes) {
const counts = new Map()
for (const c of classes || []) counts.set(c.fullDate, (counts.get(c.fullDate) || 0) + 1)
const base = todayStr ? new Date(todayStr + 'T00:00:00+08:00') : new Date()
const days = []
for (let i = 0; i < 14; i++) {
const d = new Date(base.getTime() + i * 86400000)
const y = d.getFullYear(), m = String(d.getMonth() + 1).padStart(2, '0'), day = String(d.getDate()).padStart(2, '0')
const key = y + '-' + m + '-' + day
days.push({
key,
weekday: i === 0 ? '今日' : WEEKDAYS[d.getDay()],
label: m + '/' + day,
count: counts.get(key) || 0,
})
}
return days
}
function filterClasses(classes, selectedDate, filterType) {
return (classes || []).filter((item) => {
if (selectedDate !== 'all' && item.fullDate !== selectedDate) return false
if (selectedDate === 'all' && !item.isUpcoming) return false
if (filterType !== 'all' && item.type !== filterType) return false
return true
})
}
Page(withPageState({
data: {
runtime: {},
hasPermission: false,
todayDate: '',
classes: [],
visibleClasses: [],
dateStrip: [],
selectedDate: 'all',
filterType: 'all',
summary: { upcomingCount: 0, privateCount: 0, groupCount: 0 },
},
onShow() {
this.syncPageData()
},
async syncPageData() {
const app = getApp()
const runtime = await app.getRuntimeSnapshotAsync()
if (!runtime.isAuthenticated) { reLaunch({ url: '/pages/login/index' }); return }
const hasPermission = Boolean(runtime.isStaff || ['coach', 'admin'].includes(runtime.role))
if (!hasPermission) { this.setData({ runtime, hasPermission: false }); return }
try {
const res = await businessApi.getCoachBookingsViewData({ coachId: runtime.userProfile.id })
const classes = res.classes || []
const dateStrip = buildDateStrip(res.todayDate, classes)
this.setData({
runtime,
hasPermission: true,
todayDate: res.todayDate || '',
classes,
dateStrip,
summary: res.summary || { upcomingCount: 0, privateCount: 0, groupCount: 0 },
visibleClasses: filterClasses(classes, this.data.selectedDate, this.data.filterType),
pageError: '',
})
} catch (error) {
this.setData({ runtime, hasPermission: true, pageError: getUserMessage(error, '加载失败，请重试') })
}
},
onSelectDate(event) {
const selectedDate = event.currentTarget.dataset.date || 'all'
this.setData({ selectedDate, visibleClasses: filterClasses(this.data.classes, selectedDate, this.data.filterType) })
},
onSelectType(event) {
const filterType = event.currentTarget.dataset.type || 'all'
this.setData({ filterType, visibleClasses: filterClasses(this.data.classes, this.data.selectedDate, filterType) })
},
onOpenClass(event) {
const id = event.currentTarget.dataset.id
if (id) navigateTo({ url: '/pages/workspace/class/index?classId=' + encodeURIComponent(id) })
},
onCallMember(event) {
const phone = event.currentTarget.dataset.phone
if (phone && wx.makePhoneCall) wx.makePhoneCall({ phoneNumber: String(phone) })
},
onRetry() {
this.syncPageData()
},
}))
