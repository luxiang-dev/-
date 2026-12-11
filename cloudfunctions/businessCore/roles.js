const VALID_ROLES = new Set(['client', 'coach', 'admin'])

function normalizeUserRoles(user) {
  if (user && Array.isArray(user.roles) && user.roles.length) {
    const set = new Set(['client'])
    for (const r of user.roles) if (VALID_ROLES.has(r)) set.add(r)
    return ['client', 'coach', 'admin'].filter((r) => set.has(r))
  }
  const num = Number(user && user.role ? user.role : 1)
  if (num === 2) return ['client', 'coach']
  if (num === 3) return ['client', 'admin']
  return ['client']
}

function isCoach(user) {
  return normalizeUserRoles(user).includes('coach')
}

function isAdmin(user) {
  return normalizeUserRoles(user).includes('admin')
}

function isStaff(user) {
  const roles = normalizeUserRoles(user)
  return roles.includes('coach') || roles.includes('admin')
}

function primaryRole(user) {
  const roles = normalizeUserRoles(user)
  if (roles.includes('admin')) return 'admin'
  if (roles.includes('coach')) return 'coach'
  return 'client'
}

function legacyRoleNumber(roles) {
  const list = Array.isArray(roles) ? roles : normalizeUserRoles(roles)
  if (list.includes('admin')) return 3
  if (list.includes('coach')) return 2
  return 1
}

function roleKey(user) {
  const roles = normalizeUserRoles(user)
  if (roles.includes('admin') && roles.includes('coach')) return 'admin'
  return primaryRole(user)
}

function roleLabel(user) {
  const roles = normalizeUserRoles(user)
  if (roles.includes('admin') && roles.includes('coach')) return '管理员兼教练'
  if (roles.includes('admin')) return '管理员'
  if (roles.includes('coach')) return '场馆人员'
  return '客户'
}

function parseNextRoles(payload = {}) {
  if (Array.isArray(payload.roles)) {
    if (payload.roles.some((r) => !VALID_ROLES.has(r))) return null
    const set = new Set(['client', ...payload.roles])
    return ['client', 'coach', 'admin'].filter((r) => set.has(r))
  }
  const num = Number(payload.nextRole)
  if (num === 1) return ['client']
  if (num === 2) return ['client', 'coach']
  if (num === 3) return ['client', 'admin']
  return null
}

function sameRoles(left, right) {
  const a = normalizeUserRoles(Array.isArray(left) ? { roles: left } : left)
  const b = normalizeUserRoles(Array.isArray(right) ? { roles: right } : right)
  return a.length === b.length && a.every((v, i) => v === b[i])
}

module.exports = {
  normalizeUserRoles,
  isCoach,
  isAdmin,
  isStaff,
  primaryRole,
  legacyRoleNumber,
  roleKey,
  roleLabel,
  parseNextRoles,
  sameRoles,
}
