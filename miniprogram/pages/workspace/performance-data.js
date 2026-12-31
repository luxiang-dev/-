const { dateKey } = require('../../utils/schedule-calendar')
const currentMonth = () => dateKey(new Date()).slice(0, 7)
function canUseWorkspace(runtime) {
return Boolean(runtime && runtime.isAuthenticated && (runtime.isStaff || ['coach', 'admin'].includes(runtime.role)))
}
function performanceKey(runtime, month) {
  return 'workspace:performance:' + runtime.userProfile.id + ':' + month
}
module.exports = { currentMonth, canUseWorkspace, performanceKey }
