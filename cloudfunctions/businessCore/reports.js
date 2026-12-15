const { parseBusinessTime, businessDate } = require('./request-policy')
const { isStaff } = require('./roles')
const { unlimitedAt } = require('./entitlements')
const DAY = 86400000
function validDate(value) {
  return /^\d{4}-\d{2}-\d{2}$/.test(String(value || '')) && businessDate(value + ' 00:00:00') === value
}
function dayNumber(value) { return parseBusinessTime(value + ' 00:00:00') / DAY }
function threshold(value, fallback, min, max) {
  const number = value === undefined ? fallback : Number(value)
  if (!Number.isInteger(number) || number < min || number > max) throw new Error('请核对跟进阈值：到期天数 1 至 90，课时 0 至 20，未到店天数 7 至 365')
  return number
}
const money = cents => (cents / 100).toFixed(2)

module.exports = function createReports({ collections: C, command, listRelated, listAllCollection: list, buildSuccess, buildFail }) {
  async function getStore(id) {
    if (typeof id !== 'string' || !id) throw new Error('请选择有效的报表门店')
    const [store] = await list(C.STORE, { _id: id, is_deleted: false })
    if (!store) throw new Error('请选择有效的报表门店')
    return { id, name: store.name || '门店' }
  }

  async function loadFollowup(storeId) {
    const active = { role: command.in([1, '1']), status: command.in([1, '1']) }
    const [local, logs] = await Promise.all([
      list(C.USER, { ...active, is_deleted: false, home_store_id: storeId }),
      list(C.USER_ASSET_LOG, { is_deleted: false, store_id: storeId, operate_type: 1 }, { fields: { user_id: true, reversed: true } }),
    ])
    // 没有归属门店的老客户按有效派发记录关联，最近到访仍计算所有门店。
    const known = new Set(local.map(u => u._id))
    const associated = logs.filter(l => !l.reversed && !known.has(l.user_id)).map(l => l.user_id)
    const others = await listRelated(C.USER, '_id', associated, active)
    const users = local.concat(others.filter(u => !u.home_store_id))
    const ids = users.map(u => u._id)
    const [assets, bookings] = await Promise.all([
      listRelated(C.USER_ASSET, '_id', ids.flatMap(id => [id + '_1', id + '_2'])),
      listRelated(C.BOOKING, 'user_id', ids, { status: command.in([2, '2']) }, {
        fields: { user_id: true, schedule_id: true, training_time: true, status: true },
      }),
    ])
    const schedules = await listRelated(C.CLASS_SCHEDULE, '_id', bookings.map(b => b.schedule_id), {}, {
      fields: { _id: true, start_time: true, status: true },
    })
    return { users, assets, bookings, schedules }
  }

  async function loadReport(p) {
    const scope = { is_deleted: false, store_id: p.storeId }
    const [local, schedules] = await Promise.all([
      list(C.USER_ASSET_LOG, { ...scope, operate_type: 1 }),
      list(C.CLASS_SCHEDULE, scope, { fields: { _id: true, store_id: true, coach_id: true, start_time: true, end_time: true, status: true, manual_only: true } }),
    ])
    // 续费依赖同一客户在其他门店和区间外的付费记录。保留本店日期异常的记录用于提示。
    const inPeriod = value => {
      const day = businessDate(value)
      return day && day >= p.startDate && day <= p.endDate
    }
    const payments = local.filter(l => !l.reversed && Number(l.offline_amount) > 0 && inPeriod(l.created_at))
    const userIds = payments.flatMap(l => [l.user_id, l.operator_id]).concat(schedules.map(s => s.coach_id))
    const [history, bookings, users] = await Promise.all([
      listRelated(C.USER_ASSET_LOG, 'user_id', payments.map(l => l.user_id), { operate_type: 1 }),
      listRelated(C.BOOKING, 'schedule_id', schedules.filter(s => Number(s.status) !== 4).map(s => s._id),
        { status: command.in([2, '2', 5, '5']) }, { fields: { schedule_id: true, status: true, training_time: true, source: true } }),
      listRelated(C.USER, '_id', userIds, {}, { fields: { _id: true, real_name: true } }),
    ])
    const logs = local.concat(history.filter(l => l.store_id !== p.storeId))
    const packages = await listRelated(C.PACKAGE, '_id', logs.filter(l => !l.asset_type || !l.package_name).map(l => l.ref_biz_id))
    return { logs, schedules, bookings, users, packages }
  }
  async function followup(event) {
    try {
      const p = event.payload, expiryDays = threshold(p.expiryDays, 7, 1, 90), lowBalance = threshold(p.lowBalance, 2, 0, 20), inactiveDays = threshold(p.inactiveDays, 30, 7, 365)
      const filter = p.filter || 'needs'
      if (!['needs', 'expiring', 'low', 'inactive', 'all'].includes(filter)) throw new Error('请选择有效的客户筛选条件')
      const store = await getStore(p.storeId), data = await loadFollowup(store.id), today = businessDate(), todayNumber = dayNumber(today)
      const slots = new Map(data.schedules.map(s => [s._id, s])), assets = new Map(data.assets.map(a => [a._id, a])), lastVisits = new Map()
      for (const b of data.bookings) {
        if (Number(b.status) !== 2) continue
        const s = slots.get(b.schedule_id)
        if (!s || Number(s.status) === 4) continue
        const time = parseBusinessTime(b.training_time || s.start_time)
        if (!Number.isFinite(time) || time > Date.now()) continue
        if (!lastVisits.has(b.user_id) || time > lastVisits.get(b.user_id)) lastVisits.set(b.user_id, time)
      }
      const customers = data.users.map(u => {
        let expiring = false, low = false
        const types = [1, 2].map(type => {
          const asset = assets.get(u._id + '_' + type)
          const unlimited = unlimitedAt(asset)
          const owned = Boolean(asset && (asset.total_earned === undefined || Number(asset.total_earned) > 0 || Number(asset.balance) > 0 || asset.unlimited_expiry_date))
          const expiry = asset && validDate(asset.expiry_date) ? asset.expiry_date : ''
          const daysLeft = expiry ? dayNumber(expiry) - todayNumber : null
          const expired = daysLeft !== null && daysLeft < 0
          const balance = Number(asset && asset.balance || 0), available = expired ? 0 : balance
          const unlimitedExpiry = asset && asset.unlimited_expiry_date || ''
          const unlimitedDaysLeft = unlimitedExpiry ? dayNumber(unlimitedExpiry) - todayNumber : null
          const expiresSoon = (owned && balance > 0 && daysLeft !== null && daysLeft >= 0 && daysLeft <= expiryDays) || (unlimited && unlimitedDaysLeft <= expiryDays)
          const isLow = owned && !unlimited && !expired && available <= lowBalance
          expiring ||= expiresSoon; low ||= isLow
          return { unlimited, unlimitedExpiry, type, label: type === 1 ? '团课' : '私教', owned, balance: available, expiry, daysLeft, expiring: expiresSoon, low: isLow, expired }
        })
        const last = lastVisits.get(u._id), joined = businessDate(u.created_at)
        const baseline = last ? businessDate(last) : joined
        const daysInactive = baseline ? Math.max(0, todayNumber - dayNumber(baseline)) : null
        return { id: u._id, name: u.real_name || u.phone || '学员', phone: u.phone || '', types, expiring, low, inactive: daysInactive !== null && daysInactive >= inactiveDays,
          lastVisit: last ? businessDate(last) : '', joined, daysInactive, neverVisited: !last }
      })
      const counts = { all: customers.length, expiring: customers.filter(c => c.expiring).length, low: customers.filter(c => c.low).length, inactive: customers.filter(c => c.inactive).length, needs: customers.filter(c => c.expiring || c.low || c.inactive).length }
      const keyword = String(p.keyword || '').trim().toLowerCase()
      const selected = customers.filter(c => (filter === 'all' || filter === 'needs' ? filter === 'all' || c.expiring || c.low || c.inactive : c[filter]) && (!keyword || c.name.toLowerCase().includes(keyword) || c.phone.includes(keyword)))
        .sort((a, b) => Number(b.expiring) - Number(a.expiring) || Number(b.low) - Number(a.low) || Number(b.daysInactive || 0) - Number(a.daysInactive || 0) || a.id.localeCompare(b.id))
      return buildSuccess({ store, today, thresholds: { expiryDays, lowBalance, inactiveDays }, filter, keyword, counts, customers: selected, total: selected.length })
    } catch (e) { return buildFail(e.message, 'CUSTOMER_FOLLOWUP_ERROR') }
  }
  async function report(event) {
    try {
      const p = event.payload
      if (!validDate(p.startDate) || !validDate(p.endDate) || p.endDate < p.startDate || dayNumber(p.endDate) - dayNumber(p.startDate) > 365) throw new Error('请选择有效日期范围，开始日期不得晚于结束日期，最多 366 天')
      const store = await getStore(p.storeId), data = await loadReport(p)
      const inRange = day => day && day >= p.startDate && day <= p.endDate
      const users = new Map(data.users.map(u => [u._id, u])), packages = new Map(data.packages.map(s => [s._id, s])), slots = new Map(data.schedules.map(s => [s._id, s]))
      const daily = new Map()
      for (let time = parseBusinessTime(p.startDate + ' 00:00:00'); businessDate(time) <= p.endDate; time += DAY) {
        const date = businessDate(time)
        daily.set(date, { date, incomeCents: 0, payments: 0, renewals: 0, renewalCents: 0, checkins: 0, absences: 0, taught: 0 })
      }
      let incompleteRecords = 0
      const paid = data.logs.filter(l => !l.reversed && Number(l.offline_amount) > 0 && Number.isFinite(Number(l.offline_amount)))
        .sort((a, b) => (parseBusinessTime(a.created_at) || 0) - (parseBusinessTime(b.created_at) || 0) || String(a._id).localeCompare(String(b._id)))
      const seen = new Set(), unknownHistory = new Set(), payments = [], paidCustomers = new Set(), renewalCustomers = new Set()
      for (const l of paid) {
        const type = Number(l.asset_type || packages.get(l.ref_biz_id)?.asset_type), key = l.user_id + ':' + type, date = businessDate(l.created_at)
        if (!date) { unknownHistory.add(key); if (l.store_id === p.storeId) incompleteRecords++; continue }
        const knownType = [1, 2].includes(type)
        const renewal = knownType && seen.has(key), uncertain = !knownType || (!renewal && unknownHistory.has(key))
        if (knownType) seen.add(key)
        if (l.store_id !== p.storeId || !inRange(date)) continue
        const cents = Math.round(Number(l.offline_amount) * 100), day = daily.get(date)
        day.incomeCents += cents; day.payments++; paidCustomers.add(l.user_id)
        if (renewal) { day.renewals++; day.renewalCents += cents; renewalCustomers.add(l.user_id) }
        payments.push({ id: l._id, date, timestamp: parseBusinessTime(l.created_at), userName: users.get(l.user_id)?.real_name || '学员', userId: l.user_id, operatorName: users.get(l.operator_id)?.real_name || '场馆人员',
          packageName: l.package_name || packages.get(l.ref_biz_id)?.name || '历史套餐', type: type === 1 ? '团课' : type === 2 ? '私教' : '未记录', amountText: money(cents), unlimited: l.usage_mode === 'unlimited', lessons: Number(l.amount || 0), payType: l.pay_type || '未记录', renewal, purchaseLabel: renewal ? '续费' : uncertain ? '历史顺序未确认' : '首次购课' })
      }
      const coaches = new Map()
      function coachFor(id) {
        if (!coaches.has(id)) coaches.set(id, { id, name: users.get(id)?.real_name || '历史教练', scheduled: 0, cancelled: 0, taught: 0, checkins: 0, absences: 0, manualCheckins: 0, minutes: 0 })
        return coaches.get(id)
      }
      const attendedSlots = new Set()
      for (const b of data.bookings) {
        const s = slots.get(b.schedule_id)
        if (!s || s.store_id !== p.storeId || Number(s.status) === 4 || ![2, 5].includes(Number(b.status))) continue
        const time = parseBusinessTime(b.training_time || s.start_time), date = businessDate(time)
        if (!Number.isFinite(time)) { incompleteRecords++; continue }
        if (!inRange(date) || time > Date.now()) continue
        const coach = coachFor(s.coach_id), day = daily.get(date)
        if (Number(b.status) === 2) { coach.checkins++; day.checkins++; if (b.source === 'manual') coach.manualCheckins++; attendedSlots.add(s._id) }
        else { coach.absences++; day.absences++ }
      }
      for (const s of data.schedules) {
        if (s.store_id !== p.storeId || s.manual_only) continue
        const date = businessDate(s.start_time)
        if (!date) { incompleteRecords++; continue }
        if (!inRange(date)) continue
        const coach = coachFor(s.coach_id)
        if (Number(s.status) === 4) { coach.cancelled++; continue }
        coach.scheduled++
        const start = parseBusinessTime(s.start_time), end = parseBusinessTime(s.end_time)
        if (attendedSlots.has(s._id) && Number.isFinite(end) && end <= Date.now() && end >= start) {
          coach.taught++; daily.get(date).taught++; coach.minutes += Math.round((end - start) / 60000)
        }
      }
      const days = [...daily.values()].map(d => ({ ...d, incomeText: money(d.incomeCents), renewalText: money(d.renewalCents) }))
      const sum = field => days.reduce((total, d) => total + Number(d[field]), 0)
      const coachRows = [...coaches.values()].sort((a, b) => b.taught - a.taught || b.checkins - a.checkins || a.id.localeCompare(b.id))
      return buildSuccess({ store, startDate: p.startDate, endDate: p.endDate, generatedAt: new Date().toISOString(), incompleteRecords,
        summary: { incomeText: money(sum('incomeCents')), payments: sum('payments'), paidCustomers: paidCustomers.size, renewals: sum('renewals'), renewalText: money(sum('renewalCents')), renewalCustomers: renewalCustomers.size, checkins: sum('checkins'), absences: sum('absences'), taught: sum('taught') },
        daily: days.reverse(), coaches: coachRows, payments: payments.sort((a, b) => b.timestamp - a.timestamp) })
    } catch (e) { return buildFail(e.message, 'BUSINESS_REPORT_ERROR') }
  }
  async function getOwnCoachPerformance(event) {
    // 场馆人员身份只取自服务端，跨店汇总，不返回学员、其他教练或收款单资料。
    if (!isStaff(event.operator)) return buildFail('此操作需要场馆人员权限', 'FORBIDDEN')
    const coachId = event.operator._id
    const { year, month } = event.payload
    const now = Date.now()
    const latest = businessDate(now).slice(0, 7)
    const annual = year !== undefined
    if (annual) {
      if (month !== undefined || typeof year !== 'string' || !/^[1-9]\d{3}$/.test(year) || year > latest.slice(0, 4)) {
        return buildFail('请选择有效月份', 'INVALID_REPORT_MONTH')
      }
    } else if (typeof month !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month) ||
        !validDate(month + '-01') || month > latest) {
      return buildFail('请选择有效月份', 'INVALID_REPORT_MONTH')
    }
    try {
      const start = parseBusinessTime((annual ? year + '-01' : month) + '-01 00:00:00')
      const next = annual ? (Number(year) + 1) + '-01' : businessDate(start + 32 * DAY).slice(0, 7)
      const end = Math.min(now, parseBusinessTime(next + '-01 00:00:00') - 1)
      // 兼容旧版字符串时间和云数据库 Date。放宽字符串边界后按北京时间精确过滤。
      const textRange = () => command.gte(businessDate(start - DAY)).and(command.lte(businessDate(end + DAY) + '\uffff'))
      const receipts = created_at => list(C.USER_ASSET_LOG, {
        is_deleted: false, operator_id: coachId, operate_type: 1, created_at,
      }, { fields: { _id: true, asset_type: true, ref_biz_id: true, offline_amount: true, reversed: true, created_at: true } })
      const [slots, dated, legacy] = await Promise.all([
        list(C.CLASS_SCHEDULE, { is_deleted: false, coach_id: coachId, start_time: textRange() }, {
          fields: { _id: true, start_time: true, end_time: true, status: true, manual_only: true, class_type: true },
        }),
        receipts(command.gte(new Date(start)).and(command.lte(new Date(end)))),
        receipts(textRange()),
      ])
      const schedules = new Map(slots.filter(s => Number(s.status) !== 4).map(s => [s._id, s]))
      const bookings = await listRelated(C.BOOKING, 'schedule_id', [...schedules.keys()],
        { status: command.in([2, '2']) }, { fields: { schedule_id: true, training_time: true } })
      const buckets = { all: new Map(), group: new Map(), private: new Map(), unknown: new Map() }
      const empty = () => ({ taught: 0, checkins: 0, cents: 0 })
      function add(time, type, field, amount = 1) {
        const key = businessDate(time).slice(0, annual ? 7 : 10)
        const category = Number(type) === 1 ? 'group' : Number(type) === 2 ? 'private' : 'unknown'
        for (const rows of [buckets.all, buckets[category]]) {
          if (!rows.has(key)) rows.set(key, empty())
          rows.get(key)[field] += amount
        }
      }
      const attended = new Set()
      for (const booking of bookings) {
        const slot = schedules.get(booking.schedule_id)
        const time = parseBusinessTime(booking.training_time || slot.start_time)
        if (!(time >= start && time <= end)) continue
        add(time, slot.class_type, 'checkins')
        attended.add(slot._id)
      }
      for (const id of attended) {
        const slot = schedules.get(id)
        const from = parseBusinessTime(slot.start_time), to = parseBusinessTime(slot.end_time)
        if (!slot.manual_only && from >= start && from <= end && to >= from && to <= now) add(from, slot.class_type, 'taught')
      }
      const payments = []
      for (const log of new Map([...dated, ...legacy].map(l => [l._id, l])).values()) {
        const time = parseBusinessTime(log.created_at), cents = Math.round(Number(log.offline_amount) * 100)
        if (!log.reversed && time >= start && time <= end && Number.isSafeInteger(cents) && cents > 0) {
          payments.push({ time, cents, type: log.asset_type, packageId: log.ref_biz_id })
        }
      }
      // 优先采用收款当时的课种，仅为缺失课种的历史记录批量回查套餐。
      const missing = payments.filter(p => !p.type).map(p => p.packageId)
      const packages = await listRelated(C.PACKAGE, '_id', missing, {}, { fields: { _id: true, asset_type: true } })
      const packageTypes = new Map(packages.map(p => [p._id, p.asset_type]))
      for (const p of payments) add(p.time, p.type || packageTypes.get(p.packageId), 'cents', p.cents)

      // 年报保留已过去的空月，月报只显示有记录的日期。
      const count = year === latest.slice(0, 4) ? Number(latest.slice(5)) : 12
      const months = annual && Array.from({ length: count }, (_, i) => year + '-' + String(count - i).padStart(2, '0'))
      function summarize(rows) {
        const total = empty()
        const keys = annual ? months : [...rows.keys()].sort().reverse()
        const details = keys.map(key => {
          const { taught, checkins, cents } = rows.get(key) || empty()
          total.taught += taught
          total.checkins += checkins
          total.cents += cents
          return { [annual ? 'month' : 'date']: key, taught, checkins, incomeText: money(cents) }
        })
        return { taught: total.taught, checkins: total.checkins, incomeText: money(total.cents), [annual ? 'months' : 'days']: details }
      }
      const byType = { group: summarize(buckets.group), private: summarize(buckets.private) }
      if (buckets.unknown.size) byType.unknown = summarize(buckets.unknown)
      return buildSuccess({ ...(annual ? { year } : { month }), ...summarize(buckets.all), byType })
    } catch (error) {
      return buildFail(error.message, 'BUSINESS_REPORT_ERROR')
    }
  }
  return { getOwnCoachPerformance, getCustomerFollowUpData: followup, getBusinessReportData: report }
}
