const businessApi = require('./business-api')
const { previewImage, showFeedback } = require('./interaction')
const call = (api, options) => new Promise((resolve, reject) => api(Object.assign({}, options, { success: resolve, fail: reject })))
const cancelled = error => /cancel|取消/i.test(String(error && (error.errMsg || error.message) || ''))
async function sameUser(userId) {
const runtime = await getApp().getRuntimeSnapshotAsync({ force: true })
if (!runtime.isAuthenticated || runtime.userProfile.id !== userId) throw new Error('登录状态已变化，请重新操作')
return runtime
}
async function choosePhotos(count = 1) {
if (wx.getPrivacySetting) {
let settings
try { settings = await call(options => wx.getPrivacySetting(options), {}) } catch (_) { throw new Error('隐私授权状态无法确认，请稍后重试') }
if (settings.needAuthorization) {
const pages = getCurrentPages(), page = pages[pages.length - 1]
const privacy = page && page.selectComponent && page.selectComponent('#mediaPrivacy')
if (!privacy) throw new Error('隐私授权未完成，请重试')
try { await privacy.authorize(settings) } catch (error) { if (cancelled(error)) return []; throw error }
}
}
try {
if (wx.chooseMedia) {
const result = await call(options => wx.chooseMedia(options), { count, mediaType: ['image'], sourceType: ['album', 'camera'], sizeType: ['compressed'] })
return result.tempFiles.map(file => file.tempFilePath)
}
const result = await call(options => wx.chooseImage(options), { count, sourceType: ['album', 'camera'], sizeType: ['compressed'] })
return result.tempFilePaths
} catch (error) {
if (cancelled(error)) return []
throw new Error('无法选择照片，请在微信设置中允许访问相册或相机')
}
}
// 上传小图失败时仍可使用大图。小图与原图共享随机文件名，便于服务端验证归属。
async function uploadThumbnail(src, info, size, cloudPath) {
const scale = 420 / Math.max(info.width, info.height)
if (!wx.compressImage || !(scale < 1) || size < 32768) return ''
try {
const result = await call(o => wx.compressImage(o), {
src, quality: 65, compressedWidth: Math.max(1, Math.round(info.width * scale)),
compressedHeight: Math.max(1, Math.round(info.height * scale)),
})
const filePath = result.tempFilePath
const file = await call(o => wx.getFileSystemManager().getFileInfo(o), { filePath })
if (!(file.size > 0 && file.size < size && file.size <= 160 * 1024)) return ''
const upload = await wx.cloud.uploadFile({ cloudPath: cloudPath.replace(/\.[^.]+$/, '_thumb.jpg'), filePath })
return upload.fileID || ''
} catch (_) { return '' }
}
async function uploadPhoto(filePath, userId, kind = 'photo') {
await sameUser(userId)
let info
try { info = await call(options => wx.getImageInfo(options), { src: filePath }) } catch (_) { throw new Error('无法读取照片，请重新选择图片') }
const extension = { jpeg: 'jpg', jpg: 'jpg', png: 'png', webp: 'webp' }[String(info.type).toLowerCase()]
if (!extension) throw new Error('请上传 JPG、PNG 或 WebP 图片')
let uploadPath = filePath
if (wx.compressImage) {
const scale = Math.min(1, (kind === 'avatar' ? 800 : 1600) / Math.max(info.width, info.height))
try {
const compressed = await call(options => wx.compressImage(options), { src: filePath, quality: 70, compressedWidth: Math.max(1, Math.round(info.width * scale)), compressedHeight: Math.max(1, Math.round(info.height * scale)) })
uploadPath = compressed.tempFilePath
} catch (_) { /* 压缩不可用时，仅允许体积合格的原图。 */ }
}
const fs = wx.getFileSystemManager()
let size
try { size = (await call(options => fs.getFileInfo(options), { filePath: uploadPath })).size } catch (_) { throw new Error('无法读取照片，请重新选择图片') }
if (size > 2 * 1024 * 1024) throw new Error('照片压缩后仍超过2MB，请选择较小的图片')
const context = await businessApi.getMediaUploadData()
if (context.userId !== userId) throw new Error('登录状态已变化，请重新操作')
const filename = kind + '_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 12) + '.' + extension
try {
const result = await wx.cloud.uploadFile({ cloudPath: context.prefix + filename, filePath: uploadPath })
if (!result.fileID) throw new Error('empty upload')
const thumbUrl = kind === 'store' ? await uploadThumbnail(filePath, info, size, context.prefix + filename) : ''
return { fileId: result.fileID, version: context.avatarVersion, thumbUrl }
} catch (error) {
const message = String(error && (error.errMsg || error.message) || '')
if (/permission|denied|权限/i.test(message)) throw new Error('照片上传未获授权，请联系场馆检查图片上传权限')
throw new Error('照片上传失败，请检查网络后重试')
}
}
async function updateAvatar(userId) {
const paths = await choosePhotos(1)
if (!paths.length) return null
const upload = await uploadPhoto(paths[0], userId, 'avatar')
await sameUser(userId)
const result = await businessApi.updateUserAvatar({ avatarUrl: upload.fileId, version: upload.version })
await sameUser(userId)
getApp().applyCloudSession(result)
getApp().removeViewCacheByPrefix('booking:')
getApp().removeViewCacheByPrefix('profile:')
return result
}
// 临时链接仅在当前会话内短时复用，失败请求不会写入缓存。
let previewSession
const previews = new Map()
const pending = new Map()
const photos = new Map()
function localPreview(id, session) {
if (!id || !id.startsWith('cloud://') || !wx.cloud.downloadFile) return null
const cached = photos.get(id)
if (cached && cached.until > Date.now()) return cached.request
// 只下载用户点开的照片。临时文件由微信管理，不写入永久存储。
const request = Promise.resolve().then(() => wx.cloud.downloadFile({ fileID: id })).then(result => {
if (!result.tempFilePath) throw new Error('photo unavailable')
return result.tempFilePath
}).catch(() => {
if (session === previewSession && photos.get(id)?.request === request) photos.delete(id)
return null
})
photos.delete(id)
photos.set(id, { request, until: Date.now() + 300000 })
while (photos.size > 8) photos.delete(photos.keys().next().value)
return request
}
async function previewPhotos(urls, current) {
if (!urls || !urls.length) return
try {
const app = getApp()
const session = app.globalData.userProfile?.id + ':' + (app._authVersion || 0)
if (previewSession !== session) { previews.clear(); photos.clear(); pending.clear(); previewSession = session }
const local = localPreview(current, session)
const files = [...new Set(urls.filter(url => url.startsWith('cloud://')))]
const missing = files.filter(id => !(previews.get(id)?.until > Date.now()) && !pending.has(id))
if (missing.length) {
const request = wx.cloud.getTempFileURL({ fileList: missing }).then(result => {
if (session !== previewSession) return
for (const file of result.fileList || []) {
if (file.status !== 0 || !file.tempFileURL) continue
previews.set(file.fileID, { url: file.tempFileURL, until: Date.now() + 300000 })
while (previews.size > 64) previews.delete(previews.keys().next().value)
}
}).finally(() => {
for (const id of missing) if (pending.get(id) === request) pending.delete(id)
})
for (const id of missing) pending.set(id, request)
}
const [path] = await Promise.all([local, ...files.map(id => pending.get(id))])
if (session !== previewSession || session !== app.globalData.userProfile?.id + ':' + (app._authVersion || 0)) return
if (files.some(id => !previews.has(id) || previews.get(id).until <= Date.now())) throw new Error('photo unavailable')
const resolve = url => previews.get(url)?.url || url
const remote = () => previewImage({ urls: urls.map(resolve), current: resolve(current) })
if (!path) return remote()
previewImage({ urls: urls.map(url => url === current ? path : resolve(url)), current: path, fail(error) {
if (cancelled(error)) return
photos.delete(current)
if (session === previewSession) remote()
} })
} catch (_) { showFeedback({ title: '照片暂时无法打开，请检查网络后重试', icon: 'none' }) }
}
module.exports = { choosePhotos, uploadPhoto, updateAvatar, sameUser, cancelled, previewPhotos }
