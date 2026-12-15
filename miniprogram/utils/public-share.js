function encodeQuery(params) {
  return Object.entries(params || {})
    .filter(([, value]) => value)
    .map(([key, value]) => key + '=' + encodeURIComponent(value))
    .join('&')
}

function withPublicShare(definition, { path, getCard, getPreview }) {
  return {
    ...definition,
    onLoad(options = {}) {
      if (definition.onLoad) definition.onLoad.call(this, options)
      const entry = wx.getEnterOptionsSync && wx.getEnterOptionsSync()
      if (entry && entry.scene === 1154) {
        this.setData({ sharePreview: getPreview(options, this.data) })
      } else if (wx.showShareMenu) {
        wx.showShareMenu({ menus: ['shareAppMessage', 'shareTimeline'] })
      }
    },
    onShow(...args) {
      if (!this.data.sharePreview) return definition.onShow.apply(this, args)
    },
    syncPageData(...args) {
      if (!this.data.sharePreview) return definition.syncPageData.apply(this, args)
    },
    onShareAppMessage() {
      const { title, imageUrl, params } = getCard(this.data)
      const query = encodeQuery(params)
      return { title, imageUrl, path: query ? path + '?' + query : path }
    },
    onShareTimeline() {
      const { title, imageUrl, params, previewParams } = getCard(this.data)
      return { title, imageUrl, query: encodeQuery({ ...params, ...previewParams }) }
    },
  }
}

module.exports = withPublicShare
