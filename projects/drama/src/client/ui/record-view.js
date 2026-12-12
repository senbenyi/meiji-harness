/** 会话记录的可读视图：文件引用逐层读出内容，标识换成名称，图片显示缩略图，内部标识不显示。 */
const fileRef = /^(artifacts|requests)\/[\w.-]+\.(json|txt|md)$/
const imageId = /^img_[\w-]+$/
const namedId = /^(asset|shot|clip|episode|scene|chapter)_(?=[\w-]*\d)[\w-]{1,}$/
const internalId = /^[a-z]{2,10}_[0-9a-f]{8}-[0-9a-f-]{27}$|^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f-]{22}$|^[0-9a-f]{40,64}$/
// 只对程序有意义的字段：不进入可读视图，原始记录里仍可查看。
const hidden = new Set(['id', 'unit_id', 'operation_id', 'document_revision', 'product_revision', 'revision', 'script_revision', 'source_revision_id', 'summary_frontier',
  'source_spans', 'context_mode', 'trace', 'phase', 'request_id', 'group_id', 'session_id', 'project_id', 'expected_revision', 'memory_snapshot_ref', 'completed'])
/** 项目文档中的标识对应的名称；记录里的标识按它显示。 */
export function projectNames(project) {
  const names = new Map()
  if (!project) return names
  for (const rows of Object.values(project.asset_library || {})) for (const row of rows) names.set(row.id, row.name)
  // 图片按所属素材命名；同一素材多张时带序号。
  for (const rows of Object.values(project.asset_library || {})) for (const row of rows) (row.image_ids || []).forEach((id, index) => { if (!names.has(id)) names.set(id, `${row.name}${row.image_ids.length > 1 ? ` 图${index + 1}` : ' 的图片'}`) })
  for (const row of project.asset_references || []) if (!names.has(row.image_id)) names.set(row.image_id, `${names.get(row.asset_id) || '素材'} 的人工参考图`)
  for (const [index, episode] of (project.script_adaptation?.data?.episodes || []).entries()) names.set(episode.id, `第${index + 1}集${episode.title ? `《${episode.title}》` : ''}`)
  for (const shot of project.shot_design?.shots || []) names.set(shot.id, `镜头 ${shot.sequence}`)
  for (const clip of project.clip_arrangement?.clips || []) names.set(clip.id, `分片 ${clip.sequence}`)
  return names
}

export function createRecordView({ document, loadFile, imageUrl, loadNames, maxFiles = 24, maxDepth = 4 }) {
  const node = (tag, text, cls) => { const el = document.createElement(tag); if (text !== undefined) el.textContent = text; if (cls) el.className = cls; return el }
  const fileCache = new Map()
  const empty = value => value === null || value === undefined || value === '' || (Array.isArray(value) && !value.length) || (value && typeof value === 'object' && !Array.isArray(value) && !Object.keys(value).length)
  /** 一遍同步整理：字段保持英文，引用换成已读到的内容，标识换成名称，图片换成名字并收集到图片区。
   * 还没读到的文件记入missing，由调用方读取后再整理一遍。 */
  const resolve = (value, names) => {
    const seen = new Set(), pictures = [], missing = []; let wanted = false
    const picture = id => {
      let row = pictures.find(item => item.id === id)
      if (!row) { row = { id, name: names.get(id) || `image_${pictures.filter(item => !names.has(item.id)).length + 1}` }; pictures.push(row) }
      return row.name
    }
    const walk = (item, key, depth) => {
      if (typeof item === 'string') {
        if (imageId.test(item)) { wanted = true; return picture(item) }
        if (fileRef.test(item)) {
          if (seen.has(item)) return '(same as above)'
          if (!loadFile || depth >= maxDepth || seen.size >= maxFiles) return undefined
          seen.add(item)
          const file = fileCache.get(item)
          if (!file) { missing.push(item); return '…' }
          if (file.error) return `读取失败：${file.error}`
          return walk(file.content, key, depth + 1)
        }
        if (names.has(item)) return names.get(item)
        if (namedId.test(item)) { wanted = true; return item }
        if (internalId.test(item)) return undefined
        return item
      }
      if (item === null || typeof item !== 'object') return item
      if (Array.isArray(item)) { const rows = []; for (const row of item) { const next = walk(row, key, depth); if (!empty(next)) rows.push(next) } return rows }
      const result = {}
      for (const [name, row] of Object.entries(item)) {
        if (hidden.has(name) || empty(row)) continue
        const next = walk(row, name, depth)
        if (empty(next)) continue
        // 引用字段读出内容后去掉_ref后缀；以文件引用作键的对照表改用序号键。
        let field = fileRef.test(name) ? 'item' : name === 'ref' ? 'content' : typeof row === 'string' && fileRef.test(row) ? name.replace(/_ref$/, '') : name
        if (Object.hasOwn(result, field)) field = fileRef.test(name) ? `item_${Object.keys(result).length + 1}` : name
        result[field] = next
      }
      return result
    }
    return { content: walk(value, '', 0), pictures, missing, wanted }
  }
  const load = async ref => {
    try { const body = await loadFile(ref); let parsed; try { parsed = JSON.parse(body) } catch {} fileCache.set(ref, { content: parsed === undefined ? body : parsed }) }
    catch (error) { fileCache.set(ref, { error: error.message || '文件不可用' }) }
  }
  const render = (container, value, { alive = () => true } = {}) => {
    const root = node('div', undefined, 'record-view'), pre = node('pre', '…', 'record-json'), gallery = node('div', undefined, 'record-gallery'), title = node('div', '图片', 'record-gallery-title')
    const more = node('button', '展开全部', 'record-more'); more.type = 'button'; more.hidden = true
    more.onclick = () => { const full = pre.classList.toggle('full'); more.textContent = full ? '收起' : '展开全部' }
    gallery.setAttribute('aria-label', '图片'); root.append(pre, more); container.append(root)
    const paint = ({ content, pictures }) => {
      // JSON排版；长文字里的换行按原样显示，便于阅读。
      pre.textContent = empty(content) ? '{}' : typeof content === 'string' ? content : JSON.stringify(content, null, 2).replace(/\\n/g, '\n').replace(/\\"/g, '"')
      more.hidden = !pre.classList.contains('full') && pre.scrollHeight <= pre.clientHeight + 4
      gallery.replaceChildren()
      for (const row of pictures) {
        const figure = node('figure'), caption = node('figcaption', row.name)
        if (imageUrl) {
          const link = node('a'), image = node('img'); link.href = image.src = imageUrl(row.id); link.target = '_blank'; link.rel = 'noopener'; image.alt = row.name; image.loading = 'lazy'
          image.onerror = () => { link.remove(); caption.textContent = `${row.name}（尚未生成或已删除）` }
          link.append(image); figure.append(link)
        }
        figure.append(caption); gallery.append(figure)
      }
      if (pictures.length) root.append(title, gallery); else { title.remove(); gallery.remove() }
    }
    // 没有引用和标识的记录立即显示；否则先读文件，出现素材或图片标识时再读名称表。
    let names = new Map(), state = resolve(value, names)
    paint(state)
    if (state.missing.length || (state.wanted && loadNames)) void (async () => {
      for (let round = 0; round < maxDepth && state.missing.length; round++) { await Promise.all(state.missing.map(load)); state = resolve(value, names) }
      if (state.wanted && loadNames) { try { names = (await loadNames()) || names } catch {} state = resolve(value, names) }
      for (let round = 0; round < maxDepth && state.missing.length; round++) { await Promise.all(state.missing.map(load)); state = resolve(value, names) }
      if (alive()) paint(state)
    })()
    return root
  }
  return { render }
}

export const recordViewCss = `.record-json.full{max-height:none}.record-more{margin:6px 0 0;font-size:12px;cursor:pointer}.record-view{margin:6px 0 10px}.record-json{white-space:pre-wrap;overflow-wrap:anywhere;max-height:420px;overflow:auto;margin:0;padding:10px 12px;font-size:12.5px;line-height:1.6;background:var(--dsw-alias-bg-layer-1,#f6f7f9);border:1px solid var(--dsw-alias-border-l3,#e6e8ec);border-radius:10px}.record-gallery-title{margin:10px 0 6px;font-size:13px;font-weight:600}.record-gallery{display:flex;gap:12px;flex-wrap:wrap}.record-gallery figure{margin:0;width:132px}.record-gallery a{display:block;line-height:0;border:1px solid var(--dsw-alias-border-l3,#ddd);border-radius:8px;overflow:hidden}.record-gallery img{width:132px;height:160px;object-fit:contain;background:var(--dsw-alias-bg-layer-1,#f6f7f9)}.record-gallery figcaption{margin-top:4px;font-size:12px;line-height:1.4;overflow-wrap:anywhere;color:var(--dsw-alias-label-secondary,#737780)}`
