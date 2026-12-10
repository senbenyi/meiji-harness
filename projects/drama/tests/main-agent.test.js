import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { configureMainAgent, mainAgentProvider } from '../src/main_agent/settings/main-agent.js'
import { createModelSettings } from '../src/settings/model-settings.js'

test('登记主Agent GPT路由并配置宿主默认，模型地址与制作文本一致', async () => {
  const calls = []
  const ctx = { credentials: { async set(...args) { calls.push(['credential', ...args]) } }, settings: {
    async mutate(...args) { calls.push(['provider', ...args]) }, async update(...args) { calls.push(['default', ...args]) },
  } }
  await configureMainAgent(ctx, { baseUrl: 'http://127.0.0.1:11435/v1', session: { model: 'codex-gpt' } })
  assert.equal(calls[1][2][0].path[1], mainAgentProvider)
  assert.equal(calls[1][2][0].value.baseURL, 'http://127.0.0.1:11435/v1')
  assert.deepEqual(calls[2], ['default', 'agent-default-model', { provider: mainAgentProvider, model: 'codex-gpt' }])
})

test('主Agent选本地Claude：登记claude-local模型与显示名，默认模型指向它', async () => {
  const calls = []
  const ctx = { credentials: { async set() {} }, settings: {
    async mutate(...args) { calls.push(args) }, async update(...args) { calls.push(args) },
  } }
  await configureMainAgent(ctx, { baseUrl: 'http://127.0.0.1:11435/v1', session: { model: 'claude-local' } })
  assert.deepEqual(calls[0][1][0].value.models.map(m => [m.id, m.name]), [['claude-local', 'Claude（本地）']])
  assert.deepEqual(calls[1], ['agent-default-model', { provider: mainAgentProvider, model: 'claude-local' }])
})

test('主Agent选本地Grok：登记grok-local模型、显示名与上限', async () => {
  const calls = []
  const ctx = { credentials: { async set() {} }, settings: { async mutate(...args) { calls.push(args) }, async update(...args) { calls.push(args) } } }
  await configureMainAgent(ctx, { baseUrl: 'http://127.0.0.1:11435/v1', session: { model: 'grok-local' } })
  const model = calls[0][1][0].value.models[0]
  assert.deepEqual([model.id, model.name, model.contextWindow, model.maxTokens], ['grok-local', 'Grok（本地）', 256_000, 64_000])
  assert.deepEqual(calls[1], ['agent-default-model', { provider: mainAgentProvider, model: 'grok-local' }])
})

test('主Agent设置同步失败不写配置；制作文本选择不改变主Agent', async t => {
  const root = await mkdtemp(join(tmpdir(), 'drama-main-agent-')); t.after(() => rm(root, { recursive: true, force: true }))
  let synced = 0
  const models = createModelSettings(root, { onSessionModel: async () => { synced++; throw new Error('主Agent配置失败') } })
  await models.save({ text: { model: 'qwen3.5:27b' } })
  assert.equal(synced, 0)
  const before = await models.read()
  await assert.rejects(models.save({ session: { model: 'codex-gpt' }, output_language: 'en' }), /配置失败/)
  assert.deepEqual(await models.read(), before)
  assert.equal(synced, 1)
})

test('主Agent登记模型的上下文窗口与输出上限取模型配置', async () => {
  const calls = []
  const ctx = { credentials: { async set() {} }, settings: { async mutate(...args) { calls.push(args) }, async update() {} } }
  await configureMainAgent(ctx, { baseUrl: 'http://127.0.0.1:11435/v1', session: { model: 'claude-local' } })
  const [model] = calls[0][1][0].value.models
  assert.equal(model.contextWindow, 1_000_000); assert.equal(model.maxTokens, 128_000)
})
