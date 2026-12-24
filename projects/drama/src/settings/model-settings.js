import { join } from 'node:path'
import { createSettingsService } from '@agent-modules/setting/service'
import { createConfiguredModelClient } from '@agent-modules/http-client/configured-client'

// 文本模型按官方公开上限声明：contextWindow为单次请求输入加输出的总token窗口，maxOutputTokens为单次最大输出token（含推理）。
// codex-gpt 对应 drama-server 默认的 gpt-6-luna（上下文1,050,000、输出128,000）；
// claude-local 由 drama-server 调用本机已登录的 Claude Code CLI，与 Codex 通道并存（Opus/Sonnet 5.5：上下文1,000,000、输出128,000）；
// Qwen3.5-27B 原生上下文262,144、输出65,536，经Ollama时实际窗口还受num_ctx限制。
const gpt = { value: 'codex-gpt', label: 'GPT', contextWindow: 1_050_000, maxOutputTokens: 128_000 }
const claude = { value: 'claude-local', label: 'Claude（本地）', contextWindow: 1_000_000, maxOutputTokens: 128_000 }
// grok-local 由 drama-server 调用本机 Grok Build 自带、已登录的 cursor-agent（默认 grok-4.7-medium，cursor-agent 标注上下文256K；单次输出上限未公开，按64,000保守设置）。
const grok = { value: 'grok-local', label: 'Grok（本地）', contextWindow: 256_000, maxOutputTokens: 64_000 }
const qwen = { value: 'qwen3.5:27b', label: 'Qwen3.5 27B', contextWindow: 262_144, maxOutputTokens: 65_536 }
// qwen-local 由 drama-server 转发本机 Ollama 别名 qwen-local（huihui_ai/qwen3.6-abliterated:35b，num_ctx=65536，32GB M4 实测全GPU）；
// 窗口按实际 num_ctx 声明而非官方 262K，避免 Ollama 静默截断；输出预留一半。文本模型默认使用它。
const qwenLocal = { value: 'qwen-local', label: '千问（本机）', contextWindow: 65_536, maxOutputTokens: 32_768 }
export const modelOptions = {
  session: [gpt, claude, grok, qwenLocal],
  text: [qwenLocal, gpt, claude, grok, qwen],
  // grok-image 由 drama-server 调用本机 Grok Build 的 cursor-agent 内置生图工具，支持参考图与五种画幅。
  image: [{ value: 'gpt-image', label: 'GPT Image' }, { value: 'grok-image', label: 'Grok Image（本地）' }, { value: 'krea2 turbo V2.5', label: 'Krea2 Turbo V2.5' }],
  // Seedance 平台只收公网图片地址且最多一张，无法使用本机参考图和音色；选用时视频生成只发送文字，见 videoUsesReferences。
  video: [{ value: 'doubao-seedance-2.5', label: 'Seedance 2.5（不使用参考图和音色）' }, { value: 'MiniMax-H3', label: 'MiniMax H3（Cloud GPU）' }],
}
export const settingsSpec = {
  language: { field: 'output_language', default: 'zh-CN', options: [{ value: 'zh-CN', label: '简体中文' }, { value: 'en', label: 'English' }] },
  models: Object.fromEntries(Object.entries(modelOptions).map(([kind, options]) => [kind, { options, default: options[0].value }])),
}

/** 返回所选模型的上下文窗口与单次输出上限；未声明上限的模型返回null，由调用方跳过上限检查。 */
export function modelLimits(kind, value) {
  const option = modelOptions[kind]?.find(item => item.value === value)
  return option?.contextWindow && option?.maxOutputTokens ? { contextWindow: option.contextWindow, maxOutputTokens: option.maxOutputTokens } : null
}

/** 视频模型能否使用本机参考图和音色；不能时只发送文字。 */
export const videoUsesReferences = model => model !== 'doubao-seedance-2.5'

export function createModelSettings(root, { onSessionModel, baseUrl = process.env.DRAMA_MODEL_BASE_URL || 'http://127.0.0.1:11435/v1' } = {}) {
  const settings = createSettingsService({
    file: join(root, 'models.json'), spec: settingsSpec, defaults: { baseUrl },
    beforeSave: async ({ patch, next }) => {
      if (Object.hasOwn(patch, 'session') && onSessionModel) await onSessionModel(next)
    },
  })
  const client = createConfiguredModelClient({ settings,
    methods: { complete: 'text', generateImage: 'image', generateVideo: 'video' },
  })
  return { ...settings, ...client }
}
