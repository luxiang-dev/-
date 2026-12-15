const { getUserMessage, transportError } = require('./user-feedback')
const pendingReads = new Map()
function callBusinessCore(action, payload) {
const isRead = action.indexOf('get') === 0
const key = action + ':' + JSON.stringify(payload || {})
if (isRead && pendingReads.has(key)) return pendingReads.get(key)
const request = wx.cloud.callFunction({ name: 'businessCore', data: { action, payload } }).then((response) => {
const result = response && response.result ? response.result : response
if (!result || typeof result.success !== 'boolean' || (result.success && (!result.data || typeof result.data !== 'object'))) {
throw new Error('服务未返回完整操作结果，请刷新记录后核对')
}
return response
}).catch((error) => { throw transportError(error, action) })
if (isRead) {
pendingReads.set(key, request)
const clear = () => { if (pendingReads.get(key) === request) pendingReads.delete(key) }
request.then(clear, clear)
}
return request
}
function unwrapResult(response) {
const result = response && response.result ? response.result : response
if (!result || !result.success) {
const message = getUserMessage(result, '服务未返回操作结果，请刷新记录后核对')
throw Object.assign(new Error(message), { code: result && result.code || 'BUSINESS_ERROR' })
}
return result.data
}
const rpc = (action) => async (payload) => unwrapResult(await callBusinessCore(action, payload))
const actions = [
'getPointsMallData', 'getGiftManageData', 'savePointGift', 'redeemPointGift', 'handleGiftRedemption', 'savePointsRule',
'getMyBookingRecords', 'getUserCourseRecords', 'updateStoreGallery', 'getCoachProfile', 'getOwnCoachProfile',
'getMediaUploadData', 'updateUserAvatar', 'updateCoachProfile', 'getCustomerFollowUpData', 'getBusinessReportData', 'getOwnCoachPerformance',
'getScheduleAdjustmentData', 'updateCoachSchedule', 'cancelCoachSchedule', 'getCorrectionRecords', 'reverseOperation',
'getPointsViewData', 'bindInviteCode', 'getManualWriteOffViewData', 'manualWriteOff', 'logout', 'getCurrentUserSession',
'getIdentityQrCode', 'loginWithPhone', 'getHomeViewData', 'getBookingViewData', 'getProfileViewData', 'getWorkspaceViewData',
'getCoachBookingsViewData', 'getDistributeViewData', 'getAdminDashboardData', 'getAdminUserManageData', 'getAdminUserAssets',
'getAdminPackageManageData', 'getAdminStoreManageData', 'createUser', 'createPackage', 'createStore', 'updateStore',
'updateStoreStatus', 'getCoachClassViewData', 'getCoachScheduleViewData', 'distributeAsset', 'createBooking',
'createPrivateBooking', 'cancelBooking', 'writeOffBooking', 'createCoachSchedule', 'updateUserRole', 'updateUserStatus',
'deleteUser', 'restoreUser', 'updateUserProfile', 'updatePackageStatus', 'updatePackageValidity',
]
const api = {
bootstrapCollections: rpc('bootstrap'),
clearPendingReads: () => pendingReads.clear(),
}
actions.forEach((name) => { api[name] = rpc(name) })
module.exports = api
