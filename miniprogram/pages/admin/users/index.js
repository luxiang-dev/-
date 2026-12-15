const { getUserMessage } = require('../../../utils/user-feedback')
const withPageState = require('../../../utils/page-state')
const businessApi = require('../../../utils/business-api')
const { confirmAction, showFeedback, reLaunch, navigateTo } = require('../../../utils/interaction')
const ROLE_OPTIONS = [
{ value: 1, key: 'client', label: '客户', description: '浏览训练、预约课程、查看个人权益与记录。' },
{ value: 2, key: 'coach', label: '教练', description: '包含客户功能，可排期、核销课程及派发学员权益。' },
{ value: 3, key: 'admin', label: '管理员', description: '包含客户功能，可管理人员权限、套餐和门店，查看运营数据。' },
]
function userRoles(u) {
if (u && Array.isArray(u.roles) && u.roles.length) {
const set = new Set(['client', ...u.roles])
return ['client', 'coach', 'admin'].filter((r) => set.has(r))
}
const n = Number(u && u.role ? u.role : 1)
if (n === 2) return ['client', 'coach']
if (n === 3) return ['client', 'admin']
return ['client']
}
function rolesMeta(roles) {
const hasCoach = roles.includes('coach'), hasAdmin = roles.includes('admin')
if (hasCoach && hasAdmin) return { value: 3, key: 'admin', label: '管理员兼教练', description: '包含客户、教练与管理员全部功能。' }
if (hasAdmin) return ROLE_OPTIONS[2]
if (hasCoach) return ROLE_OPTIONS[1]
return ROLE_OPTIONS[0]
}
function sameRoleList(a, b) {
return a.length === b.length && a.every((v, i) => v === b[i])
}
function normalizePageData(pageData) {
const safeData = pageData || {}
return {
currentUserId: safeData.currentUserId || '',
roleOptions: ROLE_OPTIONS,
users: safeData.users || [],
stores: safeData.stores || [],
}
}
function buildVisibleUsers(users, keyword, roleFilter = 'all', statusFilter = 'all') {
const searchText = String(keyword || '').trim().toLowerCase()
const safeUsers = users || []
return safeUsers
.filter((item) => {
const roles = userRoles(item)
const isCoach = roles.includes('coach'), isAdmin = roles.includes('admin')
if (roleFilter === '1' && (isCoach || isAdmin)) return false
if (roleFilter === '2' && !isCoach) return false
if (roleFilter === '3' && !isAdmin) return false
if (Boolean(item.isDeleted) !== (statusFilter === 'deleted')) return false
if (statusFilter !== 'deleted' && statusFilter !== 'all' && Number(item.status) !== Number(statusFilter)) return false
if (!searchText) {
return true
}
return [
item.name,
item.phone,
item.roleLabel,
item.homeStoreName,
].some((field) => String(field || '').toLowerCase().includes(searchText))
})
.map((item) => {
const roles = userRoles(item)
const meta = rolesMeta(roles)
return Object.assign({}, item, {
roles,
isCoach: roles.includes('coach'),
isAdmin: roles.includes('admin'),
roleLabel: item.roleLabel || meta.label,
avatarText: item.name ? String(item.name).slice(0, 1) : '人',
permissionSummary: meta.description,
})
})
}
const ADMIN_USERS_CACHE_KEY = 'admin:users'
Page(withPageState({
data: {
runtime: {},
pageData: normalizePageData(),
visibleUsers: [],
keyword: '',
hasPermission: false,
loading: false,
submittingUserId: '',
roleFilter: 'all', statusFilter: 'all',
roleCounts: { all: 0, client: 0, coach: 0, admin: 0 },
totalUsers: 0, nextOffset: 0, hasMore: false, loadingMore: false, moreError: '',
roleEditorUser: null, nextRole: 0, nextRoles: ['client'], nextHasCoach: false, nextHasAdmin: false, roleChanged: false, selectedRole: null,
showCreatePopup: false, creatingUser: false, createError: '',
createForm: { name: '', phone: '', storeId: '' },
createStoreIndex: 0, createStoreName: '', createRequestId: '',
assetsUser: null, assetsDetail: null, assetsLoading: false, assetsError: '',
},
onShow() {
this.syncPageData()
},
onHide() { if (this._searchTimer) clearTimeout(this._searchTimer); this.onCloseAssets() },
onUnload() { if (this._searchTimer) clearTimeout(this._searchTimer); this.onCloseAssets() },
async syncPageData() {
if (this._searchTimer) { clearTimeout(this._searchTimer); this._searchTimer = null }
const app = getApp()
const initialRuntime = app.getRuntimeSnapshot()
if (!initialRuntime.isAuthenticated || initialRuntime.role !== 'admin') {
this.onCloseAssets()
this.setData({ hasPermission: false, pageData: normalizePageData(), visibleUsers: [], roleEditorUser: null, showCreatePopup: false })
}
const hadCachedData = this.hydratePageData(initialRuntime)
const requestId = (this._syncRequestId || 0) + 1
this._syncRequestId = requestId
const runtime = await app.getRuntimeSnapshotAsync()
if (this._syncRequestId !== requestId) {
return
}
if (!runtime.isAuthenticated) {
reLaunch({ url: '/pages/login/index' })
return
}
const hasPermission = runtime.role === 'admin'
if (!hasPermission) {
this.onCloseAssets()
this.setData({
runtime,
hasPermission: false,
showCreatePopup: false,
loading: false,
pageData: normalizePageData({
currentUserId: runtime.userProfile ? runtime.userProfile.id : '',
}),
visibleUsers: [],
})
return
}
this.setData({
runtime,
hasPermission: true,
loading: !hadCachedData && !(this.data.pageData.users || []).length,
})
try {
const raw = await businessApi.getAdminUserManageData({
offset: 0,
limit: 20,
keyword: this.data.keyword,
roleFilter: this.data.roleFilter,
statusFilter: this.data.statusFilter,
})
const pageData = normalizePageData(raw)
if (this._syncRequestId !== requestId) {
return
}
if (!this.data.keyword && this.data.roleFilter === 'all' && this.data.statusFilter === 'all') {
app.setViewCache(ADMIN_USERS_CACHE_KEY + ':' + runtime.userProfile.id, pageData)
}
const computedCounts = {
all: pageData.users.length,
client: pageData.users.filter((u) => { const r = userRoles(u); return !r.includes('coach') && !r.includes('admin') }).length,
coach: pageData.users.filter((u) => userRoles(u).includes('coach')).length,
admin: pageData.users.filter((u) => userRoles(u).includes('admin')).length,
}
this.setData({
runtime,
hasPermission: true,
pageData,
visibleUsers: buildVisibleUsers(pageData.users, this.data.keyword, this.data.roleFilter, this.data.statusFilter),
roleCounts: raw && raw.roleCounts ? raw.roleCounts : computedCounts,
totalUsers: raw && typeof raw.total === 'number' ? raw.total : pageData.users.length,
nextOffset: raw && typeof raw.nextOffset === 'number' ? raw.nextOffset : pageData.users.length,
hasMore: Boolean(raw && raw.hasMore),
loadingMore: false,
moreError: '',
loading: false,
})
} catch (error) {
if (this._syncRequestId !== requestId) {
return
}
this.setData({ pageError: getUserMessage(error, "加载失败，请重试") })
this.setData({
runtime,
hasPermission: true,
loading: false,
})
if (!(this.data.pageData.users || []).length) {
showFeedback({
title: getUserMessage(error, '读取人员列表失败'),
icon: 'none',
})
}
}
},
hydratePageData(runtime) {
const app = getApp()
if (!runtime || !runtime.isAuthenticated || runtime.role !== 'admin' || this.data.keyword || this.data.roleFilter !== 'all' || this.data.statusFilter !== 'all') {
return false
}
const cachedPageData = app.getViewCache(ADMIN_USERS_CACHE_KEY + ':' + runtime.userProfile.id)
if (!cachedPageData) {
return false
}
const pageData = normalizePageData(cachedPageData)
this.setData({
runtime,
hasPermission: true,
pageData,
visibleUsers: buildVisibleUsers(pageData.users, this.data.keyword, this.data.roleFilter, this.data.statusFilter),
loading: false,
})
this.refreshVisibleUsers()
return true
},
refreshVisibleUsers(patch = {}) {
const state = Object.assign({}, this.data, patch)
const users = state.pageData.users || []
const visible = buildVisibleUsers(users, state.keyword, state.roleFilter, state.statusFilter)
const next = Object.assign({}, patch, { visibleUsers: visible })
if (!state.hasMore) {
next.roleCounts = {
all: users.length,
client: users.filter((u) => { const r = userRoles(u); return !r.includes('coach') && !r.includes('admin') }).length,
coach: users.filter((u) => userRoles(u).includes('coach')).length,
admin: users.filter((u) => userRoles(u).includes('admin')).length,
}
next.totalUsers = visible.length
}
this.setData(next)
},
onReachBottom() { this.onLoadMoreUsers() },
async onLoadMoreUsers() {
if (this._searchTimer || !this.data.hasPermission || !this.data.hasMore || this.data.loading || this.data.loadingMore || this.data.pageBusy || this.data.pageError) return
const requestId = this._syncRequestId
this.setData({ loadingMore: true, moreError: '' })
try {
const raw = await businessApi.getAdminUserManageData({
offset: this.data.nextOffset,
limit: 20,
keyword: this.data.keyword,
roleFilter: this.data.roleFilter,
statusFilter: this.data.statusFilter,
})
if (this._syncRequestId !== requestId) return
const seen = new Set((this.data.pageData.users || []).map((u) => u.id))
const appended = ((raw && raw.users) || []).filter((u) => !seen.has(u.id))
const mergedUsers = (this.data.pageData.users || []).concat(appended)
const nextPageData = Object.assign({}, this.data.pageData, { users: mergedUsers })
this.setData({
pageData: nextPageData,
visibleUsers: buildVisibleUsers(mergedUsers, this.data.keyword, this.data.roleFilter, this.data.statusFilter),
totalUsers: raw && typeof raw.total === 'number' ? raw.total : mergedUsers.length,
nextOffset: raw && typeof raw.nextOffset === 'number' ? raw.nextOffset : mergedUsers.length,
hasMore: Boolean(raw && raw.hasMore),
})
} catch (error) {
if (this._syncRequestId === requestId) this.setData({ moreError: getUserMessage(error, '加载更多失败，请重试') })
} finally {
if (this._syncRequestId === requestId) this.setData({ loadingMore: false })
}
},
onRoleFilter(event) {
const value = event.currentTarget.dataset.value
this.refreshVisibleUsers({ roleFilter: value })
return this.syncPageData()
},
onStatusFilter(event) {
const value = event.currentTarget.dataset.value
this.refreshVisibleUsers({ statusFilter: value })
return this.syncPageData()
},
onResetFilters() {
if (this._searchTimer) clearTimeout(this._searchTimer)
this.refreshVisibleUsers({ keyword: '', roleFilter: 'all', statusFilter: 'all' })
return this.syncPageData()
},
onKeywordInput(event) {
const keyword = event.detail.value || ''
if (keyword === this.data.keyword) return
this._syncRequestId = (this._syncRequestId || 0) + 1
this.refreshVisibleUsers({ keyword, loadingMore: false })
if (this._searchTimer) clearTimeout(this._searchTimer)
this._searchTimer = setTimeout(() => { this._searchTimer = null; this.syncPageData() }, 250)
},
onClearKeyword() {
if (this._searchTimer) clearTimeout(this._searchTimer)
this.refreshVisibleUsers({ keyword: '' })
return this.syncPageData()
},
onViewCourseRecords(event) {
if (!this.data.hasPermission || this.data.creatingUser || this.data.submittingUserId) return
const userId = event.currentTarget.dataset.userId
const userName = event.currentTarget.dataset.userName || ''
if (!userId) return
navigateTo({ url: '/pages/records/index?userId=' + encodeURIComponent(userId) + '&userName=' + encodeURIComponent(userName) })
},
onViewAssets(event) {
if (!this.data.hasPermission || this.data.creatingUser || this.data.submittingUserId || this.data.showCreatePopup) return
const user = this.data.pageData.users.find((item) => item.id === event.currentTarget.dataset.userId)
if (!user || Number(user.role) !== 1) return
this.setData({ assetsUser: user, assetsDetail: null, assetsError: '', roleEditorUser: null })
return this.loadCustomerAssets()
},
async loadCustomerAssets() {
if (!this.data.assetsUser || !this.data.hasPermission) return
const userId = this.data.assetsUser.id
const requestId = (this._assetsRequestId || 0) + 1
this._assetsRequestId = requestId
this.setData({ assetsLoading: true, assetsError: '', assetsDetail: null })
try {
const detail = await businessApi.getAdminUserAssets({ targetUserId: userId })
if (this._assetsRequestId !== requestId || !this.data.hasPermission || !this.data.assetsUser || this.data.assetsUser.id !== userId) return
if (!detail || !detail.user || detail.user.id !== userId || !Array.isArray(detail.balances) || !Array.isArray(detail.records)) throw new Error('未获取到完整的客户套餐信息，请重试')
this.setData({ assetsDetail: detail, assetsUser: detail.user })
const summary = {}
detail.balances.forEach((balance) => { summary[balance.type + 'Count'] = balance.available; summary[balance.type + 'Expiry'] = balance.expiry })
this.setData({ pageData: Object.assign({}, this.data.pageData, { users: this.data.pageData.users.map((user) => user.id === userId ? Object.assign({}, user, { assets: summary }) : user) }) })
this.refreshVisibleUsers()
getApp().removeViewCacheByPrefix('admin:users')
} catch (error) {
if (this._assetsRequestId === requestId) this.setData({ assetsError: getUserMessage(error, '客户套餐余额暂时无法读取，请重试') })
} finally {
if (this._assetsRequestId === requestId) this.setData({ assetsLoading: false })
}
},
onRefreshAssets() { if (!this.data.assetsLoading) return this.loadCustomerAssets() },
onCloseAssets() {
this._assetsRequestId = (this._assetsRequestId || 0) + 1
this.setData({ assetsUser: null, assetsDetail: null, assetsLoading: false, assetsError: '' })
},
onOpenCreate() {
if (!this.data.hasPermission || this.data.pageBusy || this.data.pageError || this.data.creatingUser || this.data.submittingUserId) return
const stores = this.data.pageData.stores
if (!stores.length) {
showFeedback({ title: '请先在门店管理中启用门店', icon: 'none' })
return
}
const currentStoreId = (this.data.runtime.currentStore || {}).id
const index = Math.max(0, stores.findIndex((store) => store.id === currentStoreId))
this.onCloseAssets()
this.setData({
showCreatePopup: true, roleEditorUser: null, createError: '',
createForm: { name: '', phone: '', storeId: stores[index].id },
createStoreIndex: index, createStoreName: stores[index].name,
createRequestId: this.newCreateRequestId(),
})
},
newCreateRequestId() { return 'create_user_' + Date.now() + '_' + Math.random().toString(36).slice(2, 10) },
onCloseCreatePopup() { if (!this.data.creatingUser) this.setData({ showCreatePopup: false, createError: '' }) },
onCreateInput(event) {
if (this.data.creatingUser) return
const field = event.currentTarget.dataset.field
if (!['name', 'phone'].includes(field)) return
this.setData({ createForm: Object.assign({}, this.data.createForm, { [field]: event.detail.value || '' }), createError: '', createRequestId: this.newCreateRequestId() })
},
onCreateStoreChange(event) {
if (this.data.creatingUser) return
const index = Number(event.detail.value)
const store = this.data.pageData.stores[index]
if (store) this.setData({ createForm: Object.assign({}, this.data.createForm, { storeId: store.id }), createStoreIndex: index, createStoreName: store.name, createError: '', createRequestId: this.newCreateRequestId() })
},
async onCreateUser() {
if (!this.data.hasPermission || !this.data.showCreatePopup || this.data.creatingUser || this.data.submittingUserId || this.data.pageBusy || this.data.pageError) return
const form = this.data.createForm
const name = String(form.name || '').replace(/\s+/g, ' ').trim()
const phone = String(form.phone || '').trim()
let error = ''
if (!name || name.length > 20) error = '请填写20字以内的姓名'
else if (!/^1[3-9]\d{9}$/.test(phone)) error = '请填写有效的11位手机号'
else if (!this.data.pageData.stores.some((store) => store.id === form.storeId)) error = '请选择可用门店'
if (error) { this.setData({ createError: error }); return }
this.setData({ creatingUser: true, createError: '' })
try {
const result = await businessApi.createUser({ name, phone, storeId: form.storeId, requestId: this.data.createRequestId })
if (!result || !result.user || !result.user.id) throw new Error('未获取到用户档案，请重试')
const user = result.user
this.setData({
pageData: Object.assign({}, this.data.pageData, { users: [user, ...this.data.pageData.users.filter((item) => item.id !== user.id)] }),
showCreatePopup: false, createForm: { name: '', phone: '', storeId: '' }, createRequestId: '',
})
this.refreshVisibleUsers({ keyword: user.phone, roleFilter: 'all', statusFilter: 'all' })
const app = getApp()
app.removeViewCacheByPrefix('admin:')
app.removeViewCacheByPrefix('workspace:')
showFeedback({ title: '用户已录入', icon: 'success' })
// 写入已经完成，列表刷新失败时由页面反馈处理，不将建档显示为失败。
await this.syncPageData()
} catch (error) {
this.setData({ createError: getUserMessage(error, '录入失败，请重试') })
} finally {
this.setData({ creatingUser: false })
}
},
onChangeRole(event) {
if (this.data.assetsUser || this.data.creatingUser || this.data.showCreatePopup || this.data.submittingUserId || this.data.pageBusy || this.data.pageError || !this.data.hasPermission) {
return
}
const userId = event.currentTarget.dataset.userId
const targetUser = (this.data.pageData.users || []).find((item) => item.id === userId)
if (!targetUser || targetUser.isDeleted) return
const roles = userRoles(targetUser)
const selectedRole = rolesMeta(roles)
this.setData({
roleEditorUser: Object.assign({}, targetUser, { roles }),
nextRole: selectedRole.value,
nextRoles: roles,
nextHasCoach: roles.includes('coach'),
nextHasAdmin: roles.includes('admin'),
roleChanged: false,
selectedRole,
})
},
onChooseRole(event) {
if (this.data.submittingUserId || !this.data.roleEditorUser) return
const ds = event.currentTarget.dataset || {}
const current = this.data.nextRoles || ['client']
let nextRoles
if (ds.role === 'coach' || ds.role === 'admin') {
if (ds.role === 'admin' && this.data.roleEditorUser.id === this.data.pageData.currentUserId) {
showFeedback({ title: '当前登录管理员不可在此页改权', icon: 'none' })
return
}
const set = new Set(current)
if (set.has(ds.role)) set.delete(ds.role)
else set.add(ds.role)
set.add('client')
nextRoles = ['client', 'coach', 'admin'].filter((r) => set.has(r))
} else {
const val = Number(ds.value)
nextRoles = val === 3 ? ['client', 'admin'] : val === 2 ? ['client', 'coach'] : ['client']
}
const selectedRole = rolesMeta(nextRoles)
const orig = userRoles(this.data.roleEditorUser)
this.setData({
nextRole: selectedRole.value,
nextRoles,
nextHasCoach: nextRoles.includes('coach'),
nextHasAdmin: nextRoles.includes('admin'),
roleChanged: !sameRoleList(orig, nextRoles),
selectedRole,
})
},
onCloseRoleEditor() { if (!this.data.submittingUserId) this.setData({ roleEditorUser: null }) },
async onRestoreUser(event) {
if (this.data.assetsUser || this.data.creatingUser || this.data.showCreatePopup || this.data.submittingUserId || this.data.pageBusy || this.data.pageError || !this.data.hasPermission) return
const userId = event.currentTarget.dataset.userId
const targetUser = (this.data.pageData.users || []).find((item) => item.id === userId)
if (!targetUser || !targetUser.isDeleted) return
this.setData({ submittingUserId: targetUser.id })
try {
const confirmed = await confirmAction({
title: '恢复正常',
contentParts: [targetUser.name + ' · ' + (targetUser.phone || '') + '\n', { text: '账号将恢复为正常状态并可重新登录使用。' }],
})
if (!confirmed) return
await businessApi.restoreUser({ targetUserId: targetUser.id })
this.setData({ pageData: Object.assign({}, this.data.pageData, { users: this.data.pageData.users.filter((u) => u.id !== targetUser.id) }) })
this.refreshVisibleUsers()
showFeedback({ title: '账号已恢复正常', icon: 'success' })
const app = getApp()
app.removeViewCacheByPrefix('admin:')
app.removeViewCacheByPrefix('booking:')
app.removeViewCacheByPrefix('workspace:')
app.removeViewCacheByPrefix('profile:')
await this.syncPageData()
} catch (error) {
showFeedback({ title: getUserMessage(error, '恢复账号失败'), icon: 'none' })
} finally {
this.setData({ submittingUserId: '' })
}
},
async onToggleUserStatus(event) {
if (this.data.assetsUser || this.data.creatingUser || this.data.showCreatePopup || this.data.submittingUserId || this.data.pageBusy || this.data.pageError || !this.data.hasPermission) return
const userId = event.currentTarget.dataset.userId
const targetUser = (this.data.pageData.users || []).find((item) => item.id === userId)
if (!targetUser || targetUser.isDeleted || targetUser.id === this.data.pageData.currentUserId) return
const nextStatus = Number(targetUser.status) === 1 ? 0 : 1
this.setData({ submittingUserId: targetUser.id })
try {
const confirmed = await confirmAction({
title: nextStatus === 0 ? '停用账号' : '启用账号',
contentParts: [
targetUser.name + ' · ' + (targetUser.phone || '') + '\n',
{ text: nextStatus === 0 ? '停用后账号无法登录、预约或确认到场，已有权益和记录会保留。' : '账号将恢复正常使用。' },
],
})
if (!confirmed) return
const result = await businessApi.updateUserStatus({ targetUserId: targetUser.id, nextStatus })
const updatedUser = (result && result.user) || { status: nextStatus, statusLabel: nextStatus === 1 ? '正常' : '停用' }
this.setData({ pageData: Object.assign({}, this.data.pageData, { users: this.data.pageData.users.map((u) => u.id === targetUser.id ? Object.assign({}, u, updatedUser) : u) }) })
this.refreshVisibleUsers()
showFeedback({ title: nextStatus === 0 ? '账号已停用' : '账号已启用', icon: 'success' })
const app = getApp()
app.removeViewCacheByPrefix('admin:')
app.removeViewCacheByPrefix('workspace:')
app.removeViewCacheByPrefix('booking:')
app.removeViewCacheByPrefix('profile:')
await this.syncPageData()
} catch (error) {
showFeedback({ title: getUserMessage(error, '更新账号状态失败'), icon: 'none' })
} finally {
this.setData({ submittingUserId: '' })
}
},
async onDeleteUser(event) {
if (this.data.assetsUser || this.data.creatingUser || this.data.showCreatePopup || this.data.submittingUserId || this.data.pageBusy || this.data.pageError || !this.data.hasPermission) return
const userId = event.currentTarget.dataset.userId
const targetUser = (this.data.pageData.users || []).find((item) => item.id === userId)
if (!targetUser || targetUser.isDeleted || targetUser.id === this.data.pageData.currentUserId) return
this.setData({ submittingUserId: targetUser.id })
try {
const confirmed = await confirmAction({
title: '删除',
contentParts: [targetUser.name + ' · ' + (targetUser.phone || '') + '\n删除后该账号将从人员列表移除且无法登录，历史收款与核销记录仍会保留。'],
})
if (!confirmed) return
await businessApi.deleteUser({ targetUserId: targetUser.id })
this.setData({ pageData: Object.assign({}, this.data.pageData, { users: this.data.pageData.users.filter((u) => u.id !== targetUser.id) }) })
this.refreshVisibleUsers()
showFeedback({ title: '账号已删除', icon: 'success' })
const app = getApp()
app.removeViewCacheByPrefix('admin:')
app.removeViewCacheByPrefix('workspace:')
app.removeViewCacheByPrefix('booking:')
app.removeViewCacheByPrefix('profile:')
await this.syncPageData()
} catch (error) {
showFeedback({ title: getUserMessage(error, '删除账号失败'), icon: 'none' })
} finally {
this.setData({ submittingUserId: '' })
}
},
onConfirmRole() {
if (this.data.roleEditorUser && this.data.selectedRole) return this.submitRoleChange(this.data.roleEditorUser, this.data.selectedRole, this.data.nextRoles)
},
async submitRoleChange(targetUser, selectedRole, nextRoles) {
const targetRoles = userRoles(targetUser)
const finalRoles = Array.isArray(nextRoles) && nextRoles.length ? nextRoles : userRoles({ role: selectedRole.value })
if (this.data.submittingUserId || !this.data.hasPermission || this.data.pageError || this.data.pageBusy || sameRoleList(targetRoles, finalRoles)) return
if (targetUser.id === this.data.pageData.currentUserId && !finalRoles.includes('admin')) return
this.setData({ submittingUserId: targetUser.id })
try {
if (!await confirmAction({ title: '确认变更权限', contentParts: [targetUser.name + ' · ' + (targetUser.phone || '') + '\n', { text: targetUser.roleLabel }, ' → ', { text: selectedRole.label }, '\n', { text: selectedRole.description }, Number(targetUser.status) === 0 ? '\n' : '', Number(targetUser.status) === 0 ? { text: '账号仍为停用状态，本次仅变更身份。' } : ''] })) return
const result = await businessApi.updateUserRole({
targetUserId: targetUser.id,
nextRole: selectedRole.value,
roles: finalRoles,
})
const updatedUser = result && result.user || Object.assign({}, targetUser, { role: selectedRole.value, roles: finalRoles, isCoach: finalRoles.includes('coach'), isAdmin: finalRoles.includes('admin'), roleLabel: selectedRole.label, roleKey: selectedRole.key })
this.setData({ pageData: Object.assign({}, this.data.pageData, { users: this.data.pageData.users.map((user) => user.id === targetUser.id ? updatedUser : user) }), roleEditorUser: null })
this.refreshVisibleUsers()
showFeedback({
title: '身份权限已更新',
icon: 'success',
})
const app = getApp()
app.removeViewCacheByPrefix('admin:')
app.removeViewCacheByPrefix('workspace:')
app.removeViewCacheByPrefix('profile:')
app.removeViewCacheByPrefix('booking:')
await this.syncPageData()
} catch (error) {
showFeedback({
title: getUserMessage(error, '更新权限失败'),
icon: 'none',
})
} finally {
this.setData({ submittingUserId: '' })
}
},
}))
