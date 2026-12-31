const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const vm = require('node:vm')
const { execFileSync } = require('node:child_process')
const { fixtures, pageNames } = require('../../tools/preview-miniprogram')
const text = require('../../miniprogram/utils/i18n-text')
const root = path.resolve(__dirname, '../..')
const wcc = process.env.WCC_PATH || 'D:/soft/微信web开发者工具/resources/app.asar.unpacked/node_modules/wcc-exec/wcc.exe'
const languages = ['zh', 'en', 'fr', 'th', 'de', 'ja', 'hi']

function compiledRuntime(files, cwd) {
  const source = execFileSync(wcc, files, { cwd, encoding: 'utf8', maxBuffer: 20 * 1024 * 1024 })
  const errors = []
  const context = vm.createContext({ window: {}, console: { log: (...args) => errors.push(args.join(' ')), warn: (...args) => errors.push(args.join(' ')) } })
  vm.runInContext(source, context)
  return { context, errors }
}
function contents(node) {
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  return (node.children || []).map(contents).join('')
}

test('微信原生 WXS 运行时完整显示七种语言的静态文本、参数、状态和选择项', { skip: !fs.existsSync(wcc) }, () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'one-i18n-native-'))
  try {
    fs.copyFileSync(path.join(root, 'miniprogram/utils/i18n.wxs'), path.join(folder, 'i18n.wxs'))
    fs.writeFileSync(path.join(folder, 'fixture.wxml'), '<wxs module="i18n" src="./i18n.wxs" /><view wx:for="{{cases}}" wx:key="source">{{i18n.f(item.source, item.values, language)}}</view><view>{{i18n.t(status, language)}}</view><view wx:for="{{i18n.list(options, \'label\', language)}}" wx:key="value">{{item.label}}</view>')
    const { context, errors } = compiledRuntime(['fixture.wxml', 'i18n.wxs'], folder)
    const render = context.$gwx('fixture.wxml')
    const sources = JSON.parse(fs.readFileSync(path.join(root, 'miniprogram/locales/zh-ui.json'), 'utf8')).concat(fs.readFileSync(path.join(root,'miniprogram/locales/points-mall.tsv'),'utf8').trim().split(/\r?\n/).map(row=>row.split('|')[0]))
    for (const language of languages) {
      // 创建数据于编译器同一上下文，模拟小程序的数据桥接。
      context.input = JSON.stringify({ language, cases: sources.map(source => ({ source, values: [19, '陈客户', '测试课程', '门店原名'] })), status: '已预约', options: [{ label: '现金', value: 'cash' }, { label: '微信', value: 'wechat' }] })
      const data = vm.runInContext('JSON.parse(input)', context)
      const tree = render(data, {})
      const expected = sources.map(source => text.format(source, [19, '陈客户', '测试课程', '门店原名'], language)).join('') + text.translate('已预约', language) + text.translate('现金', language) + text.translate('微信', language)
      assert.equal(contents(tree), expected, language)
      assert.deepEqual(errors, [], '微信原生渲染不应吞掉翻译异常')
    }
  } finally {
    for (const file of ['fixture.wxml', 'i18n.wxs']) fs.unlinkSync(path.join(folder, file))
    fs.rmdirSync(folder)
  }
})

test('门店实景图片编辑操作及失败原因在六种外语中有完整译文', () => {
  const rows = fs.readFileSync(path.join(root, 'miniprogram/locales/store-gallery.tsv'), 'utf8').trim().split(/\r?\n/)
  for (const row of rows) {
    const [source, ...translations] = row.split('|')
    assert.equal(translations.length, 6)
    for (const [index, language] of languages.slice(1).entries()) assert.equal(text.translate(source, language), translations[index], source + ' ' + language)
  }
  const wxml = fs.readFileSync(path.join(root, 'miniprogram/pages/admin/stores/index.wxml'), 'utf8')
  for (const match of wxml.matchAll(/i18n\.(?:f|t)\('([^']+)'/g)) for (const language of languages.slice(1)) {
    assert.notEqual(text.translate(match[1], language), match[1], match[1] + ' ' + language)
  }
})

test('门店详情、定位响应和编辑提示均有六种外语译文', () => {
  for (const row of fs.readFileSync(path.join(root, 'miniprogram/locales/store-details.tsv'), 'utf8').trim().split(/\r?\n/)) {
    const [source, ...translations] = row.split('|'); assert.equal(translations.length, 6)
    for (const [index, language] of languages.slice(1).entries()) assert.equal(text.translate(source, language), translations[index], source + ' ' + language)
  }
  for (const file of ['miniprogram/pages/home/index.wxml', 'miniprogram/pages/admin/stores/index.wxml']) {
    const source = fs.readFileSync(path.join(root, file), 'utf8')
    for (const match of source.matchAll(/i18n\.(?:f|t)\('([^']+)'/g)) for (const language of languages.slice(1)) assert.notEqual(text.translate(match[1], language), match[1], match[1] + ' ' + language)
  }
})

test('所有页面的实际微信编译渲染在七种语言及表单状态下不发生文字渲染异常', { skip: !fs.existsSync(wcc) }, () => {
  const files = pageNames.map(page => 'miniprogram/pages/' + page + '/index.wxml')
  files.push('miniprogram/utils/i18n.wxs', 'miniprogram/templates/share-preview.wxml')
  const { context, errors } = compiledRuntime(files, root)
  for (const page of pageNames) for (const language of languages) for (const query of ['tab=records','tab=rule','editing=1','photos=1','editing=1&photos=1','editing=1&state=upload-error','editing=1&state=uploading','mixed=1', '', 'popup=1&expanded=1&invite=form', 'state=guest', 'popup=assets', 'mode=records', 'mode=records&popup=1', 'state=cancelled', 'mode=report', 'mode=report&state=empty', 'type=private&coach=coach&unlimited=1', 'type=private&state=pending', 'popup=1&unlimited=1&step=3', 'section=intro', 'section=photos&photos=1', 'type=private&many=1&expanded=1', 'popup=gallery', 'popup=gallery&state=empty', 'popup=gallery&state=error', 'popup=stores&distance=1', 'popup=stores&state=denied', 'popup=store-detail&distance=1', 'popup=store-detail&state=missing']) {
    const data = fixtures(page, new URLSearchParams(query))
    data.language = language
    context.input = JSON.stringify(data)
    const nativeData = vm.runInContext('JSON.parse(input)', context)
    const tree = context.$gwx('miniprogram/pages/' + page + '/index.wxml')(nativeData, {})
    assert.ok(contents(tree).length > 0, page + ' ' + language)
    assert.deepEqual(errors, [], page + ' ' + language + ' ' + query)
  }
})

test('分享单页用微信原生模板展示公开预览', { skip: !fs.existsSync(wcc) }, () => {
  const pages = ['home', 'booking', 'coach'].map(page => 'miniprogram/pages/' + page + '/index.wxml')
  const { context, errors } = compiledRuntime([...pages, 'miniprogram/templates/share-preview.wxml', 'miniprogram/utils/i18n.wxs'], root)
  context.input = JSON.stringify({
    language: 'zh',
    sharePreview: { title: '分享卡片标题', description: '公开预览内容', imageUrl: '/images/gym-interior-1.jpg' },
  })
  const data = vm.runInContext('JSON.parse(input)', context)
  for (const page of pages) assert.equal(contents(context.$gwx(page)(data, {})), '分享卡片标题公开预览内容', page)
  assert.deepEqual(errors, [])
})

test('预约大厅原生模板按身份展示预约或名单核销操作', { skip: !fs.existsSync(wcc) }, () => {
  const page = 'miniprogram/pages/booking/index.wxml'
  const { context, errors } = compiledRuntime([page, 'miniprogram/templates/share-preview.wxml', 'miniprogram/utils/i18n.wxs'], root)
  const render = context.$gwx(page)
  for (const role of ['client', 'coach', 'admin']) {
    const query = new URLSearchParams(role === 'client' ? 'type=group' : 'type=private')
    const data = fixtures('booking', query)
    data.language = 'zh'
    data.runtime.role = role
    data.runtime.isStaff = role !== 'client'
    data.runtime.currentStore.name = '筛选门店'
    data.pageData.schedules = [{ id: 'class', title: '今日训练测试', pendingCount: 3 }]
    context.input = JSON.stringify(data)
    const result = contents(render(vm.runInContext('JSON.parse(input)', context), {}))
    assert.equal(result.includes('课程表'), role !== 'client')
    assert.equal(result.includes('我的待上课程'), role !== 'client')
    assert.match(result, /今日训练测试/)
    if (role === 'client') {
      assert.match(result, /预约训练/)
      assert.doesNotMatch(result, /名单与核销/)
    } else {
      assert.match(result, /待核销 3/)
      assert.match(result, /名单与核销/)
      assert.doesNotMatch(result, /选择预约教练/)
    }
    assert.ok(result.includes('筛选门店'))
    assert.equal(result.includes('修改排课'), role !== 'client')
  }
  assert.deepEqual(errors, [])
})

test('报表页面、后台提示和导出表头在六种外语中都有译文', () => {
  const sources = ['miniprogram/pages/admin/reports/index.wxml', 'miniprogram/pages/admin/reports/index.js', 'cloudfunctions/businessCore/reports.js', 'miniprogram/utils/report-export.js'].map(file => fs.readFileSync(path.join(root, file), 'utf8')).join('\n')
  for (const match of sources.matchAll(/'([^'\n]*[\u4e00-\u9fff][^'\n]*)'/g)) {
    if (match[1].includes(" + ")) continue
    for (const language of languages.slice(1)) assert.notEqual(text.translate(match[1], language), match[1], language + ': ' + match[1])
  }
})

test('上传隐私授权组件在微信原生编译器中以七种语言完整显示', { skip: !fs.existsSync(wcc) }, () => {
  const files = ['miniprogram/components/media-privacy/index.wxml', 'miniprogram/utils/i18n.wxs']
  const { context, errors } = compiledRuntime(files, root)
  for (const language of languages) {
    context.input = JSON.stringify({ visible: true, contractName: '用户隐私保护协议', language })
    const tree = context.$gwx(files[0])(vm.runInContext('JSON.parse(input)', context), {})
    assert.ok(contents(tree).includes(text.translate('选择照片前，请阅读并同意隐私保护协议。', language)))
    assert.ok(contents(tree).includes(text.translate('同意并继续', language)))
    assert.deepEqual(errors, [])
  }
})

test('首屏等待仅显示局部骨架，已有内容及错误状态不显示骨架', { skip: !fs.existsSync(wcc) }, () => {
  const names = ['home', 'booking', 'bookings', 'profile', 'workspace']
  const files = names.map(name => 'miniprogram/pages/' + name + '/index.wxml')
  const { context, errors } = compiledRuntime([...files, 'miniprogram/templates/share-preview.wxml', 'miniprogram/utils/i18n.wxs'], root)
  for (const [i, name] of names.entries()) {
    const render = context.$gwx(files[i])
    const data = fixtures(name, new URLSearchParams(''))
    data.runtime = { ...data.runtime, isAuthenticated: true }
    Object.assign(data, { pageBusy: true, pageError: '', hasPermission: true, records: [], bookingReady: false, workspaceReady: false, profileReady: false })
    data.pageData = { ...data.pageData, packages: [], schedules: [], todayClasses: [], myBookings: [] }
    function tree() {
      context.input = JSON.stringify(data)
      return render(vm.runInContext('JSON.parse(input)', context), {})
    }
    const loading = tree()
    assert.match(JSON.stringify(loading), /loading-shape/, name)
    assert.doesNotMatch(contents(loading), /这一天还没有安排训练|今天还没有安排训练|登录后解锁全部功能/)
    Object.assign(data, { bookingReady: true, workspaceReady: true, profileReady: true, records: [{ id: 'loaded' }] })
    data.pageData.packages = [{ id: 'loaded' }]
    assert.doesNotMatch(JSON.stringify(tree()), /loading-shape/, name)
    data.pageError = '加载失败'
    data.pageBusy = false
    assert.doesNotMatch(JSON.stringify(tree()), /loading-shape/, name)
  }
  assert.deepEqual(errors, [])
})

test('独立业绩页原生模板展示教练与管理员本人业绩和每日明细，普通会员不可见', { skip: !fs.existsSync(wcc) }, () => {
  const page = 'miniprogram/pages/workspace/performance/index.wxml'
  const { context, errors } = compiledRuntime([page, 'miniprogram/utils/i18n.wxs'], root)
  const data = fixtures('workspace/performance', new URLSearchParams('expanded=1'))
  const render = context.$gwx(page)
  function read() {
    context.input = JSON.stringify(data)
    return contents(render(vm.runInContext('JSON.parse(input)', context), {}))
  }
  for (const language of languages) {
    data.language = language
    const content = read()
    assert.ok(content.includes(text.translate('我的业绩', language)))
    for (const label of ['团课', '私教']) assert.ok(content.includes(text.translate(label, language)))
    assert.ok(content.includes('¥4650.00') && content.includes('¥4000.00'))
    assert.ok(content.includes('¥8650.00') && content.includes('¥980.00'))
  }
  data.runtime = { ...data.runtime, role: 'admin', isCoach: false }
  assert.ok(read().includes('¥8650.00'))
  data.performanceYear = '2025'
  data.performance.months = [{ month: '2025-02', taught: 1, checkins: 2, incomeText: '880.99' }]
  for (const language of languages) {
    data.language = language
    const content = read()
    assert.ok(content.includes(text.translate('每月业绩', language)))
    assert.ok(content.includes('2025-02') && content.includes('¥880.99') && !content.includes('¥980.00'))
  }
  data.hasPermission = false
  data.runtime = { ...data.runtime, role: 'client', isStaff: false }
  assert.ok(!read().includes('¥8650.00'))
  assert.deepEqual(errors, [])
})

test('个人页按角色收起会员服务，业绩统一由工作台进入', { skip: !fs.existsSync(wcc) }, () => {
  const page = 'miniprogram/pages/profile/index.wxml'
  const { context, errors } = compiledRuntime([page, 'miniprogram/utils/i18n.wxs'], root)
  const render = context.$gwx(page)
  for (const role of ['client', 'admin', 'coach']) {
    const data = fixtures('profile', new URLSearchParams('role=' + role))
    data.language = 'zh'
    context.input = JSON.stringify(data)
    const tree = render(vm.runInContext('JSON.parse(input)', context), {})
    assert.ok(!contents(tree).includes('我的业绩'))
    assert.equal(contents(tree).includes('会员服务'), role !== 'client')
    assert.equal(contents(tree).includes('我的训练权益'), role === 'client')
    assert.equal(contents(tree).includes('我的教练资料'), role === 'coach')
    data.memberExpanded = true
    context.input = JSON.stringify(data)
    assert.ok(contents(render(vm.runInContext('JSON.parse(input)', context), {})).includes('我的训练权益'))
  }
  assert.deepEqual(errors, [])
})

test('工作台只显示业绩摘要，管理员看板无重复工作台入口', { skip: !fs.existsSync(wcc) }, () => {
  const pages = ['workspace', 'admin'].map(name => 'miniprogram/pages/' + name + '/index.wxml')
  const { context, errors } = compiledRuntime([...pages, 'miniprogram/utils/i18n.wxs'], root)
  for (const [index, name] of ['workspace', 'admin'].entries()) {
    const data = fixtures(name, new URLSearchParams('role=admin'))
    data.language = 'zh'
    context.input = JSON.stringify(data)
    const tree = context.$gwx(pages[index])(vm.runInContext('JSON.parse(input)', context), {})
    const content = contents(tree)
    if (name === 'workspace') {
      assert.ok(JSON.stringify(tree).includes('/pages/workspace/performance/index'))
      assert.ok(content.includes('¥8650.00') && !content.includes('每日明细'))
      for (const label of ['排期管理', '权益派发', '人工核销']) assert.ok(content.includes(label))
      assert.ok(!content.includes('到场核销'))
    } else assert.ok(!content.includes('训练运营') && content.includes('权益派发记录'))
  }
  assert.deepEqual(errors, [])
})

test('教练编辑页五个文字字段均自动增高并显示对应字数上限', { skip: !fs.existsSync(wcc) }, () => {
  const page = 'miniprogram/pages/coach/edit/index.wxml'
  const { context, errors } = compiledRuntime([page, 'miniprogram/utils/i18n.wxs'], root)
  const render = context.$gwx(page)
  const fields = {}
  function collect(node, output) {
    if (node.tag === 'wx-textarea') {
      const attr = node.attr
      assert.equal(attr.autoHeight, true)
      fields[attr['data-field']] = Number(attr.maxlength)
      assert.ok(output.includes(attr.value.length + ' / ' + attr.maxlength))
    }
    for (const child of node.children || []) collect(child, output)
  }
  for (const section of ['basic', 'intro']) {
    const data = fixtures('coach/edit', new URLSearchParams('section=' + section))
    context.input = JSON.stringify(data)
    const tree = render(vm.runInContext('JSON.parse(input)', context), {})
    collect(tree, contents(tree))
  }
  assert.deepEqual(fields, { title: 600, levelLabel: 600, specialties: 5000, bio: 20000, honors: 21000 })
  assert.deepEqual(errors, [])
})
