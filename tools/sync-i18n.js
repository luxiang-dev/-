const fs = require('node:fs')
const path = require('node:path')
const root = path.resolve(__dirname, '..')
const mini = path.join(root, 'miniprogram')
const sources = JSON.parse(fs.readFileSync(path.join(mini, 'locales/zh-ui.json'), 'utf8'))
const catalog = {}
function add(source, values) {
  if (values.length !== 6 || values.some(value => !value)) throw new Error('Incomplete translation: ' + source)
  catalog[source] = values
}
const rows = fs.readFileSync(path.join(mini, 'locales/ui-translations.tsv'), 'utf8').trimEnd().split(/\r?\n/)
for (const row of rows) { const [id, ...values] = row.split('|'); add(sources[Number(id)], values) }
for (const source of sources) if (!catalog[source]) throw new Error('Missing UI translation: ' + source)
for (const row of ['messages.tsv', 'adjustments.tsv', 'reports.tsv', 'private-unlimited.tsv', 'coach-profile.tsv', 'store-gallery.tsv', 'store-details.tsv', 'booking-records.tsv', 'booking-safety.tsv', 'points-mall.tsv'].flatMap(file => fs.readFileSync(path.join(mini, 'locales', file), 'utf8').trimEnd().split(/\r?\n/))) {
  if (!row) continue
  const [source, ...values] = row.split('|'); add(source, values)
}
for (const [source, [template, params = []]] of Object.entries(require('../miniprogram/locales/feedback-aliases'))) {
  if (catalog[source]) continue
  if (!catalog[template]) throw new Error('Missing alias template: ' + template)
  add(source, catalog[template].map((value, language) => {
    for (let i = 0; i < params.length; i++) {
      if (!catalog[params[i]]) throw new Error('Missing alias argument: ' + params[i])
      value = value.replaceAll('{' + i + '}', catalog[params[i]][language])
    }
    return value
  }))
}
const keys = Object.keys(catalog)
const patterns = keys.filter(key => /\{\d+\}/.test(key)).map(key => [
  keys.indexOf(key), key.split(/\{\d+\}/), [...key.matchAll(/\{(\d+)\}/g)].map(match => Number(match[1])),
])
const fragments = Object.keys(catalog).filter(key => key.length >= 2 && !/\{\d+\}/.test(key)).sort((a, b) => b.length - a.length)
// 按语言分块。每个引用由 ~、两位回溯距离和一位长度组成，禁止重叠复制。
const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'
const blockSize = 256
function pack(input) {
  if (input.includes('~')) throw new Error('Reserved translation marker ~')
  const positions = new Map()
  let output = ''
  for (let i = 0; i < input.length;) {
    const candidates = positions.get(input.slice(i, i + 3)) || []
    let length = 0, distance = 0
    for (let j = candidates.length - 1; j >= 0; j--) {
      const start = candidates[j]
      if (i - start > 4095) break
      let n = 0
      while (n < 63 && start + n < i && i + n < input.length && input[start + n] === input[i + n]) n++
      if (n > length) { length = n; distance = i - start }
    }
    if (length >= 3 && Buffer.byteLength(input.slice(i, i + length)) > 4) {
      output += '~' + alphabet[distance >> 6] + alphabet[distance % 64] + alphabet[length]
    } else {
      output += input[i]
      length = 1
    }
    for (const end = i + length; i < end; i++) {
      const prefix = input.slice(i, i + 3)
      if (!positions.has(prefix)) positions.set(prefix, [])
      positions.get(prefix).push(i)
    }
  }
  return output
}
const blocks = []
for (let i = 0; i < keys.length; i += blockSize) {
  for (let lang = 0; lang < 6; lang++) {
    const phrases = keys.slice(i, i + blockSize).map(key => catalog[key][lang])
    if (phrases.some(value => value.includes('|'))) throw new Error('Reserved translation separator')
    blocks.push(pack(phrases.join('|')))
  }
}
const ids = Object.fromEntries(keys.map((key, i) => [key, i + 1]))
let body = `var catalog = ${JSON.stringify(ids)};
var blocks = ${JSON.stringify(blocks)};
var alphabet = '${alphabet}';
var decoded = {};
var indexes = { en: 0, fr: 1, th: 2, de: 3, ja: 4, hi: 5 };
var patterns = ${JSON.stringify(patterns.map(([i, parts, slots]) => [keys[i], parts, slots]))};
var fragments = ${JSON.stringify(fragments)};
function unpack(input) {
  var chunks = input.split('~');
  var output = chunks[0];
  for (var i = 1; i < chunks.length; i++) {
    var chunk = chunks[i];
    var distance = alphabet.indexOf(chunk.charAt(0)) * 64 + alphabet.indexOf(chunk.charAt(1));
    var start = output.length - distance;
    output = output + output.slice(start, start + alphabet.indexOf(chunk.charAt(2))) + chunk.slice(3);
  }
  return output.split('|');
}
function exact(text, language) {
  var id = catalog[text] - 1;
  if (!(id >= 0)) return text;
  var offset = id % ${blockSize};
  var block = (id - offset) / ${blockSize} * 6 + indexes[language];
  if (!decoded[block]) decoded[block] = unpack(blocks[block]);
  return decoded[block][offset];
}
function format(text, values, language) {
  var result = language === 'zh' || indexes[language] === undefined ? text : exact(text, language);
  for (var i = 0; i < values.length; i++) result = result.split('{' + i + '}').join(values[i] === undefined || values[i] === null ? '' : '' + values[i]);
  return result;
}
function translate(value, language) {
  var text = value === undefined || value === null ? '' : '' + value;
  if (language === 'zh' || indexes[language] === undefined || !text) return text;
  if (catalog[text]) return exact(text, language);
  // 模板中的参数始终保持原文，避免翻译客户、门店和课程名称。
  for (var p = 0; p < patterns.length; p++) {
    var pattern = patterns[p]; var parts = pattern[1]; var slots = pattern[2];
    if (text.indexOf(parts[0]) !== 0) continue;
    var pos = parts[0].length; var params = []; var valid = true;
    for (var n = 1; n < parts.length; n++) {
      var end = parts[n] ? text.indexOf(parts[n], pos) : text.length;
      if (end < pos) { valid = false; break; }
      params[slots[n - 1]] = text.slice(pos, end); pos = end + parts[n].length;
    }
    if (valid && pos === text.length) return format(pattern[0], params, language);
  }
  // 弹窗等复合提示保留姓名和日期，只翻译已知的提示片段。
  var output = ''; var remaining = text;
  while (remaining) {
    var found = ''; var at = remaining.length;
    for (var f = 0; f < fragments.length; f++) {
      var offset = remaining.indexOf(fragments[f]);
      if (offset >= 0 && offset < at) { found = fragments[f]; at = offset; }
    }
    if (!found) { output += remaining; break; }
    output += remaining.slice(0, at) + exact(found, language); remaining = remaining.slice(at + found.length);
  }
  return output;
}
function list(values, field, language) {
  var output = [];
  for (var i = 0; i < (values || []).length; i++) {
    if (!field) output.push(translate(values[i], language));
    else { var item = { value: values[i].value, id: values[i].id, code: values[i].code }; item[field] = translate(values[i][field], language); output.push(item); }
  }
  return output;
}
`
body = body.split('\n').map(line => line.trim()).filter(line => !line.startsWith('//')).join('\n')
// 在覆盖生成文件前逐条验证解压结果，包括动态提示和别名。
const runtime = {}
require('node:vm').runInNewContext(body, runtime)
for (const key of keys) for (const [lang, index] of Object.entries(runtime.indexes)) {
  if (runtime.exact(key, lang) !== catalog[key][index]) throw new Error('Translation mismatch: ' + key + ' ' + lang)
}
fs.writeFileSync(path.join(mini, 'utils/i18n-text.js'), '// Generated by tools/sync-i18n.js\n' + body + '\nmodule.exports = { translate: translate, format: format, list: list };\n')
fs.writeFileSync(path.join(mini, 'utils/i18n.wxs'), '// Generated by tools/sync-i18n.js\n' + body + '\nmodule.exports = { t: translate, f: format, list: list };\n')
console.log('Synced ' + Object.keys(catalog).length + ' phrases in 7 languages')
