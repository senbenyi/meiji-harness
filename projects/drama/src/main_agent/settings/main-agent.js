import { modelOptions, modelLimits } from '../../settings/model-settings.js'

export const mainAgentProvider = 'drama-server'

/** 主Agent模型的上下文窗口与输出上限取模型配置，未声明时沿用保守默认。 */
function mainAgentModel(id) {
  const limits = modelLimits('session', id)
  return { id, name: modelOptions.session.find(o => o.value === id)?.label || id, contextWindow: limits?.contextWindow || 65536,
    ...(limits ? { maxTokens: limits.maxOutputTokens } : {}), input: ['text'] }
}

/** 模型调用由Harness会话执行；供应商路由与制作模型使用同一服务地址。 */
export async function configureMainAgent({ settings, credentials }, config) {
  const reference = 'DRAMA_MODEL_API_KEY'
  await credentials.set(reference, config.apiKey || 'ollama')
  await settings.mutate('llm-pi-ai', [{ op: 'set', path: ['providers', mainAgentProvider], value: {
    displayName: 'Drama 主 Agent', baseURL: config.baseUrl, apiKeyEnv: reference, api: 'openai-completions',
    compat: { supportsDeveloperRole: false, maxTokensField: 'max_tokens', supportsReasoningEffort: false },
    models: [mainAgentModel(config.session.model)],
  } }])
  await settings.update('agent-default-model', { provider: mainAgentProvider, model: config.session.model })
}
