import { showToast } from '@agent-modules/ui'
import { createFailureDecision } from './failure-decision.js'
import { createRecordView, recordViewCss } from './record-view.js'

const labels = { queued: '排队中', running: '执行中', completed: '已完成', rejected: '未通过', failed: '执行失败', cancelled: '已取消' }

export function groupTaskMessages(messages) {
  const groups = new Map()
  for (const message of messages) {
    const key = message.group_id || message.id
    if (!groups.has(key)) groups.set(key, { id: key, messages: [] })
    groups.get(key).messages.push(message)
  }
  return [...groups.values()].map(group => {
    const start = group.messages.find(message => message.phase === 'start'), result = group.messages.findLast(message => message.phase === 'result')
    const latest = group.messages.at(-1), context = result || latest
    const status = latest.operation_status || result?.status || (latest.phase ? 'running' : latest.status)
    return { ...group, start, result, context, status, steps: group.messages.filter(message => message.phase === 'step').sort((a, b) => a.seq - b.seq),
      name: context.operation_name || start?.title?.replace(/^面板操作：/, '') || latest.title || '任务',
      goal: start?.goal || latest.goal || '' }
  })
}

const css = `.activity-events{list-style:none;padding:0 0 8px 20px;margin:0;border-left:1px solid var(--dsw-alias-border-l3,#ddd)}.activity-event{padding:4px 0;overflow-wrap:anywhere}.activity-title{font-size:13px}.activity-state{display:inline-block;min-width:3em;margin-right:8px;font-size:12px}.activity-detail{display:block;margin-left:44px;font-size:12px;color:var(--dsw-alias-label-secondary,#737780);white-space:pre-wrap}.activity-note{padding-left:20px} :host{display:block;min-width:0;color:var(--dsw-alias-label-primary,#17191f);font:14px/1.65 system-ui}*{box-sizing:border-box}.operation{padding:12px 0 20px}.request{margin:0 0 10px;padding:8px 12px;background:var(--dsw-alias-bg-layer-1,#f6f7f9);border:1px solid var(--dsw-alias-border-l3,#e6e8ec);border-radius:12px}.eyebrow,.muted{font-size:12px;color:var(--dsw-alias-label-secondary,#737780)}.request h3{font-size:14px;margin:3px 0;font-weight:600}.request .meta{display:flex;gap:8px;align-items:baseline;flex-wrap:wrap}.request .input-summary{font-size:12px;color:var(--dsw-alias-label-secondary,#737780)}.request>details>summary{padding:2px 0;font-size:12px}.request p{margin:4px 0}.goal{margin:0 0 8px;white-space:pre-wrap;overflow-wrap:anywhere}summary{display:flex;gap:8px;align-items:baseline;cursor:pointer;list-style:none;min-width:0;padding:5px 0;color:var(--dsw-alias-label-secondary,#737780)}summary::-webkit-details-marker{display:none}summary:before{content:'›';flex:none}details[open]>summary:before{transform:rotate(90deg)}.line{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.body{padding:8px 0 8px 16px}.step{border-left:1px solid var(--dsw-alias-border-l3,#ddd);padding-left:12px}.step-part{border-left:1px solid var(--dsw-alias-border-l3,#ddd);padding-left:12px}.record-view+button{margin:0 0 10px}.badge{flex:none;font-size:12px}.error{color:var(--dsw-alias-state-error-primary,#dc2626)}.success{color:var(--dsw-alias-state-success-primary,#258454)}.execution-status{display:flex;align-items:center;gap:8px;margin-top:12px;color:var(--dsw-alias-label-secondary,#737780)}.execution-spinner{display:inline-block;width:12px;height:12px;flex:0 0 12px;padding:0;border:2px solid currentColor;border-right-color:transparent;border-radius:50%;animation:drama-executing .9s linear infinite}.execution-dot{width:6px;height:6px;flex:0 0 6px;border-radius:50%;background:currentColor}@keyframes drama-executing{to{transform:rotate(360deg)}}@media(prefers-reduced-motion:reduce){.execution-spinner{animation:none}}.outcome{margin-top:12px}.outcome strong{font-size:15px}.outcome p{margin:6px 0;white-space:pre-wrap;overflow-wrap:anywhere}.actions{display:flex;gap:8px;flex-wrap:wrap;margin-top:10px}button{font:inherit;color:inherit;background:transparent;border:1px solid var(--dsw-alias-border-l3,#ddd);border-radius:7px;padding:4px 10px;cursor:pointer}button:hover{background:var(--dsw-alias-bg-layer-1,#f6f7f9)}button:disabled{opacity:.6;cursor:wait}pre{white-space:pre-wrap;overflow-wrap:anywhere;max-height:340px;overflow:auto;font:12px/1.6 ui-monospace,monospace;margin:8px 0}h4{font-size:13px;margin:10px 0 4px}.payload{border-top:1px solid var(--dsw-alias-border-l3,#eee);margin-top:8px}dialog{width:min(960px,calc(100vw - 48px));max-height:85vh;border:1px solid var(--dsw-alias-border-l3,#ddd);border-radius:14px;color:var(--dsw-alias-label-primary,#17191f);background:var(--dsw-alias-bg-base,#fff);padding:20px}dialog::backdrop{background:#0005}.dialog-head{display:flex;justify-content:space-between;gap:12px;align-items:center}.dialog-head h3{margin:0}.compare{display:grid;grid-template-columns:1fr 1fr;gap:20px}.compare pre{max-height:60vh}mark{color:inherit;background:#ffd86b66}@media(max-width:640px){.compare{grid-template-columns:1fr}.request{padding:8px 10px}}`

/** 空会话与正常会话共用容器；节点内容经注册模块展示，展开优先使用预载快照。 */
export function createTaskOperation(document, { loadMessage, getMessage, copy, loadHistory, onDecision, loadFile, imageUrl, loadNames, onNotify = showToast }) {
  const element = document.createElement('drama-task-operation'), root = element.attachShadow({ mode: 'open' })
  const style = document.createElement('style'); style.textContent = css+`${recordViewCss}.exchange-overview{padding:2px 0 4px 16px;border-left:1px solid var(--dsw-alias-border-l3,#ddd)}.exchange-overview p{margin:3px 0}.exchange-section{margin:10px 0 18px}.exchange-section>h4{font-size:14px}.exchange-section>p{margin:6px 0}`
  const content = document.createElement('div'); content.className = 'operation'
  style.textContent += `.review-status{flex:none;font-size:12px;line-height:1.5;padding:1px 8px;border-radius:999px}.review-status[data-verdict=passed]{color:var(--dsw-alias-state-success-primary,#258454);border-color:currentColor}.review-status[data-verdict=rejected]{color:var(--dsw-alias-state-error-primary,#dc2626);border-color:currentColor}`
  root.append(style, content)
  let group, signature, generation = 0, processTouched = false
  let renderer = {}
  const cache = new Map(), decisions = new Map()
  const node = (tag, text, cls) => { const el = document.createElement(tag); if (text !== undefined) el.textContent = text; if (cls) el.className = cls; return el }
  const button = (text, action) => { const el = node('button', text); el.type = 'button'; el.onclick = async () => { el.disabled = true; try { await action() } catch (error) { el.textContent = error.message || '读取失败，点击重试' } finally { el.disabled = false } }; return el }
  const copyControl = (label, read) => {
    const control = node('button', label); control.type = 'button'
    control.onclick = async () => {
      try { await copy(read()); onNotify('已复制') }
      catch { onNotify('复制失败，请重试') }
    }
    return control
  }
  const get = async message => {
    const available = getMessage?.(message.id)
    if (available) return available
    if (cache.has(message.id)) return cache.get(message.id)
    const data = await loadMessage(message.id)
    if (!data) throw new Error('记录暂不可用，点击重试')
    cache.set(message.id, data); return data
  }
  const payload = (container, title, value) => {
    const section = node('section', undefined, 'payload'), pre = node('pre', typeof value === 'string' ? value : JSON.stringify(value, null, 2))
    const copyButton = copyControl(`复制${title}`, () => pre.textContent)
    section.append(node('h4', title), pre, copyButton)
    container.append(section)
  }
  const records = createRecordView({ document, loadFile, imageUrl, loadNames })
  /** 可读视图：引用读出内容、标识换成名称、图片显示缩略图。 */
  // 已列出原始资料的准备结果不再重复显示执行清单和目标对照表。
  const readableRecord = (body, value) => { const ticket = generation, shown = value && typeof value === 'object' && !Array.isArray(value) && value.materials ? Object.fromEntries(Object.entries(value).filter(([key]) => !['manifest_ref', 'targets', 'units'].includes(key))) : value; records.render(body, shown, { alive: () => ticket === generation }) }
  const disclosure = (key, caption, expanded = false) => {
    const details = node('details'), summary = node('summary'), body = node('div', undefined, 'body')
    details.dataset.expand = key; details.open = expanded; summary.append(node('span', caption, 'line')); details.append(summary, body)
    return { details, summary, body }
  }
  const fileRefPattern = /^(artifacts|requests)\/[\w.-]+\.(json|txt|md)$/
  const jsonValue = value => { if (typeof value !== 'string') return value; try { return JSON.parse(value) } catch { return value } }
  /** 一份记录：JSON（英文字段）加图片区，附复制原始数据的按钮。 */
  const record = (body, title, value, heading = true) => {
    if (heading) body.append(node('h4', title))
    readableRecord(body, value)
    body.append(copyControl(`复制${title}`, () => typeof value === 'string' ? value : JSON.stringify(value, null, 2)))
  }
  const inputContent = (body, data, title) => {
    if (!data) { body.append(node('p', '这次记录未保存可读取的输入。', 'muted')); return }
    renderer.renderInput?.(body, data, tools)
    record(body, title, data, false)
  }
  // 输出里指回输入、执行单元和已保存副本的引用不再重复展开。
  const outputValue = result => result && typeof result === 'object' && !Array.isArray(result) ? Object.fromEntries(Object.entries(result).filter(([key]) => !['input_ref', 'accepted_ref', 'unit_ref'].includes(key))) : result
  /** 资料准备：只显示准备好的资料。 */
  const preparedContent = (body, data) => {
    const result = data.result
    if (result === null || result === undefined) { body.append(node('p', '该步骤未保存准备结果。', 'muted')); return }
    if (result && typeof result === 'object' && result.materials) { record(body, '准备的资料', { materials: result.materials }, false); return }
    // 文字任务的资料在各执行单元里：读出执行清单，逐个列出单元及其资料。
    if (result && typeof result === 'object' && fileRefPattern.test(result.manifest_ref || '') && loadFile) {
      const holder = node('div'); body.append(holder)
      loadFile(result.manifest_ref).then(text => { const manifest = JSON.parse(text); record(holder, '准备的资料', { stage: manifest.stage, materials: manifest.units.map(unit => unit.ref) }, false) }).catch(() => record(holder, '准备的资料', result, false))
      return
    }
    record(body, '准备的资料', result, false)
  }
  const modelInputContent = (body, data) => {
    const exchange = data.model_exchange
    if (!exchange) { if (data.input !== null && data.input !== undefined) record(body, '模型输入', data.input, false); else body.append(node('p', '该步骤未保存可读取的输入。', 'muted')); return }
    if (exchange.request.error) body.append(node('p', exchange.request.error, 'error'))
    if (exchange.request.messages) record(body, '模型输入', { model: exchange.request.model || undefined, messages: exchange.request.messages.map(message => ({ ...message, content: jsonValue(message.content) })) }, false)
    else if (!exchange.request.error) body.append(node('p', '当次发送给模型的消息未保存。', 'muted'))
  }
  const modelOutputContent = (body, data) => {
    const exchange = data.model_exchange
    if (!exchange) { if (Object.hasOwn(data, 'result') && data.result !== null) record(body, '模型输出', outputValue(data.result), false); else body.append(node('p', '该步骤没有保存输出。', 'muted')); return }
    if (exchange.response.error) body.append(node('p', exchange.response.error, 'error'))
    const messages = (exchange.response.messages || []).map(message => ({ ...(message.content ? { content: jsonValue(message.content) } : {}), ...(message.tool_calls?.length ? { tool_calls: message.tool_calls.map(call => ({ name: call.function?.name, arguments: jsonValue(call.function?.arguments) })) } : {}), ...(message.refusal ? { refusal: message.refusal } : {}) }))
    if (messages.length) record(body, '模型输出', messages.length === 1 ? messages[0] : messages, false)
    else if (!exchange.response.error) body.append(node('p', '尚无模型返回记录。', 'muted'))
  }
  const toolResultContent = (body, data) => {
    const exchange = data.model_exchange
    if (!exchange?.tools.length) { body.append(node('p', exchange?.response.error ? '无可恢复的当轮工具执行记录。' : '本轮模型没有发起工具调用。', 'muted')); return }
    for (const tool of exchange.tools) {
      const state = { done: '已返回', failed: '执行失败', pending: '未记录返回', unknown: '调用记录缺失' }[tool.status]
      body.append(node('h4', `${tool.name} · ${state}`))
      if (tool.result) record(body, `${tool.name} 结果`, jsonValue(tool.result.content), false)
      else body.append(node('p', '没有该工具的返回记录，不能认定执行完成。', 'muted'))
    }
    if (exchange.program_messages.length) record(body, '程序补充反馈', exchange.program_messages.map(message => ({ ...message, content: jsonValue(message.content) })))
  }
  const lazy = (item, message, render) => {
    let loaded = false, loading = false
    const ticket = generation
    const load = async () => {
      if (!item.details.open || loaded || loading) return
      const available = getMessage?.(message.id)
      if (available) { item.body.replaceChildren(); render(item.body, available); loaded = true; return }
      loading = true; item.body.replaceChildren(node('span', '正在读取当次记录…', 'muted'))
      try {
        const data = await get(message)
        if (ticket !== generation) return
        item.body.replaceChildren(); render(item.body, data); loaded = true
      } catch (error) {
        if (ticket !== generation) return
        item.body.replaceChildren(node('p', error.message, 'error'), button('重试', load))
      } finally { loading = false }
    }
    item.details.ontoggle = load
    item.summary.addEventListener('click', () => {
      if (!item.details.open) {
        const available = getMessage?.(message.id)
        if (available && !loaded) { item.body.replaceChildren(); render(item.body, available); loaded = true }
      }
    })
    if (item.details.open) void load()
  }
  const modal = (title, build) => {
    const dialog = node('dialog'), head = node('div', undefined, 'dialog-head')
    head.append(node('h3', title), button('关闭', () => dialog.remove())); dialog.append(head)
    build(dialog); root.append(dialog)
    if (typeof dialog.showModal === 'function') dialog.showModal(); else dialog.setAttribute('open', '')
    dialog.addEventListener('close', () => dialog.remove(), { once: true })
  }
  const tools = { node, button, payload, get, modal, document }
  return { element, update(next) {
    const nextSignature = JSON.stringify(next)
    if (nextSignature === signature) return
    const previousStatus = group?.status
    const opened = new Map([...content.querySelectorAll('details[data-expand]')].map(el => [el.dataset.expand, el.open]))
    group = next; signature = nextSignature; generation++
    renderer = {}
    const fragment = document.createDocumentFragment()
    const request = node('section', undefined, 'request')
    const meta = node('div', undefined, 'meta')
    meta.append(node('span', `${group.context.source === 'conversation' ? '会话执行' : '面板操作'} · ${group.name}`, 'eyebrow'))
    const description = (group.start || group.context).box_input_description || (group.start || group.context).input_description
    if (description) meta.append(node('span', `输入：${description.origin}${description.project_name ? ` ·《${description.project_name}》` : ''}${description.characters !== undefined ? ` · ${description.characters}字` : ''}`, 'input-summary'))
    request.append(meta, node('h3', group.goal || group.name))
    const reference = group.start || group.messages[0]
    const input = disclosure('box-input', '查看本次输入', opened.get('box-input'))
    lazy(input, reference, (body, data) => {
      if (data.box_input || data.input) inputContent(body, data.box_input || data.input, '盒子输入')
      else body.append(node('p', '这次旧记录未保存输入快照。', 'muted'))
      if (data.rules) { const rules = disclosure('box-rules', '本次规则'); payload(rules.body, '规则', data.rules); body.append(rules.details) }
    })
    request.append(input.details); fragment.append(request)
    if (group.steps.length || ['queued', 'running'].includes(group.status)) {
      const revisions = group.context.revision_count ?? group.steps.filter(step => step.round > 0 && step.step_name?.includes('修改') && step.status === 'done').length
      const activityCount=group.steps.reduce((sum,step)=>sum+(step.activities?.length||0),0)
      const caption = ['执行过程', `${group.steps.length} 个已结束步骤`, activityCount?`${activityCount} 项实际操作`:'', revisions ? `自动修订 ${revisions} 次` : '', ['queued', 'running'].includes(group.status) ? '' : labels[group.status] || ''].filter(Boolean).join(' · ')
      const defaultOpen = ['queued', 'running'].includes(group.status)||group.context.execution_detail_version===1
      const process = disclosure('process', caption, previousStatus === 'running' && !defaultOpen && !processTouched ? false : opened.get('process') ?? defaultOpen)
      process.summary.onclick = () => { processTouched = true }
      for (const step of group.steps) {
        const resolved = step.status === 'rejected' && group.steps.some(later => later.seq > step.seq && later.status === 'done' && (later.step_name?.includes('审核') || later.result?.review?.status === 'passed'))
        const item = disclosure(`step:${step.id}`, `${step.seq}. ${step.step_name || step.title}${step.round ? `（修订${step.round}）` : ''}`, opened.get(`step:${step.id}`))
        item.details.className = 'step'
        item.summary.append(node('span', `${step.label}${resolved ? ' · 已解决' : ''}`, `badge ${['rejected', 'failed'].includes(step.status) ? 'error' : ''}`))
        if (step.step_kind === 'review') {
          const verdict = step.review_status === 'passed' ? 'passed' : ['content_issue','upstream_issue','rule_conflict'].includes(step.review_status) ? 'rejected' : 'pending'
          const label = { passed: '审核通过', rejected: '审核未通过', pending: '待结论' }[verdict]
          const status = node('button', label, 'review-status'); status.type = 'button'; status.dataset.verdict = verdict
          status.setAttribute('aria-label', `${label}，查看审核详情`)
          status.onclick = event => { event.preventDefault(); event.stopPropagation(); item.details.open = true; void item.details.ontoggle?.() }
          item.summary.append(status)
        }
        if (step.issue_summary || (['failed', 'rejected'].includes(step.status) && step.reason)) item.summary.append(node('span', step.issue_summary || step.reason, 'line muted'))
        // 按时间顺序分条：资料准备；模型输入、模型输出、工具结果各一条；其余步骤一条，内含输入和输出。
        const prepare = step.step_kind === 'prepare', media = step.step_kind === 'execute' && ['asset_preparation', 'video_render'].includes(step.node_type || group.context.node_type), split = Boolean(step.model_call) || media
        const round = step.round ? `（修订${step.round}）` : '', name = step.step_name || step.title
        if (prepare) item.summary.querySelector('.line').textContent = `${step.seq}. 资料准备`
        if (split) item.summary.querySelector('.line').textContent = `${step.seq}. 模型输入 · ${name}${round}`
        if (!prepare && !split) item.summary.querySelector('.line').textContent = `${step.seq}. 程序执行 · ${name}${round}`
        lazy(item, step, (body, data) => {
          if (data.reason) body.append(node('p', data.reason))
          if (prepare) { preparedContent(body, data); return }
          if (split) { modelInputContent(body, data); return }
          // 指回执行清单和执行单元的引用在资料准备里已经列过，程序步骤不再重复展开。
          const plain = value => { const next = outputValue(value); if (next && typeof next === 'object' && !Array.isArray(next)) delete next.manifest_ref; return next }
          const shownInput = plain(data.input), hasInput = shownInput !== null && shownInput !== undefined && !(typeof shownInput === 'object' && !Object.keys(shownInput).length), hasOutput = Object.hasOwn(data, 'result') && data.result !== null && data.result !== undefined
          if (hasOutput) renderer.renderStepOutput?.(body, data.result, tools)
          if (hasInput || hasOutput) record(body, '步骤记录', hasInput && hasOutput ? { input: shownInput, output: plain(data.result) } : hasInput ? { input: shownInput } : plain(data.result), false)
          else body.append(node('p', '该步骤未保存可读取的记录。', 'muted'))
        })
        process.body.append(item.details)
        if (split) {
          const calls = (step.activities || []).filter(activity => activity.tool !== 'more'), part = (key, caption, render) => { const row = disclosure(`step:${step.id}:${key}`, caption, opened.get(`step:${step.id}:${key}`)); row.details.className = 'step-part'; lazy(row, step, render); process.body.append(row.details) }
          part('output', `模型输出 · ${name}${round}${calls.length ? ` · tool_call：${calls.map(activity => activity.tool).join('、')}` : ''}`, modelOutputContent)
          if (step.model_call && (calls.length || !step.activities)) part('tools', `工具结果${calls.length ? ` · ${calls.map(activity => `${activity.tool}（${{ done: '已完成', failed: '失败', pending: '未确认返回' }[activity.status] || '状态未确认'}${activity.detail ? `，${activity.detail}` : ''}）`).join('、')}` : ''}`, toolResultContent)
        }
        if(!step.model_call&&step.activities?.length){
          const events=node('ol',undefined,'activity-events');events.setAttribute('aria-label',`第${step.seq}步实际操作`)
          for(const activity of step.activities){const row=node('li',undefined,'activity-event'),state={done:'完成',failed:'失败',pending:'未确认'}[activity.status]||'未确认';row.dataset.status=activity.status;row.append(node('span',state,`activity-state ${activity.status==='failed'?'error':activity.status==='done'?'success':'muted'}`),node('span',activity.title,'activity-title'));if(activity.detail)row.append(node('span',activity.detail,'activity-detail'));events.append(row)}
          process.body.append(events)
        }
        if(step.activity_notice)process.body.append(node('p',step.activity_notice,'muted activity-note'))
      }
      fragment.append(process.details)
    }
    const terminal = !['queued', 'running'].includes(group.status)
    if (!terminal) {
      const status = node('div', undefined, 'execution-status')
      status.setAttribute('role', 'status'); status.setAttribute('aria-live', 'polite')
      const running = group.status === 'running'
      const indicator = node('span', undefined, running ? 'execution-spinner' : 'execution-dot')
      indicator.setAttribute('aria-hidden', 'true')
      const active = group.context.active_step
      status.append(indicator, node('span', running ? active?.name ? `正在执行：${active.name}` : '正在执行中…' : '等待执行…'))
      fragment.append(status)
    }
    if (terminal && ['rejected', 'failed'].includes(group.status)) {
      const owner = group
      fragment.append(createFailureDecision(document, { group, decision: decisions.get(group.id),
        onDecision: onDecision ? async action => {
          await onDecision(owner, action)
          const text = action === 'stop' ? '已停止后续处理，已保存结果保留。' : action === 'continue' ? '已提交继续修改，等待新任务结果。' : '已提交重新生成，等待新任务结果。'
          decisions.set(owner.id, text); return text
        } : undefined,
        onDetails: async () => { const detail = await loadHistory(owner.id); modal('本次任务记录', body => payload(body, '任务记录', detail)) },
      }))
      const actions = node('div', undefined, 'actions')
      renderer.appendActions?.(actions, group, group.result || group.messages.at(-1), tools)
      if (actions.childElementCount) fragment.append(actions)
    } else if (terminal) {
      const outcome = node('section', undefined, 'outcome')
      const saved = group.context.saved
      const presentation = renderer.outcome?.(group) || {}
      const success = group.status === 'completed'
      const headline = success ? presentation.headline || (saved ? '操作完成，已保存' : '操作已完成') : labels[group.status] || group.context.label
      outcome.append(node('strong', headline, success ? 'success' : group.status === 'cancelled' ? '' : 'error'))
      if (success) outcome.append(node('p', presentation.description || '操作结果已记录。'))
      else {
        outcome.append(node('p', group.context.stop_reason || group.context.reason || '执行已停止。'))
        if (group.context.stopped_at) outcome.append(node('p', `结束步骤：${group.context.stopped_at}`, 'muted'))
        if (presentation.retained) outcome.append(node('p', presentation.retained, 'muted'))
      }
      if (group.context.duration_seconds !== null && group.context.duration_seconds !== undefined) outcome.append(node('p', `用时 ${group.context.duration_seconds} 秒`, 'muted'))
      const actions = node('div', undefined, 'actions')
      const finalReference = group.result || group.messages.at(-1)
      renderer.appendActions?.(actions, group, finalReference, tools)
      if (group.context.group_id) actions.append(button('任务详情', async () => { const detail = await loadHistory(group.id); modal('本次任务记录', body => payload(body, '任务记录', detail)) }))
      if (actions.childElementCount) outcome.append(actions)
      fragment.append(outcome)
    }
    if (!group.steps.length && !group.start && !group.context.phase) {
      const legacy = disclosure('legacy', '查看旧记录', opened.get('legacy')); legacy.body.append(node('p', group.context.reason || '')); fragment.append(legacy.details)
    }
    content.replaceChildren(fragment)
  }, dispose() { generation++; element.remove() } }
}
