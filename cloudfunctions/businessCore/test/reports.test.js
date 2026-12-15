const { test } = require('node:test')
const assert = require('node:assert/strict')
const { createDatabase, loadFunction, login, failCollectionReads } = require('./helpers')
const { businessDate } = require('../request-policy')
const DAY = 86400000
const date = days => businessDate(Date.now() + days * DAY)
const time = (days, clock = '12:00:00') => date(days) + ' ' + clock

async function fixture(role = 3) {
  const state = createDatabase(), main = loadFunction(state), session = await login(main, '13812345678')
  const operator = session.data.userProfile.id
  state.collections.get('app_user').get(operator).role = role
  const call = (action, payload = {}) => main({ action, payload })
  function customer(id, fields = {}) { state.collections.get('app_user').set(id, { _id: id, role: 1, status: 1, home_store_id: 'gaoxin', real_name: id, phone: '13900000000', created_at: time(-60), is_deleted: false, ...fields }) }
  function asset(id, type = 1, fields = {}) { state.collections.get('user_asset').set(id + '_' + type, { _id: id + '_' + type, user_id: id, asset_type: type, balance: 5, total_earned: 10, expiry_date: date(100), is_deleted: false, ...fields }) }
  function payment(id, fields = {}) { state.collections.get('user_asset_log').set(id, { _id: id, user_id: 'c1', operator_id: operator, store_id: 'gaoxin', asset_type: 1, amount: 10, operate_type: 1, offline_amount: '100.00', created_at: time(-1), is_deleted: false, ...fields }) }
  function schedule(id, fields = {}) { state.collections.get('biz_class_schedule').set(id, { _id: id, coach_id: operator, store_id: 'gaoxin', class_type: 1, title: '课程', start_time: time(-1, '10:00:00'), end_time: time(-1, '11:30:00'), status: 1, is_deleted: false, ...fields }) }
  function booking(id, fields = {}) { state.collections.get('biz_booking').set(id, { _id: id, user_id: 'c1', schedule_id: 's1', status: 2, writeoff_time: time(0), is_deleted: false, ...fields }) }
  return { state, operator, call, customer, asset, payment, schedule, booking }
}
test('跟进及经营报表只允许管理员读取，伪造操作人不能绕过权限', async () => {
  const f = await fixture(1)
  for (const action of ['getCustomerFollowUpData', 'getBusinessReportData']) assert.equal((await f.call(action, { operatorId: 'admin', storeId: 'gaoxin' })).code, 'FORBIDDEN')
})
test('跟进区分7天到期、已购课剩余2次、新客户及超过30天未到店，排除其他门店和停用账号', async () => {
  const f = await fixture()
  f.customer('soon'); f.asset('soon', 1, { expiry_date: date(7) })
  f.customer('low'); f.asset('low', 1, { balance: 2 })
  f.customer('new', { created_at: time(0) })
  f.customer('expired'); f.asset('expired', 1, { expiry_date: date(-1), balance: 20 })
  f.customer('other', { home_store_id: 'jingkai' }); f.asset('other', 1, { balance: 1 })
  f.customer('disabled', { status: 0 }); f.asset('disabled', 1, { balance: 1 })
  f.customer('revoked-grant'); f.asset('revoked-grant', 1, { total_earned: 0, balance: 0 })
  const result = await f.call('getCustomerFollowUpData', { storeId: 'gaoxin', filter: 'all' })
  assert.equal(result.success, true)
  const rows = new Map(result.data.customers.map(c => [c.id, c]))
  assert.equal(rows.get('soon').expiring, true); assert.equal(rows.get('low').low, true)
  assert.equal(rows.get('new').inactive, false); assert.equal(rows.get('new').low, false)
  assert.equal(rows.get('expired').expiring, false); assert.equal(rows.get('expired').types[0].balance, 0)
  assert.equal(rows.get('revoked-grant').low, false)
  assert.equal(rows.has('other'), false); assert.equal(rows.has('disabled'), false)
  assert.equal((await f.call('getCustomerFollowUpData', { storeId: 'gaoxin', filter: 'low' })).data.customers.length, 1)
})
test('最近到店跨门店取实际训练日期，撤销和未来到场不消除长期未到店标记', async () => {
  const f = await fixture(); f.customer('c1'); f.asset('c1')
  f.schedule('s1', { store_id: 'jingkai', start_time: time(-1) }); f.booking('b1', { writeoff_time: time(-40) })
  let result = (await f.call('getCustomerFollowUpData', { storeId: 'gaoxin', filter: 'all' })).data.customers[0]
  assert.equal(result.lastVisit, date(-1)); assert.equal(result.inactive, false)
  f.state.collections.get('biz_booking').get('b1').status = 4
  f.schedule('future', { start_time: time(2) }); f.booking('future-b', { schedule_id: 'future' })
  result = (await f.call('getCustomerFollowUpData', { storeId: 'gaoxin', filter: 'all' })).data.customers[0]
  assert.equal(result.lastVisit, ''); assert.equal(result.inactive, true)
})
test('跟进支持自定义阈值与姓名手机号查询，客户超过100条时不漏读', async () => {
  const f = await fixture()
  for (let n = 0; n < 121; n++) { f.customer('c' + n); f.asset('c' + n, 1, { expiry_date: date(10), balance: 3 }) }
  assert.equal((await f.call('getCustomerFollowUpData', { storeId: 'gaoxin', filter: 'expiring', expiryDays: 14 })).data.total, 121)
  assert.equal((await f.call('getCustomerFollowUpData', { storeId: 'gaoxin', filter: 'low', lowBalance: 3, keyword: 'c120' })).data.total, 1)
  assert.equal((await f.call('getCustomerFollowUpData', { storeId: 'gaoxin', expiryDays: 0 })).success, false)
})
test('报表按登记日期统计实收，续费读取区间外同课种付费历史，排除赠课及撤销', async () => {
  const f = await fixture(); f.customer('c1')
  f.payment('first', { store_id: 'jingkai', created_at: time(-10) })
  f.payment('renewal', { offline_amount: '120.50' })
  f.payment('private-first', { asset_type: 2, offline_amount: '200.00' })
  f.payment('gift', { offline_amount: '0.00' })
  f.payment('reversed', { reversed: true, offline_amount: '900.00' })
  f.payment('another-store', { store_id: 'jingkai', offline_amount: '888.00' })
  const report = (await f.call('getBusinessReportData', { storeId: 'gaoxin', startDate: date(-1), endDate: date(-1) })).data
  assert.equal(report.summary.incomeText, '320.50'); assert.equal(report.summary.payments, 2)
  assert.equal(report.summary.renewals, 1); assert.equal(report.summary.renewalText, '120.50')
  assert.equal(report.summary.paidCustomers, 1)
  assert.equal(report.payments.find(p => p.id === 'private-first').purchaseLabel, '首次购课')
})
test('收款小数按分累计，跨北京时间午夜归属正确日期', async () => {
  const f = await fixture()
  f.payment('p1', { offline_amount: '0.10', created_at: date(-1) + 'T16:00:00Z' })
  f.payment('p2', { offline_amount: '0.20', created_at: time(0, '00:01:00') })
  const report = (await f.call('getBusinessReportData', { storeId: 'gaoxin', startDate: date(0), endDate: date(0) })).data
  assert.equal(report.summary.incomeText, '0.30'); assert.equal(report.summary.payments, 2)
})
test('核销按实际训练日统计，已完成排课需有到场，人工独立训练不虚增场次和时长', async () => {
  const f = await fixture()
  f.schedule('s1'); f.booking('b1'); f.booking('absent', { status: 5 }); f.booking('void', { status: 4 })
  f.schedule('manual', { manual_only: true, start_time: time(-1), end_time: time(-1) }); f.booking('manual-b', { schedule_id: 'manual', source: 'manual' })
  f.schedule('no-attendee'); f.schedule('cancelled', { status: 4 }); f.booking('cancelled-b', { schedule_id: 'cancelled' })
  const report = (await f.call('getBusinessReportData', { storeId: 'gaoxin', startDate: date(-1), endDate: date(-1) })).data
  assert.equal(report.summary.checkins, 2); assert.equal(report.summary.absences, 1); assert.equal(report.summary.taught, 1)
  const coach = report.coaches[0]
  assert.equal(coach.scheduled, 2); assert.equal(coach.cancelled, 1); assert.equal(coach.minutes, 90); assert.equal(coach.manualCheckins, 1)
  const today = (await f.call('getBusinessReportData', { storeId: 'gaoxin', startDate: date(0), endDate: date(0) })).data
  assert.equal(today.summary.checkins, 0)
})
test('缺少日期的旧付费历史不将后续购买误标为首购，且提示不完整记录', async () => {
  const f = await fixture(); f.payment('unknown', { created_at: 'invalid-date' }); f.payment('known')
  const report = (await f.call('getBusinessReportData', { storeId: 'gaoxin', startDate: date(-1), endDate: date(-1) })).data
  assert.equal(report.incompleteRecords, 1)
  assert.equal(report.payments[0].purchaseLabel, '历史顺序未确认'); assert.equal(report.summary.renewals, 0)
})
test('日期范围拒绝逆序、无效日期和超长区间，空报表保留每日零值', async () => {
  const f = await fixture()
  for (const [startDate, endDate] of [['2026-02-30', '2026-03-01'], [date(0), date(-1)], ['2024-01-01', '2026-01-01']]) assert.equal((await f.call('getBusinessReportData', { storeId: 'gaoxin', startDate, endDate })).success, false)
  const report = (await f.call('getBusinessReportData', { storeId: 'gaoxin', startDate: date(-2), endDate: date(0) })).data
  assert.equal(report.daily.length, 3); assert.equal(report.summary.incomeText, '0.00'); assert.equal(report.summary.checkins, 0)
})
test('任何资料读取失败不返回零余额或零收入假报表', async () => {
  const f = await fixture(), restore = failCollectionReads(f.state, 'user_asset_log', 'network error')
  assert.equal((await f.call('getBusinessReportData', { storeId: 'gaoxin', startDate: date(0), endDate: date(0) })).success, false)
  assert.equal((await f.call('getCustomerFollowUpData', { storeId: 'gaoxin' })).success, false)
  restore()
})

test('缺少课种的历史收款仍计实收，不猜测为私教或误判续费', async () => {
  const f = await fixture()
  f.payment('unknown-one', { asset_type: undefined }); f.payment('unknown-two', { asset_type: undefined })
  const result = await f.call('getBusinessReportData', { storeId: 'gaoxin', startDate: date(-1), endDate: date(-1) })
  assert.equal(result.data.summary.incomeText, '200.00'); assert.equal(result.data.summary.renewals, 0)
  for (const p of result.data.payments) { assert.equal(p.type, '未记录'); assert.equal(p.purchaseLabel, '历史顺序未确认') }
})

test('跟进和经营报表仅查询门店相关数据，非归属客户按未撤销的派发关联', async () => {
  const f = await fixture()
  f.customer('linked', { home_store_id: '' })
  f.customer('reversed', { home_store_id: '' })
  f.payment('grant', { user_id: 'linked' })
  f.payment('void', { user_id: 'reversed', reversed: true })
  f.schedule('s1')
  f.booking('b1', { user_id: 'linked' })
  const { db } = f.state
  const collection = db.collection
  const reads = []
  db.collection = name => {
    const query = collection(name), where = query.where
    query.where = filter => {
      reads.push(name)
      assert.ok(filter._id || filter.openid || filter.home_store_id || filter.store_id || filter.user_id || filter.schedule_id, name)
      return where(filter)
    }
    return query
  }
  const follow = await f.call('getCustomerFollowUpData', { storeId: 'gaoxin', filter: 'all' })
  assert.equal(follow.success, true, follow.message)
  assert.deepEqual(Array.from(follow.data.customers, c => c.id), ['linked'])
  assert.equal(reads.includes('biz_package'), false)
  reads.length = 0
  const report = await f.call('getBusinessReportData', { storeId: 'gaoxin', startDate: date(-1), endDate: date(0) })
  assert.equal(report.success, true, report.message)
  assert.equal(report.data.summary.checkins, 1)
  assert.equal(reads.includes('user_asset'), false)
})

test('教练业绩仅汇总本人跨店授课、核销人次和登记实收，日期按北京时间划分', async () => {
  const f = await fixture(2)
  const day = '2025-01-01'
  const lesson = { start_time: day + ' 10:00:00', end_time: day + ' 11:00:00' }
  f.schedule('s1', lesson)
  f.booking('attended')
  f.booking('second', { user_id: 'c2', status: '2' })
  f.booking('absent', { status: 5 })
  for (const [id, fields] of Object.entries({
    away: { store_id: 'other', class_type: 2 }, manual: { manual_only: true },
    cancelled: { status: 4 }, foreign: { coach_id: 'other' },
  })) {
    f.schedule(id, { ...lesson, ...fields })
    f.booking('b-' + id, { schedule_id: id })
  }
  f.schedule('empty', lesson)
  f.payment('cash', { created_at: new Date('2024-12-31T16:00:00Z'), offline_amount: '19.90' })
  f.payment('away', { asset_type: '2', created_at: '2025-01-31 23:59:59', store_id: 'other', offline_amount: '0.10' })
  f.payment('old', { created_at: '2024-12-31T15:59:59Z' })
  f.payment('foreign', { created_at: lesson.start_time, operator_id: 'other' })
  f.payment('void', { created_at: lesson.start_time, reversed: true })
  f.payment('gift', { created_at: lesson.start_time, offline_amount: 0 })
  const result = await f.call('getOwnCoachPerformance', { month: '2025-01', coachId: 'other', operatorId: 'other', storeId: 'other' })
  assert.equal(result.success, true, result.message)
  const { byType, ...all } = result.data
  assert.deepEqual(byType.group.days, [{ date: day, taught: 1, checkins: 3, incomeText: '19.90' }])
  assert.deepEqual(byType.private.days, [
    { date: '2025-01-31', taught: 0, checkins: 0, incomeText: '0.10' },
    { date: day, taught: 1, checkins: 1, incomeText: '0.00' },
  ])
  assert.equal(byType.unknown, undefined)
  assert.deepEqual(all, { month: '2025-01', taught: 2, checkins: 4, incomeText: '20.00', days: [
    { date: '2025-01-31', taught: 0, checkins: 0, incomeText: '0.10' },
    { date: '2025-01-01', taught: 2, checkins: 4, incomeText: '19.90' },
  ] })
})
test('会员不能读取业绩，管理员和兼任教练的管理员可查看本人业绩，查询失败不展示零业绩', async () => {
  const f = await fixture(1)
  const read = month => f.call('getOwnCoachPerformance', { month })
  assert.equal((await read('2025-01')).code, 'FORBIDDEN')
  const actor = f.state.collections.get('app_user').get(f.operator)
  actor.role = 3
  f.payment('own', { created_at: '2025-01-11 10:00:00' })
  f.payment('foreign', { operator_id: 'another', created_at: '2025-01-11 10:00:00' })
  assert.equal((await read('2025-01')).data.incomeText, '100.00')
  actor.roles = ['client', 'coach', 'admin']
  assert.equal((await read('2025-02')).data.incomeText, '0.00')
  for (const month of ['2025-13', '2025-02-02', '2099-01', null]) assert.equal((await read(month)).success, false)
  const restore = failCollectionReads(f.state, 'user_asset_log', 'timeout')
  assert.equal((await read('2025-01')).success, false)
  restore()
})

test('个人全年按北京时间分月并补零，跨年、闰日、其他操作员和撤销记录不影响合计', async () => {
  const f = await fixture(2)
  const read = payload => f.call('getOwnCoachPerformance', payload)
  f.payment('jan', { created_at: new Date('2023-12-31T16:00:00Z'), offline_amount: '10.01' })
  f.payment('leap', { created_at: '2024-02-29 23:59:59', offline_amount: '0.09' })
  f.payment('next', { created_at: '2024-12-31T16:00:00Z' })
  f.payment('other', { created_at: '2024-03-01 00:00:00', operator_id: 'other' })
  f.payment('void', { created_at: '2024-04-01 00:00:00', reversed: true })
  f.schedule('s1', { start_time: '2024-02-29 10:00:00', end_time: '2024-02-29 11:00:00' })
  f.booking('b1'); f.booking('b2', { user_id: 'c2' })
  const report = (await read({ year: '2024', coachId: 'other' })).data
  assert.equal(report.months.length, 12)
  assert.deepEqual(report.months[0], { month: '2024-12', taught: 0, checkins: 0, incomeText: '0.00' })
  assert.deepEqual(report.months[10], { month: '2024-02', taught: 1, checkins: 2, incomeText: '0.09' })
  assert.equal(report.incomeText, '10.10')
  assert.equal(report.taught, 1)
  assert.equal(report.checkins, 2)
  for (const item of report.months) {
    const { days, byType, ...single } = (await read({ month: item.month })).data
    assert.deepEqual(item, single)
    for (const type of ['group', 'private']) {
      const { days, ...totals } = byType[type]
      assert.deepEqual(report.byType[type].months.find(row => row.month === item.month), { month: item.month, ...totals })
    }
  }
  const current = businessDate().slice(0, 7)
  const live = (await read({ year: current.slice(0, 4) })).data
  assert.equal(live.months[0].month, current)
  assert.equal(live.months.length, Number(current.slice(5)))
  for (const year of ['2024-01', '2099', {}, '']) assert.equal((await read({ year })).success, false)
})

test('业绩优先按收款课种，旧记录回查套餐，仍缺失课种的收款与授课单列', async () => {
  const f = await fixture(2)
  const created_at = '2024-06-02 12:00:00'
  f.state.collections.get('biz_package').set('p', { _id: 'p', is_deleted: false, asset_type: 2 })
  f.payment('legacy', { created_at, asset_type: null, ref_biz_id: 'p' })
  f.payment('group', { created_at, asset_type: 1, ref_biz_id: 'p', offline_amount: '20.00' })
  f.payment('missing', { created_at, asset_type: null, offline_amount: '1.01' })
  f.schedule('s1', { start_time: created_at, end_time: '2024-06-02 13:00:00', class_type: null })
  f.booking('b')
  const report = (await f.call('getOwnCoachPerformance', { year: '2024' })).data
  assert.equal(report.incomeText, '121.01')
  assert.equal(report.byType.group.incomeText, '20.00')
  assert.equal(report.byType.private.months[6].incomeText, '100.00')
  assert.deepEqual(report.byType.unknown.months[6], { month: '2024-06', taught: 1, checkins: 1, incomeText: '1.01' })
})
