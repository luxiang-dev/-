const assert = require('node:assert/strict')
const { test } = require('node:test')
const { createDatabase, loadFunction, login } = require('./helpers')
const { businessDate, parseBusinessTime, canCancel } = require('../request-policy')

test('排期管理返回完整日历日期、时段与预约人数，排除人工核销场次', async () => {
  const { state, main, id } = await fixture(3)
  const schedule = state.collections.get('biz_class_schedule').get('slot')
  state.collections.get('biz_class_schedule').set('manual', { ...schedule, _id: 'manual', manual_only: true })
  const result = await main({ action: 'getCoachScheduleViewData', payload: { storeId: 'gaoxin', coachId: id } })
  assert.equal(result.success, true)
  assert.equal(result.data.plans.length, 1)
  const plan = result.data.plans[0]
  assert.equal(plan.fullDate, schedule.start_time.slice(0, 10))
  assert.equal(plan.startTime, schedule.start_time.slice(11, 16))
  assert.equal(plan.endTime, schedule.end_time.slice(11, 16))
  assert.equal(plan.capacity, 15)
  assert.equal(plan.bookedCount, 0)
})

async function fixture(role = 1) {
  const state = createDatabase()
  const context = { OPENID: 'real-openid', ENV: 'test-env' }
  const main = loadFunction(state, {}, context)
  const session = await login(main, '13812345678')
  const id = session.data.userProfile.id
  state.collections.get('app_user').get(id).role = role
  const format = (offset) => new Date(Date.now() + offset + 8 * 3600000).toISOString().slice(0, 19).replace('T', ' ')
  if (role === 1) state.collections.get('app_user').set('teacher', { _id: 'teacher', role: 2, status: 1, is_deleted: false })
  state.collections.get('biz_class_schedule').set('slot', {
    _id: 'slot', store_id: 'gaoxin', coach_id: role === 1 ? 'teacher' : id, title: '基础训练', class_type: 1,
    start_time: format(5 * 3600000), end_time: format(6 * 3600000),
    max_capacity: 15, booked_count: 0, status: 1, is_deleted: false,
  })
  state.collections.get('user_asset').set(id + '_1', {
    _id: id + '_1', user_id: id, asset_type: 1, balance: 3, is_deleted: false,
  })
  return { state, main, id, context, format }
}

test('日期按北京时间计算，跨午夜与 2 小时取消边界一致', () => {
  assert.equal(businessDate('2026-09-29T17:00:00Z'), '2026-09-30')
  assert.equal(parseBusinessTime('2026-09-30 10:00:00'), Date.parse('2026-09-30T02:00:00Z'))
  const now = Date.parse('2026-09-30T00:00:00Z')
  assert.equal(canCancel('2026-09-30 10:00:00', now), false)
  assert.equal(canCancel('2026-09-30 10:00:01', now), true)
})

test('游客可浏览场次，伪造用户 ID 不能获取余额或预约记录', async () => {
  const { state, main, context } = await fixture()
  context.OPENID = 'guest-openid'
  const result = await main({ action: 'getBookingViewData', payload: { userId: [...state.collections.get('app_user').keys()][0], storeId: 'gaoxin', filters: { type: 'group', coachId: 'all', dateKey: businessDate(Date.now() + 5 * 3600000) } } })
  assert.equal(result.success, true)
  assert.equal(result.data.schedules.length, 1)
  assert.equal(result.data.assets.groupCount, 0)
  assert.equal((await main({ action: 'getProfileViewData', payload: { userId: 'victim' } })).code, 'LOGIN_REQUIRED')
})

test('按日预约查询保留当前场次和教练跨店占用，旧客户端仍能获取全部排课日期', async () => {
  const { main, state, id } = await fixture(2)
  const schedules = state.collections.get('biz_class_schedule')
  const slot = schedules.get('slot')
  const day = slot.start_time.slice(0, 10)
  schedules.set('other-store', { ...slot, _id: 'other-store', store_id: 'other' })
  schedules.set('later', { ...slot, _id: 'later', start_time: '2099-12-01 10:00:00', end_time: '2099-12-01 11:00:00' })
  const read = (filters, extra = {}) => main({ action: 'getBookingViewData', payload: { storeId: 'gaoxin', filters, ...extra } })
  const filters = { type: 'group', dateKey: day, coachId: id }
  const today = await read(filters, { includeScheduleDates: false })
  assert.deepEqual(Array.from(today.data.schedules, row => row.id), ['slot'])
  assert.deepEqual(Array.from(today.data.dates, row => row.key), [day])
  assert.equal((await read(filters)).data.dates.length, 2)
  const privateView = await read({ ...filters, type: 'private' }, { includeScheduleDates: false })
  assert.deepEqual(Array.from(privateView.data.privateBusyTimes, row => row.id).sort(), ['other-store', 'slot'])
})

test('客户不能通过伪造操作人进入派课、排课或核销流程', async () => {
  const { main } = await fixture()
  for (const action of ['distributeAsset', 'writeOffBooking', 'createCoachSchedule', 'getAdminDashboardData']) {
    assert.equal((await main({ action, payload: { operatorId: 'admin_001', coachId: 'admin_001' } })).code, 'FORBIDDEN')
  }
})

test('预约扣 1 次权益，重复预约不重复扣款，取消只退回一次', async () => {
  const { state, main, id } = await fixture()
  const assetId = id + '_1'
  const result = await main({ action: 'createBooking', payload: { userId: 'victim', scheduleId: 'slot', clientBookingId: 'overwrite-target' } })
  assert.equal(result.success, true)
  assert.equal(state.collections.get('user_asset').get(assetId).balance, 2)
  assert.equal(state.collections.get('biz_booking').get(result.data.bookingId).user_id, id)
  assert.notEqual(result.data.bookingId, 'overwrite-target')
  assert.equal((await main({ action: 'createBooking', payload: { scheduleId: 'slot' } })).success, false)
  assert.equal(state.collections.get('user_asset').get(assetId).balance, 2)
  assert.equal((await main({ action: 'cancelBooking', payload: { bookingId: result.data.bookingId, operatorId: 'victim' } })).success, true)
  assert.equal(state.collections.get('user_asset').get(assetId).balance, 3)
  assert.equal((await main({ action: 'cancelBooking', payload: { bookingId: result.data.bookingId } })).success, false)
  assert.equal(state.collections.get('user_asset').get(assetId).balance, 3)
})

test('兼容 SDK 包装的事务返回值，预约 ID 与退款结果仍正确', async () => {
  const { state, main, id } = await fixture()
  state.transactionEnvelope = true
  const result = await main({ action: 'createBooking', payload: { scheduleId: 'slot' } })
  assert.equal(result.success, true)
  assert.equal(typeof result.data.bookingId, 'string')
  const cancelled = await main({ action: 'cancelBooking', payload: { bookingId: result.data.bookingId } })
  assert.equal(cancelled.success, true)
  assert.equal(cancelled.data.assetDocId, id + '_1')
  assert.equal(cancelled.data.nextBookedCount, 0)
})

test('停用门店的旧场次不可继续预约，不扣除权益', async () => {
  const { state, main, id } = await fixture()
  state.collections.get('biz_store').get('gaoxin').status = 0
  const result = await main({ action: 'createBooking', payload: { scheduleId: 'slot' } })
  assert.equal(result.success, false)
  assert.match(result.message, /暂停营业/)
  assert.equal(state.collections.get('user_asset').get(id + '_1').balance, 3)
})

test('取消校验归属与临近开课时间，校验失败不改变余额', async () => {
  const { state, main, id, format } = await fixture()
  const result = await main({ action: 'createBooking', payload: { scheduleId: 'slot' } })
  const record = state.collections.get('biz_booking').get(result.data.bookingId)
  record.user_id = 'other-user'
  assert.match((await main({ action: 'cancelBooking', payload: { bookingId: record._id } })).message, /自己的预约/)
  state.collections.get('biz_booking').get(record._id).user_id = id
  state.collections.get('biz_class_schedule').get('slot').start_time = format(3600000)
  assert.match((await main({ action: 'cancelBooking', payload: { bookingId: record._id } })).message, /2 小时/)
  assert.equal(state.collections.get('user_asset').get(id + '_1').balance, 2)
})

test('过期权益、满员和已开始场次不能预约', async () => {
  for (const mode of ['expiry', 'full', 'past']) {
    const { state, main, id, format } = await fixture()
    if (mode === 'expiry') state.collections.get('user_asset').get(id + '_1').expiry_date = '2020-01-01'
    if (mode === 'full') state.collections.get('biz_class_schedule').get('slot').booked_count = 15
    if (mode === 'past') state.collections.get('biz_class_schedule').get('slot').start_time = format(-3600000)
    assert.equal((await main({ action: 'createBooking', payload: { scheduleId: 'slot' } })).success, false)
    assert.equal(state.collections.get('user_asset').get(id + '_1').balance, 3)
    assert.equal(state.collections.get('biz_booking').size, 0)
  }
})

test('核销限本场教练或管理员，重复核销不能更改结果', async () => {
  const { state, main, id } = await fixture(2)
  state.collections.get('app_user').set('student', { _id: 'student', status: 1, is_deleted: false })
  state.collections.get('biz_booking').set('booking', { _id: 'booking', schedule_id: 'slot', user_id: 'student', status: 1, is_deleted: false })
  state.collections.get('biz_class_schedule').get('slot').coach_id = 'other-coach'
  assert.equal((await main({ action: 'writeOffBooking', payload: { bookingId: 'booking', status: 2 } })).success, false)
  const slot = state.collections.get('biz_class_schedule').get('slot')
  slot.coach_id = id
  const mark = status => main({ action: 'writeOffBooking', payload: { bookingId: 'booking', status } })
  assert.equal((await mark(2)).success, false)
  assert.equal((await mark(5)).success, false)
  state.collections.get('biz_class_schedule').get('slot').start_time = new Date(Date.now() - 60000).toISOString()
  assert.equal((await mark(5)).success, false)
  assert.equal((await main({ action: 'writeOffBooking', payload: { bookingId: 'booking', status: 2 } })).success, true)
  assert.equal((await main({ action: 'writeOffBooking', payload: { bookingId: 'booking', status: 5 } })).success, false)
  assert.equal(state.collections.get('biz_booking').get('booking').status, 2)
})

test('预约大厅按日期和类型显示门店或本人场次，客户不能读取员工数据', async () => {
  const { main, state, id } = await fixture(3)
  const schedules = state.collections.get('biz_class_schedule')
  const slot = schedules.get('slot')
  const dateKey = businessDate(slot.start_time)
  schedules.set('other-coach', { ...slot, _id: 'other-coach', coach_id: 'coach-2', coach_name: '李教练' })
  schedules.set('other-store', { ...slot, _id: 'other-store', store_id: 'jingkai' })
  schedules.set('private', { ...slot, _id: 'private', class_type: 2, direct_private: true, booked_count: 1 })
  schedules.set('other-day', { ...slot, _id: 'other-day', start_time: '2099-12-01 10:00:00' })
  state.collections.get('biz_booking').set('member-booking', { _id: 'member-booking', schedule_id: 'private', user_id: 'member', status: 1, is_deleted: false })
  const load = (type) => main({ action: 'getCoachBookingsViewData', payload: { storeId: 'gaoxin', coachId: 'coach-2', dateKey, type } })
  const ids = (result) => Array.from(result.data.classes, (item) => item.id).sort()
  assert.deepEqual(ids(await load('group')), ['other-coach', 'slot'])
  assert.deepEqual(ids(await load('all')), ['other-coach', 'private', 'slot'])
  const upcoming = type => main({ action: 'getCoachBookingsViewData', payload: { type, upcoming: true, coachId: 'coach-2' } })
  schedules.set('finished', { ...slot, _id: 'finished', store_id: 'other', start_time: businessDate() + ' 00:00:00', end_time: businessDate() + ' 00:00:00' })
  const mine = await upcoming('all')
  assert.deepEqual(ids(mine), ['other-day', 'other-store', 'private', 'slot'])
  assert.equal(mine.data.classes.every(c => !c.bookedMembers), true)
  assert.deepEqual(ids(await upcoming('private')), ['private'])
  assert.equal((await load('group')).data.classes.find((item) => item.id === 'other-coach').coachName, '李教练')
  const privateClasses = await load('private')
  assert.deepEqual(ids(privateClasses), ['private'])
  assert.equal(privateClasses.data.classes[0].pendingCount, 1)
  assert.equal(privateClasses.data.classes[0].bookedMembers, undefined)
  const operator = state.collections.get('app_user').get(id)
  operator.role = 2
  assert.deepEqual(ids(await load('group')), ['slot'])
  const switched = await main({ action: 'getCoachBookingsViewData', payload: { dateKey, type: 'group', storeId: 'jingkai' } })
  assert.deepEqual(ids(switched), ['other-store'])
  assert.equal(switched.data.currentStore.id, 'jingkai')
  operator.role = 1
  assert.equal((await load('group')).code, 'FORBIDDEN')
})

test('每周重复创建 4 个真实场次，重叠排课被拒绝', async () => {
  const { state, main, id, format } = await fixture(2)
  const payload = { storeId: 'gaoxin', coachId: 'forged-coach', title: '步法训练', startTime: format(24 * 3600000), endTime: format(25 * 3600000), classType: 1, maxCapacity: 12, repeatWeekly: true }
  const result = await main({ action: 'createCoachSchedule', payload })
  assert.equal(result.success, true)
  assert.equal(result.data.scheduleIds.length, 4)
  assert.equal(state.collections.get('biz_class_schedule').get(result.data.scheduleId).coach_id, id)
  assert.equal((await main({ action: 'createCoachSchedule', payload })).code, 'SCHEDULE_CONFLICT')
  assert.equal(state.collections.get('biz_class_schedule').size, 5)
})

test('派发权益保存到期日、金额和真实操作人', async () => {
  const { state, main, id } = await fixture(2)
  state.collections.get('app_user').set('student', { _id: 'student', role: 1, status: 1, is_deleted: false })
  const result = await main({ action: 'distributeAsset', payload: { userId: 'student', operatorId: 'fake', packageId: 'pkg_private_trial', expiryDate: '2099-12-31', offlineAmount: 99, payType: '微信转账' } })
  assert.equal(result.success, true)
  assert.equal(state.collections.get('user_asset').get('student_2').expiry_date, businessDate(Date.now() + 364 * 86400000))
  assert.equal([...state.collections.get('user_asset_log').values()][0].operator_id, id)
})

test('管理员不能撤销自身权限，教练不能调整他人身份', async () => {
  const { main, id, state } = await fixture(3)
  assert.equal((await main({ action: 'updateUserRole', payload: { targetUserId: id, nextRole: 1 } })).code, 'ADMIN_SELF_ROLE_LOCKED')
  state.collections.get('app_user').get(id).role = 2
  assert.equal((await main({ action: 'updateUserRole', payload: { targetUserId: 'other', nextRole: 3 } })).code, 'FORBIDDEN')
})

test('管理员可停用与恢复其他账号，不能停用自身账号，非管理员被拒绝', async () => {
  const { main, id, state } = await fixture(3)
  state.collections.get('app_user').set('member1', { _id: 'member1', real_name: '学员甲', phone: '13900001111', role: 1, status: 1, is_deleted: false })
  assert.equal((await main({ action: 'updateUserStatus', payload: { targetUserId: id, nextStatus: 0 } })).code, 'ADMIN_SELF_STATUS_LOCKED')
  const off = await main({ action: 'updateUserStatus', payload: { targetUserId: 'member1', nextStatus: 0 } })
  assert.equal(off.success, true)
  assert.equal(off.data.user.status, 0)
  assert.equal(state.collections.get('app_user').get('member1').status, 0)
  assert.equal((await main({ action: 'restoreUser', payload: { targetUserId: 'member1' } })).code, 'USER_NOT_DELETED')
  assert.equal(state.collections.get('app_user').get('member1').status, 0)
  assert.equal((await main({ action: 'updateUserStatus', payload: { targetUserId: 'member1', nextStatus: null } })).code, 'INVALID_UPDATE_USER_STATUS_PAYLOAD')
  const on = await main({ action: 'updateUserStatus', payload: { targetUserId: 'member1', nextStatus: 1 } })
  assert.equal(on.success, true)
  assert.equal(on.data.user.status, 1)
  state.collections.get('app_user').get(id).role = 2
  assert.equal((await main({ action: 'updateUserStatus', payload: { targetUserId: 'member1', nextStatus: 0 } })).code, 'FORBIDDEN')
})

test('管理员可软删除其他客户账号并清除微信绑定，不能删除自己', async () => {
  const { main, id, state } = await fixture(3)
  state.collections.get('app_user').set('member2', { _id: 'member2', real_name: '学员乙', phone: '13900002222', openid: 'wx-member2', role: 1, status: 1, is_deleted: false })
  assert.equal((await main({ action: 'deleteUser', payload: { targetUserId: id } })).code, 'ADMIN_SELF_DELETE_LOCKED')
  const del = await main({ action: 'deleteUser', payload: { targetUserId: 'member2' } })
  assert.equal(del.success, true)
  const doc = state.collections.get('app_user').get('member2')
  assert.equal(doc.is_deleted, true)
  assert.equal(doc.status, 0)
  assert.equal(doc.openid, '')
  const list = await main({ action: 'getAdminUserManageData', payload: {} })
  assert.equal(list.data.users.some((u) => u.id === 'member2'), false)
  state.collections.get('app_user').get(id).role = 2
  assert.equal((await main({ action: 'deleteUser', payload: { targetUserId: 'member2' } })).code, 'FORBIDDEN')
})

test('修改套餐天数只影响新派发，旧日期参数无法覆盖，重试沿用原回执', async () => {
  const { state, main, id } = await fixture(3)
  const packageId = 'pkg_group_half_year'
  const change = validDays => main({ action: 'updatePackageValidity', payload: { targetPackageId: packageId, validDays } })
  const grant = { userId: id, packageId, storeId: 'gaoxin', offlineAmount: 0, payType: '赠课', requestId: 'validity_test_123', startDate: '2099-01-01', expiryDate: '2099-12-31' }
  state.collections.get('user_asset').delete(id + '_1')
  assert.equal((await change(3651)).success, false)
  assert.equal((await change(1)).success, true)
  const first = await main({ action: 'distributeAsset', payload: grant })
  assert.equal(first.data.startDate, businessDate())
  assert.equal(first.data.expiryDate, businessDate())
  assert.equal((await change(30)).success, true)
  assert.equal(state.collections.get('user_asset').get(id + '_1').expiry_date, businessDate())
  assert.equal((await main({ action: 'distributeAsset', payload: grant })).data.repeated, true)
  const next = { ...grant, requestId: 'validity_test_456', expectedValidDays: 1 }
  assert.equal((await main({ action: 'distributeAsset', payload: next })).success, false)
  next.expectedValidDays = 30
  assert.equal((await main({ action: 'distributeAsset', payload: next })).data.expiryDate, businessDate(Date.now() + 29 * 86400000))
  state.collections.get('app_user').get(id).role = 2
  assert.equal((await change(10)).code, 'FORBIDDEN')
})

test('新建套餐有效期保存并用于派发默认日期，下架不会影响已有学员余额', async () => {
  const { state, main } = await fixture(3)
  const created = await main({ action: 'createPackage', payload: { name: '90 天团课', type: 'group', lessons: 10, price: 100, status: 1, validDays: 90 } })
  assert.equal(created.success, true)
  const id = created.data.packageInfo.id
  assert.equal(created.data.packageInfo.validDays, 90)
  assert.equal(state.collections.get('biz_package').get(id).valid_days, 90)
  const distribute = await main({ action: 'getDistributeViewData', payload: { storeId: 'gaoxin' } })
  assert.equal(distribute.data.packageOptions.find((item) => item.id === id).validDays, 90)
  state.collections.get('user_asset').set('student_1', { _id: 'student_1', user_id: 'student', asset_type: 1, balance: 10, is_deleted: false })
  assert.equal((await main({ action: 'updatePackageStatus', payload: { targetPackageId: id, nextStatus: 0 } })).success, true)
  assert.equal(state.collections.get('user_asset').get('student_1').balance, 10)
  const invalid = await main({ action: 'createPackage', payload: { name: '无效期', type: 'group', lessons: 10, price: 100, status: 0, validDays: 0 } })
  assert.equal(invalid.code, 'INVALID_CREATE_PACKAGE_PAYLOAD')
})

test('权益派发搜索返回到期日，未搜索时不返回整库学员', async () => {
  const { state, main } = await fixture(2)
  state.collections.get('app_user').set('student', { _id: 'student', real_name: '测试学员', phone: '13899999999', role: 1, status: 1, is_deleted: false })
  state.collections.get('user_asset').set('student_1', { _id: 'student_1', user_id: 'student', asset_type: 1, balance: 5, expiry_date: '2099-01-01', is_deleted: false })
  const empty = await main({ action: 'getDistributeViewData', payload: { storeId: 'gaoxin' } })
  assert.equal(empty.data.members.length, 0)
  const search = await main({ action: 'getDistributeViewData', payload: { storeId: 'gaoxin', keyword: '测试' } })
  assert.equal(search.data.members[0].groupExpiry, '2099-01-01')
  assert.equal(search.data.members[0].groupCount, 5)
})

test('续费保留有效余额和较晚到期日，过期余额不会随派发恢复', async () => {
  for (const expired of [false, true]) {
    const { state, main } = await fixture(2)
    state.collections.get('app_user').set('student', { _id: 'student', role: 1, status: 1, is_deleted: false })
    state.collections.get('user_asset').set('student_2', { _id: 'student_2', user_id: 'student', asset_type: 2, balance: 8, total_earned: 8, expiry_date: expired ? '2020-01-01' : '2099-12-31', is_deleted: false })
    const result = await main({ action: 'distributeAsset', payload: { userId: 'student', packageId: 'pkg_private_trial', expiryDate: '2099-01-01', offlineAmount: 99, payType: '现金' } })
    assert.equal(result.success, true)
    assert.equal(state.collections.get('user_asset').get('student_2').balance, expired ? 1 : 9)
    assert.equal(result.data.expiryDate, expired ? businessDate(Date.now() + 364 * 86400000) : '2099-12-31')
    assert.equal(state.collections.get('user_asset_log').size, 1)
  }
})

test('退出后无法静默恢复，停用账号不能通过登录重新启用', async () => {
  const { state, main, id } = await fixture()
  assert.equal((await main({ action: 'logout' })).success, true)
  assert.equal((await main({ action: 'getCurrentUserSession' })).data.loggedIn, false)
  state.collections.get('app_user').get(id).status = 0
  assert.equal((await login(main, '13812345678')).code, 'ACCOUNT_DISABLED')
})

test('已停用账号退出后，重新启用也不能自动恢复旧登录', async () => {
  const { state, main, id } = await fixture()
  const user = state.collections.get('app_user').get(id)
  user.status = 0
  assert.equal((await main({ action: 'logout' })).success, true)
  assert.equal(state.collections.get('app_user').get(id).openid, '')
  state.collections.get('app_user').get(id).status = 1
  assert.equal((await main({ action: 'getCurrentUserSession' })).data.loggedIn, false)
})

test('退出清除当前微信身份的全部历史绑定，不影响其他微信用户', async () => {
  const { state, main, id } = await fixture()
  const users = state.collections.get('app_user')
  users.set('historical', { ...users.get(id), _id: 'historical', phone: '13912345678' })
  users.set('other-user', { ...users.get(id), _id: 'other-user', openid: 'other-openid' })
  assert.equal((await main({ action: 'logout', payload: { userId: 'other-user', openid: 'other-openid' } })).success, true)
  assert.equal((await main({ action: 'getCurrentUserSession' })).data.loggedIn, false)
  assert.equal(users.get('other-user').openid, 'other-openid')
  assert.equal((await main({ action: 'logout' })).success, true)
})

test('退出清理部分失败会回滚全部绑定，重试后可正常退出', async () => {
  const { state, main, id } = await fixture()
  state.collections.get('app_user').set('historical', { ...state.collections.get('app_user').get(id), _id: 'historical' })
  const originalCollection = state.db.collection
  state.db.collection = (name) => {
    const collection = originalCollection(name)
    const originalDoc = collection.doc
    collection.doc = (docId) => {
      const doc = originalDoc(docId)
      if (name === 'app_user' && docId === 'historical') doc.update = async () => { throw new Error('临时写入失败') }
      return doc
    }
    return collection
  }
  assert.equal((await main({ action: 'logout' })).code, 'LOGOUT_ERROR')
  assert.equal(state.collections.get('app_user').get(id).openid, 'real-openid')
  assert.equal(state.collections.get('app_user').get('historical').openid, 'real-openid')
  state.db.collection = originalCollection
  assert.equal((await main({ action: 'logout' })).success, true)
  assert.equal((await main({ action: 'getCurrentUserSession' })).data.loggedIn, false)
})

test('退出不会清除并发绑定到其他微信身份的账号', async () => {
  const { state, main, id } = await fixture()
  const originalTransaction = state.db.runTransaction
  state.db.runTransaction = async (callback) => {
    state.collections.get('app_user').get(id).openid = 'new-device-openid'
    return originalTransaction(callback)
  }
  assert.equal((await main({ action: 'logout' })).success, true)
  assert.equal(state.collections.get('app_user').get(id).openid, 'new-device-openid')
})

test('列表读取超过 SDK 默认上限时继续分页', async () => {
  const { state, main } = await fixture()
  for (let i = 0; i < 125; i += 1) state.collections.get('biz_package').set('pkg_' + i, { _id: 'pkg_' + i, status: 1, is_deleted: false, asset_type: 1, name: '套餐' + i })
  const result = await main({ action: 'getHomeViewData', payload: { storeId: 'gaoxin' } })
  assert.equal(result.success, true)
  assert.equal(result.data.packages.length, 128)
})

test('停用后再删除的用户可在已删除列表中恢复为正常状态并重新登录', async () => {
  const { state, main, context } = await fixture(3)
  const targetUserId = 'legacy-member'
  const phone = '13988887777'
  const adminOpenid = context.OPENID
  const users = state.collections.get('app_user')
  users.set(targetUserId, {
    _id: targetUserId, real_name: '待恢复客户', phone,
    role: 1, roles: ['client'], status: 1, home_store_id: 'gaoxin', openid: 'old-openid', is_deleted: false,
  })
  const bookings = state.collections.get('biz_booking')
  state.collections.get('biz_class_schedule').get('slot').start_time = new Date(Date.now() - 60000).toISOString()
  bookings.set('pending', { _id: 'pending', schedule_id: 'slot', user_id: targetUserId, status: 1, is_deleted: false })
  const call = (action, payload = {}) => main({ action, payload: { targetUserId, ...payload } })
  assert.equal((await call('updateUserStatus', { nextStatus: 0 })).success, true)
  assert.match((await call('writeOffBooking', { bookingId: 'pending' })).message, /无法确认到场/)
  assert.equal((await call('deleteUser')).success, true)
  assert.equal((await call('deleteUser')).success, true)
  assert.equal((await call('updateUserStatus', { nextStatus: 1 })).code, 'ACCOUNT_DELETED')
  assert.match((await call('writeOffBooking', { bookingId: 'pending' })).message, /无法确认到场/)
  assert.equal(state.collections.get('biz_booking').get('pending').status, 1)
  const deletedList = await main({ action: 'getAdminUserManageData', payload: { offset: 0, limit: 20, statusFilter: 'deleted' } })
  assert.equal(deletedList.success, true)
  assert.equal(deletedList.data.users.some((u) => u.id === targetUserId && u.isDeleted), true)

  assert.equal((await call('createUser', { name: '重复建档', phone, storeId: 'gaoxin', requestId: 'duplicate_legacy_001' })).code, 'DUPLICATE_USER_PHONE')
  context.OPENID = 'restored-openid'
  assert.equal((await login(main, phone)).code, 'ACCOUNT_DELETED')
  assert.equal(state.collections.get('app_user').size, 2)

  context.OPENID = adminOpenid
  state.collections.get('app_user').set('duplicate', { _id: 'duplicate', phone, status: 1, is_deleted: false })
  assert.equal((await call('restoreUser')).code, 'DUPLICATE_USER_PHONE')
  state.collections.get('app_user').delete('duplicate')
  const restored = await call('restoreUser')
  assert.equal(restored.success, true)
  assert.equal((await call('restoreUser')).data.restored, false)
  assert.equal(state.collections.get('app_user').get(targetUserId).is_deleted, false)
  assert.equal(state.collections.get('app_user').get(targetUserId).status, 1)
  assert.equal((await call('writeOffBooking', { bookingId: 'pending' })).success, true)

  context.OPENID = 'restored-openid'
  const loginRes = await login(main, phone)
  assert.equal(loginRes.success, true)
  assert.equal(loginRes.data.userProfile.id, targetUserId)
})

test('预约教练兼容多角色与旧角色，排期关联分批查询且不读取无关会员和预约', async () => {
  const { state, main, id } = await fixture(3)
  const users = state.collections.get('app_user')
  users.set('dual', { _id: 'dual', roles: ['client', 'coach', 'admin'], role: 1, status: 1, is_deleted: false })
  users.set('old', { _id: 'old', role: '2', status: 1, is_deleted: false })
  const bookings = state.collections.get('biz_booking')
  for (let i = 0; i < 105; i++) {
    const key = 'member' + i
    users.set(key, { _id: key, real_name: key, role: 1, status: 1, is_deleted: false })
    bookings.set(key, { _id: key, user_id: key, schedule_id: 'slot', status: 1, is_deleted: false })
  }
  const collection = state.db.collection
  state.db.collection = name => {
    const query = collection(name)
    const where = query.where
    query.where = filter => {
      if (name === 'app_user') assert.ok(filter._id || filter.roles || filter.role || filter.openid)
      if (name === 'biz_booking') assert.ok(filter.schedule_id || filter.user_id)
      return where(filter)
    }
    return query
  }
  const view = await main({ action: 'getBookingViewData', payload: { storeId: 'gaoxin' } })
  assert.equal(view.success, true, view.message)
  assert.deepEqual(Array.from(view.data.coaches, c => c.id).sort(), ['dual', 'old'])
  const result = await main({ action: 'getCoachScheduleViewData', payload: { storeId: 'gaoxin', coachId: id } })
  assert.equal(result.success, true, result.message)
  assert.equal(result.data.plans[0].bookedMembers.length, 105)
  assert.equal(result.data.plans[0].bookedMembers[104].name, 'member104')
})

test('周排期只返回选中周，重复冲突涵盖第四周跨店时段且不携带学员资料', async () => {
  const { state, main, id } = await fixture(2)
  const slots = state.collections.get('biz_class_schedule')
  const add = (key, date, store = 'gaoxin', coach = id) => slots.set(key, {
    ...slots.get('slot'), _id: key, store_id: store, coach_id: coach,
    start_time: date + ' 19:00:00', end_time: date + ' 20:00:00',
  })
  add('sun', '2099-01-11')
  add('next', '2099-01-12')
  add('remote', '2099-02-01', 'jingkai')
  add('outside', '2099-02-02')
  add('other', '2099-01-05', 'gaoxin', 'someone')
  const call = weekStart => main({ action: 'getCoachScheduleViewData', payload: { storeId: 'gaoxin', weekStart } })
  const result = await call('2099-01-05')
  assert.equal(result.success, true)
  assert.deepEqual(Array.from(result.data.plans, p => p.id), ['sun'])
  assert.equal('bookedMembers' in result.data.plans[0], false)
  assert.deepEqual(Array.from(result.data.conflictSlots, p => p.id).sort(), ['next', 'remote', 'sun'])
  assert.equal((await call('2099-02-30')).success, false)
})
