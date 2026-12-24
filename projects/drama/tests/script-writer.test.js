import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { createServer } from 'node:http'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { JSDOM } from 'jsdom'
import { createProjectHttpHandler } from '../src/harness_server/project_routes.js'
import { createScriptWriter, parseScript } from '../src/library/script_writer.js'
import { mount } from '../src/client/workbench.js'

const poll = async check => { for (let n = 0; n < 300 && !check(); n++) await new Promise(r => setTimeout(r, 10)); assert.ok(check()) }
const headers = { 'Content-Type': 'application/json', 'X-Drama-Request': '1' }

async function serve(t, complete) {
  const root = await mkdtemp(join(tmpdir(), 'drama-writer-')), created = []
  const tool = Object.assign(new EventEmitter(), { root, listProjects: async () => [], snapshot: async () => ({ project: null }),
    create: async (input, context) => { created.push({ input, context }); if (created.length === 1 && tool.failFirst) throw new Error('工作区不可用'); return { session_id: 'next' } } })
  const handler = createProjectHttpHandler(tool, { authorize: () => null, models: { complete } }), server = createServer(handler)
  await new Promise(r => server.listen(0, '127.0.0.1', r))
  t.after(async () => { server.closeAllConnections(); await new Promise(r => server.close(r)); await handler.dispose(); await rm(root, { recursive: true, force: true }) })
  return { tool, created, base: `http://127.0.0.1:${server.address().port}` }
}

test('标题行与正文分离，兼容书名号、代码块和缺少标题', () => {
  assert.deepEqual(parseScript('标题：《雨夜》\n\n人物\n甲：你好'), { title: '雨夜', body: '人物\n甲：你好' })
  assert.deepEqual(parseScript('```\n**剧名：雨夜**\n正文\n```'), { title: '雨夜', body: '正文' })
  assert.deepEqual(parseScript('第1集 开端\n正文'), { title: '', body: '第1集 开端\n正文' })
})

test('创作接口：校验输入与请求标识，返回结果、失败原因，停止会中断模型请求', async t => {
  const seen = []
  let behave = async () => '标题：雨夜\n第1集 开端\n甲：你好'
  const { base } = await serve(t, options => { seen.push(options); return behave(options) })
  const url = `${base}/api/drama/library/script-drafts`
  const post = (body, extra = headers) => fetch(url, { method: 'POST', headers: extra, body: JSON.stringify(body) })
  const read = async id => (await (await fetch(`${url}/${id}`)).json()).draft
  const settle = async id => { let draft; do { draft = await read(id); await new Promise(r => setTimeout(r, 5)) } while (draft.status === 'running'); return draft }
  assert.equal((await post({ requirement: '悬疑' }, {})).status, 403)
  assert.equal((await post({ requirement: '  ' })).status, 422)
  assert.equal((await post({ requirement: '悬疑', episode_minutes: 99 })).status, 422)
  assert.equal(seen.length, 0)
  const started = await post({ requirement: '悬疑短剧', episode_minutes: 2 })
  assert.equal(started.status, 202)
  const { draft } = await started.json()
  assert.deepEqual(await settle(draft.id), { id: draft.id, status: 'completed', title: '雨夜', body: '第1集 开端\n甲：你好', error: '' })
  assert.match(seen[0].messages[0].content, /约2分钟/)
  assert.equal(seen[0].messages[1].content, '悬疑短剧')
  behave = async () => { throw new Error('请先登录') }
  const failed = (await (await post({ requirement: 'x' })).json()).draft
  assert.match((await settle(failed.id)).error, /请先登录/)
  behave = ({ signal }) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)))
  const stopping = (await (await post({ requirement: 'x' })).json()).draft
  assert.equal((await fetch(`${url}/${stopping.id}`, { method: 'DELETE', headers })).status, 200)
  assert.equal(seen.at(-1).signal.aborted, true)
  assert.equal((await read(stopping.id)).status, 'cancelled')
  assert.equal((await fetch(`${url}/unknown`)).status, 404)
})

test('关闭服务时中断未完成的创作', async () => {
  let signal
  const writer = createScriptWriter({ record: async () => {}, models: { complete: options => { signal = options.signal; return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason))) } } })
  writer.start({ requirement: 'x' })
  await writer.dispose()
  assert.equal(signal.aborted, true)
})

test('创建弹窗进入创作页，生成后可修改，保存进素材库并创建短剧；创建失败重试不重复入库', async t => {
  let release
  const { base, tool, created } = await serve(t, () => new Promise(resolve => { release = resolve }))
  tool.failFirst = true
  const dom = new JSDOM('<main></main>'), previous = globalThis.document, root = dom.window.document.querySelector('main'), switched = []
  globalThis.document = dom.window.document
  Object.defineProperty(dom.window.document, 'visibilityState', { get: () => 'visible' })
  dom.window.HTMLDialogElement.prototype.show = function () { this.open = true }
  dom.window.HTMLDialogElement.prototype.close = function () { this.open = false; this.dispatchEvent(new dom.window.Event('close')) }
  let stream
  class Events { constructor() { stream = this } close() {} }
  const ui = mount(root, { getSessionId: () => 'a', Events, selectSession: id => switched.push(id), fetcher: (path, options) => fetch(base + path, options) })
  t.after(() => { ui.dispose(); globalThis.document = previous; dom.window.close() })
  await ui.refresh()
  const $ = selector => root.querySelector(selector), type = (selector, value) => { $(selector).value = value; $(selector).oninput() }
  $('header .create-project').click()
  $('#aspect').value = '9:16'; $('#title').value = '暂定名'
  $('.script-write').click()
  assert.equal($('#create-project'), null)
  assert.equal($('#script-writer-aspect_ratio').value, '9:16')
  assert.equal($('.script-generate').disabled, true)
  type('#script-writer-requirement', '悬疑短剧')
  // 实时更新刷新面板时不丢输入。
  stream.onmessage({ data: '{"type":"updated"}' }); await new Promise(r => setTimeout(r, 30))
  assert.equal($('#script-writer-requirement').value, '悬疑短剧')
  $('.script-generate').click()
  await poll(() => release && !$('.script-stop').hidden)
  // 创作中离开再回来，继续等同一个结果。
  $('.library').click(); await poll(() => $('.library-toolbar'))
  $('.library-heading .back').click()
  assert.equal($('.script-stop').hidden, false)
  release('标题：雨夜/归人\n第1集\n甲：你好')
  await poll(() => !$('.script-writer-result').hidden)
  assert.equal($('#script-writer-title').value, '雨夜/归人')
  type('#script-writer-body', '第1集\n甲：改过的对白')
  $('.script-save').click()
  await poll(() => /创建短剧失败：工作区不可用/.test($('.script-writer .error')?.textContent))
  $('.script-save').click()
  await poll(() => switched.length)
  assert.deepEqual(switched, ['next'])
  const { assets } = await (await fetch(`${base}/api/drama/library`)).json()
  assert.deepEqual(assets.map(row => row.originalName), ['雨夜_归人.txt'])
  assert.equal((await (await fetch(`${base}/api/drama/library/scripts/${assets[0].id}`)).json()).body, '第1集\n甲：改过的对白')
  assert.equal(created.length, 2)
  assert.equal(created[0].context.requestId, created[1].context.requestId)
  assert.deepEqual(created[1].input, { name: '雨夜/归人', creation_mode: '剧本', aspect_ratio: '9:16', episode_minutes: 3, original_script_filename: '雨夜_归人.txt', original_script: '第1集\n甲：改过的对白' })
})
