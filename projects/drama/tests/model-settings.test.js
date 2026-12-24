import test from 'node:test'
import { EventEmitter } from 'node:events'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { JSDOM } from 'jsdom'
import { createModelSettings, modelOptions } from '../src/settings/model-settings.js'
import { renderModelSettings } from '../src/client/ui/settings-ui.js'
import { createProjectHttpHandler } from '../src/harness_server/project_routes.js'
import { createServer } from 'node:http'

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'drama-model-settings-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  return { root, models: createModelSettings(root) }
}

test('公共setting保存语言与四类模型，重开恢复；非法选择不覆盖已有配置', async t => {
  const { root, models } = await fixture(t)
  assert.equal((await models.read()).session.model, 'codex-gpt')
  assert.equal((await models.read()).text.model, 'qwen-local')
  await models.save({ text: { model: 'qwen3.5:27b' }, output_language: 'en' })
  const fresh = createModelSettings(root)
  assert.equal((await fresh.read()).text.model, 'qwen3.5:27b')
  assert.equal((await fresh.read()).output_language, 'en')
  const before = await readFile(join(root, 'models.json'), 'utf8')
  await assert.rejects(models.save({ image: { model: 'unknown' } }), /请选择有效模型/)
  await assert.rejects(models.save({ arbitrary: true }), /未知设置字段/)
  assert.equal(await readFile(join(root, 'models.json'), 'utf8'), before)
})

test('制作文本直接使用packages/http-client，根据当前设置发模型名及标准messages', async t => {
  const { models } = await fixture(t)
  let request
  const output = await models.complete({ messages: [{ role: 'user', content: '测试' }], fetchImpl: async (url, options) => {
    request = { url: String(url), body: JSON.parse(options.body) }
    return new Response(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: '成功' } }] }), { status: 200 })
  } })
  assert.equal(output, '成功')
  assert.equal(request.url, 'http://127.0.0.1:11435/v1/chat/completions')
  assert.equal(request.body.model, 'qwen-local')
  assert.deepEqual(request.body.messages, [{ role: 'user', content: '测试' }])
})

test('文本与主Agent模型均可选本地Claude，并可与GPT切换', async t => {
  const { root, models } = await fixture(t)
  assert.deepEqual(modelOptions.text.map(o => o.value), ['qwen-local', 'codex-gpt', 'claude-local', 'grok-local', 'qwen3.5:27b'])
  assert.deepEqual(modelOptions.session.map(o => o.value), ['codex-gpt', 'claude-local', 'grok-local', 'qwen-local'])
  assert.deepEqual(modelOptions.image.map(o => o.value), ['gpt-image', 'grok-image', 'krea2 turbo V2.5'])
  await models.save({ text: { model: 'claude-local' } })
  const fresh = createModelSettings(root)
  assert.equal((await fresh.read()).text.model, 'claude-local')
  let body
  await fresh.complete({ messages: [{ role: 'user', content: '测试' }], fetchImpl: async (_, options) => {
    body = JSON.parse(options.body)
    return new Response(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: '成功' } }] }), { status: 200 })
  } })
  assert.equal(body.model, 'claude-local')
  await models.save({ text: { model: 'codex-gpt' } })
  assert.equal((await createModelSettings(root).read()).text.model, 'codex-gpt')
})

test('视频默认Seedance，可切回MiniMax H3', async t => {
  const { models } = await fixture(t)
  assert.equal((await models.read()).video.model, 'doubao-seedance-2.5')
  const seen = [], fetchImpl = async url => {
    seen.push(new URL(url).pathname)
    return new Response(JSON.stringify({ status: 'succeeded', task_id: 'v1', url: 'https://cdn.example/a.mp4' }))
  }
  const send = () => models.generateVideo({ mode: 'text', prompt: '测试', duration: 5, aspectRatio: '9:16', fetchImpl })
  await send(); await models.save({ video: { model: 'MiniMax-H3' } }); await send()
  assert.deepEqual(seen, ['/v1/videos/seedance', '/v1/videos/generations'])
})

test('设置HTTP独立于短剧会话：鉴权、请求标识、保存与恢复', async t => {
  const { root } = await fixture(t)
  const handler = createProjectHttpHandler({ root }, { authorize: req => req.headers['x-test-user'] ? null : 401 })
  const server = createServer(handler)
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(async () => { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)) })
  const url = `http://127.0.0.1:${server.address().port}/api/drama/settings`
  assert.equal((await fetch(url)).status, 401)
  const get = async () => (await fetch(url, { headers: { 'X-Test-User': '1' } })).json()
  const result = await get()
  assert.deepEqual(Object.keys(result.modelOptions), ['session', 'text', 'image', 'video'])
  assert.equal((await fetch(url, { method: 'POST', headers: { 'X-Test-User': '1' }, body: '{}' })).status, 403)
  const saved = await fetch(url, { method: 'POST', headers: { 'X-Test-User': '1', 'X-Drama-Request': '1' }, body: JSON.stringify({ settings: { image: { model: 'krea2 turbo V2.5' } } }) })
  assert.equal(saved.status, 200)
  assert.equal((await get()).settings.image.model, 'krea2 turbo V2.5')
})

test('四类模型UI显示主Agent GPT，保存失败回退原选择', async t => {
  const { models } = await fixture(t)
  const dom = new JSDOM('<main></main>'), previous = globalThis.document
  globalThis.document = dom.window.document
  t.after(() => { globalThis.document = previous; dom.window.close() })
  const root = document.querySelector('main')
  renderModelSettings(root, { settings: await models.read(), modelOptions, titles: { session: '主 Agent' }, saveSettings: async () => { throw new Error('保存失败') } })
  assert.equal(root.querySelectorAll('select').length, 4)
  assert.equal(root.querySelector('[name=session]').getAttribute('aria-label'), '主 Agent')
  assert.equal(root.querySelector('[name=session]').selectedOptions[0].textContent, 'GPT')
  const text = root.querySelector('[name=text]'); text.value = 'qwen3.5:27b'
  await text.onchange()
  assert.equal(text.value, 'qwen-local')
  assert.match(root.textContent, /保存失败/)
})

test('会话与文本模型声明官方上下文窗口与单次输出上限', async () => {
  const { modelLimits } = await import('../src/settings/model-settings.js')
  for (const kind of ['session', 'text']) for (const option of modelOptions[kind]) {
    assert.ok(Number.isSafeInteger(option.contextWindow) && option.contextWindow > option.maxOutputTokens, option.value)
    assert.ok(Number.isSafeInteger(option.maxOutputTokens) && option.maxOutputTokens > 0, option.value)
  }
  assert.deepEqual(modelLimits('text', 'codex-gpt'), { contextWindow: 1_050_000, maxOutputTokens: 128_000 })
  assert.deepEqual(modelLimits('text', 'claude-local'), { contextWindow: 1_000_000, maxOutputTokens: 128_000 })
  assert.deepEqual(modelLimits('session', 'grok-local'), { contextWindow: 256_000, maxOutputTokens: 64_000 })
  assert.deepEqual(modelLimits('text', 'qwen3.5:27b'), { contextWindow: 262_144, maxOutputTokens: 65_536 })
  assert.deepEqual(modelLimits('text', 'qwen-local'), { contextWindow: 65_536, maxOutputTokens: 32_768 })
  assert.deepEqual(modelLimits('session', 'qwen-local'), { contextWindow: 65_536, maxOutputTokens: 32_768 })
  assert.equal(modelLimits('text', 'unknown'), null)
})

test('面板实时连接收到不带session_ids的记忆更新事件时不抛错，并按短剧归属转发', async t => {
  const { root } = await fixture(t), tool = Object.assign(new EventEmitter(), { root, sessionInProject: (_session, project) => project === 'p1' })
  const handler = createProjectHttpHandler(tool, { authorize: () => null }), server = createServer(handler)
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(async () => { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)) })
  const response = await fetch(`http://127.0.0.1:${server.address().port}/api/drama/events?session_id=s1`), reader = response.body.getReader()
  await reader.read()
  assert.doesNotThrow(() => { tool.emit('updated', { project_id: 'p2', memory_scope: 'project' }); tool.emit('updated', { project_id: 'p1', memory_scope: 'project' }) })
  const text = new TextDecoder().decode((await reader.read()).value)
  assert.match(text, /"project_id":"p1"/); assert.doesNotMatch(text, /p2/)
  await reader.cancel()
})
