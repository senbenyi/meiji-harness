import { randomUUID } from 'node:crypto'

const maxRequirement = 10200, keepDrafts = 20
const systemPrompt = minutes => `你是短剧编剧。按用户的创作要求写一部完整的、可以直接拍摄的短剧剧本。

用户写明的人物、情节、结局、时长、集数和风格必须照做；没有写明的由你合理补全，不反问。
没有写明总时长和集数时只写一集，成片约${minutes}分钟；写成多集时每集约${minutes}分钟。估算方法：对白每秒约4个字，动作、特写、空镜每处约3至5秒。
人物动机清楚，情节前后因果连贯，用具体动作和自然对白推进；开头尽快进入冲突，结局完整，多集时集尾留悬念。

输出格式：
第一行写“标题：剧名”。
接着写“人物”，逐个用一句话说明姓名、年龄、外貌和性格。
然后写正文。每集以“第1集 集名”开头；地点或时间变化时另起一场，每场以“第1场 地点／时间／内景”或“第1场 地点／时间／外景”开头，场次在每集内从1编号。
对白写成“人物：对白”，动作和画面单独成段。

只输出剧本本身，不写解释、创作说明或字数统计，不使用Markdown标记。默认使用简体中文，用户指定其他语言时照做。`

/** 模型输出 → 标题与正文；没有标题行时标题留空，由用户填写。 */
export function parseScript(text) {
  const body = text.trim().replace(/^```[^\n]*\n([\s\S]*?)\n?```$/, '$1').trim()
  const [first, ...rest] = body.split('\n')
  const title = first.replace(/[#*]/g, '').trim().match(/^(?:标题|剧名|片名)\s*[：:]\s*(.+)$/)?.[1].trim().replace(/^《(.+)》$/, '$1').slice(0, 100)
  return title ? { title, body: rest.join('\n').trim() } : { title: '', body }
}

/** 创作剧本：调用设置里的文本模型。草稿只留在内存，用户保存后才写入素材库。 */
export function createScriptWriter({ models, record }) {
  const drafts = new Map()
  const view = ({ id, status, title, body, error }) => ({ id, status, title, body, error })
  const find = id => {
    const draft = drafts.get(id)
    if (!draft) throw Object.assign(new Error('创作任务不存在或服务已重启，请重新生成'), { code: 'ENOENT' })
    return draft
  }
  return {
    start({ requirement, episode_minutes: minutes = 3 } = {}) {
      if (typeof requirement !== 'string' || !requirement.trim()) throw new TypeError('请填写创作要求')
      if (requirement.length > maxRequirement) throw new TypeError(`创作要求最多10000字`)
      if (typeof minutes !== 'number' || !(minutes >= 1 && minutes <= 30)) throw new TypeError('单集时长需为1～30分钟')
      const draft = { id: randomUUID(), status: 'running', title: '', body: '', error: '', controller: new AbortController() }
      drafts.set(draft.id, draft)
      for (const [id, old] of drafts) {
        if (drafts.size <= keepDrafts) break
        if (old.status !== 'running') drafts.delete(id)
      }
      draft.done = models.complete({
        messages: [{ role: 'system', content: systemPrompt(minutes) }, { role: 'user', content: requirement.trim() }],
        requestId: draft.id, signal: draft.controller.signal, shouldStop: () => true,
        record: (transfer, options) => { transfer.title = '创作剧本'; return record(transfer, options) },
      }).then(text => {
        if (draft.status !== 'running') return
        const script = parseScript(text)
        if (!script.body) throw new Error('模型没有返回剧本正文，请重新生成')
        Object.assign(draft, script, { status: 'completed' })
      }).catch(error => {
        if (draft.status !== 'running') return
        Object.assign(draft, { status: 'failed', error: error.code === 'INCOMPLETE_MODEL_OUTPUT' ? '剧本太长，模型没有写完，请减少集数或时长后重新生成' : error.message })
      })
      return view(draft)
    },
    read: id => view(find(id)),
    cancel(id) {
      const draft = find(id)
      if (draft.status === 'running') { draft.status = 'cancelled'; draft.controller.abort() }
      return view(draft)
    },
    async dispose() {
      const running = [...drafts.values()].filter(draft => draft.status === 'running')
      for (const draft of running) { draft.status = 'cancelled'; draft.controller.abort() }
      await Promise.all(running.map(draft => draft.done))
    },
  }
}
