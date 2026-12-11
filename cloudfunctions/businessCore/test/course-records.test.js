const assert = require('node:assert/strict')
const { test } = require('node:test')
const { createDatabase, loadFunction, login } = require('./helpers')

async function setup() {
  const state = createDatabase()
  const context = { OPENID: 'admin-openid', ENV: 'test-env' }
  const main = loadFunction(state, {}, context)
  const adminId = (await login(main, '13800001111')).data.userProfile.id
  state.collections.get('app_user').get(adminId).role = 3
  state.collections.get('app_user').set('u_client', {
    _id: 'u_client', real_name: '学员小红', phone: '13900002222', role: 1, roles: ['client'], status: 1,
    home_store_id: 'gaoxin', openid: 'client-openid', is_deleted: false,
  })
  state.collections.get('app_user').set('u_other', {
    _id: 'u_other', real_name: '学员小蓝', phone: '13900003333', role: 1, roles: ['client'], status: 1,
    home_store_id: 'gaoxin', openid: 'other-openid', is_deleted: false,
  })
  state.collections.get('app_user').set('u_coach', {
    _id: 'u_coach', real_name: '马教练', phone: '13800004444', role: 2, roles: ['client', 'coach'], status: 1,
    home_store_id: 'gaoxin', openid: 'coach-openid', is_deleted: false,
  })
  state.collections.get('user_asset').set('u_client_1', { _id: 'u_client_1', user_id: 'u_client', asset_type: 1, balance: 9, expiry_date: '2027-12-31', is_deleted: false })
  state.collections.get('user_asset').set('u_client_2', { _id: 'u_client_2', user_id: 'u_client', asset_type: 2, balance: 3, expiry_date: '2027-12-31', is_deleted: false })
  state.collections.get('biz_class_schedule').set('sch_1', {
    _id: 'sch_1', store_id: 'gaoxin', coach_id: 'u_coach', class_type: 1, title: '泰拳燃脂团课',
    start_time: '2026-12-08 19:00:00', end_time: '2026-12-08 20:00:00', status: 1, is_deleted: false,
  })
  state.collections.get('biz_class_schedule').set('sch_2', {
    _id: 'sch_2', store_id: 'gaoxin', coach_id: 'u_coach', class_type: 2, title: '泰拳1对1私教',
    start_time: '2026-12-12 10:00:00', end_time: '2026-12-12 11:00:00', status: 1, is_deleted: false,
  })
  state.collections.get('biz_booking').set('b_done', {
    _id: 'b_done', schedule_id: 'sch_1', user_id: 'u_client', status: 2, source: 'manual',
    training_time: '2026-12-08 19:00:00', writeoff_operator_id: 'u_coach', manual_remark: '现场补录',
    created_at: '2026-12-08 19:05:00', is_deleted: false,
  })
  state.collections.get('biz_booking').set('b_pending', {
    _id: 'b_pending', schedule_id: 'sch_2', user_id: 'u_client', status: 1,
    training_time: '2026-12-12 10:00:00', created_at: '2026-12-09 12:00:00', is_deleted: false,
  })
  state.collections.get('biz_booking').set('b_cancel', {
    _id: 'b_cancel', schedule_id: 'sch_1', user_id: 'u_client', status: 3,
    training_time: '2026-12-07 19:00:00', cancel_reason: '临时有事', created_at: '2026-12-07 10:00:00', is_deleted: false,
  })
  state.collections.get('user_asset_log').set('log_dist', {
    _id: 'log_dist', user_id: 'u_client', asset_type: 1, operate_type: 1, amount: 10,
    package_name: '团课10次卡', store_id: 'gaoxin', operator_id: adminId,
    start_date: '2026-12-01', expiry_date: '2027-12-31', pay_type: '微信',
    created_at: '2026-12-01 10:00:00', is_deleted: false,
  })
  return { state, main, context, adminId }
}

test('客户本人可查看自己完整的课程使用记录，但不能查看他人记录', async () => {
  const { main, context } = await setup()
  context.OPENID = 'client-openid'
  const selfRes = await main({ action: 'getUserCourseRecords', payload: {} })
  assert.equal(selfRes.success, true)
  assert.equal(selfRes.data.isSelf, true)
  assert.equal(selfRes.data.user.id, 'u_client')
  assert.equal(selfRes.data.summary.all, 4)
  assert.equal(selfRes.data.summary.completed, 1)
  assert.equal(selfRes.data.summary.pending, 1)
  assert.equal(selfRes.data.summary.cancelled, 1)
  assert.equal(selfRes.data.summary.distribute, 1)
  assert.equal(selfRes.data.summary.groupUsed, 1)
  assert.equal(selfRes.data.summary.privateUsed, 0)
  assert.equal(selfRes.data.records.length, 4)
  assert.equal(selfRes.data.records.find(r => r.id === 'booking_b_done').sourceLabel, '人工核销')
  assert.equal(selfRes.data.records.find(r => r.id === 'log_log_dist').deltaText, '+10 次')

  const forbidden = await main({ action: 'getUserCourseRecords', payload: { targetUserId: 'u_other' } })
  assert.equal(forbidden.success, false)
  assert.equal(forbidden.code, 'COURSE_RECORDS_FORBIDDEN')
})

test('管理员可查看指定客户的课程使用记录并按类型筛选', async () => {
  const { main, context } = await setup()
  context.OPENID = 'admin-openid'
  const completedRes = await main({ action: 'getUserCourseRecords', payload: { targetUserId: 'u_client', filter: 'completed' } })
  assert.equal(completedRes.success, true)
  assert.equal(completedRes.data.isSelf, false)
  assert.equal(completedRes.data.records.length, 1)
  assert.equal(completedRes.data.records[0].title, '泰拳燃脂团课')
  assert.equal(completedRes.data.records[0].coachName, '马教练')

  const distRes = await main({ action: 'getUserCourseRecords', payload: { targetUserId: 'u_client', filter: 'distribute' } })
  assert.equal(distRes.success, true)
  assert.equal(distRes.data.records.length, 1)
  assert.equal(distRes.data.records[0].title, '团课10次卡')
  assert.equal(distRes.data.records[0].remark, '2026-12-01 至 2027-12-31')

  const page1 = await main({ action: 'getUserCourseRecords', payload: { targetUserId: 'u_client', offset: 0, limit: 2 } })
  assert.equal(page1.data.records.length, 2)
  assert.equal(page1.data.hasMore, true)
  assert.equal(page1.data.nextOffset, 2)
  const page2 = await main({ action: 'getUserCourseRecords', payload: { targetUserId: 'u_client', offset: page1.data.nextOffset, limit: 2 } })
  assert.equal(page2.data.records.length, 2)
  assert.equal(page2.data.hasMore, false)

  const usersPage1 = await main({ action: 'getAdminUserManageData', payload: { offset: 0, limit: 2 } })
  assert.equal(usersPage1.success, true)
  assert.equal(usersPage1.data.users.length, 2)
  assert.equal(usersPage1.data.hasMore, true)
  const usersPage2 = await main({ action: 'getAdminUserManageData', payload: { offset: usersPage1.data.nextOffset, limit: 2 } })
  assert.equal(usersPage2.success, true)
  assert.equal(usersPage2.data.users.length, 2)
  assert.equal(usersPage2.data.hasMore, false)
})
