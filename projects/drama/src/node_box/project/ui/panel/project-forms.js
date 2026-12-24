const PROJECT_ASPECT_RATIOS = ['21:9', '16:9', '4:3', '1:1', '3:4', '9:16'];
import { element, showPanelDialog } from "../../../../client/ui/panel-dom.js";
export function projectDialog(root, save, { listScripts, readScript, writeScript, maxScriptBytes=1024*1024, project=null } = {}) {
  const editing = !!project, info = project?.basic_info;
  const existingScript = project?.source?.revisions.find(row => row.id === project.source.current_revision_id);
  const dialog = element("dialog");
  dialog.id = editing ? "edit-project" : "create-project";
  dialog.setAttribute("aria-labelledby", editing ? "edit-title" : "create-title");
  const head = element("div", "", "modal-head"),
    title = element("h2", editing ? "编辑短剧" : "创建短剧");
  title.id = editing ? "edit-title" : "create-title";
  const close = element("button", "×", "cancel");
  close.setAttribute("aria-label", editing ? "关闭编辑弹窗" : "关闭创建弹窗");
  close.onclick = () => dialog.close();
  head.append(title, close);
  const form = element("form", "", "create");
  const field = (text, id, input) => {
    const label = element("label", text);
    label.htmlFor = id;
    input.id = id;
    form.append(label, input);
    return input;
  };
  const mode = field("创作模式", editing ? "edit-project-mode" : "project-mode", element("select"));
  mode.name = "mode";
  for (const [v, t] of [
    ["script", "剧本模式"],
    ["free", "自由模式"],
  ]) {
    const o = element("option", t);
    o.value = v;
    mode.append(o);
  }
  const scriptGroup = element("div", "", "create-script-fields"),
    row = element("div", "", "workflow-generation-row"),
    imp = element("button", "本地导入", "script-import"),
    choose = element("button", "素材库导入", "script-choose"),
    write = element("button", "创作剧本", "script-write"),
    clear = element("button", editing ? "撤销替换" : "移除剧本", "script-clear"),
    file = element("input"),
    picker = element("select", "", "script-picker"),
    selected = element("div", "", "meta script-selected");
  file.type = "file";
  file.accept = ".txt,.text,.md";
  file.hidden = true;
  file.setAttribute("aria-label", "导入剧本文件");
  picker.id = editing ? "edit-project-script" : "project-script";
  picker.setAttribute("aria-label", "选择剧本");
  picker.hidden = clear.hidden = true;
  for (const b of [imp, choose, write, clear]) b.type = "button";
  choose.hidden = !listScripts || !readScript;
  write.hidden = !writeScript;
  row.append(imp, choose, write, clear);
  scriptGroup.append(element("label", "剧本"), row, file, picker, selected);
  form.append(scriptGroup);
  const name = field("短剧标题", editing ? "edit-project-title" : "title", element("input"));
  name.name = "title";
  name.required = true;
  name.maxLength = 100;
  name.placeholder = "给这个故事起个名字";
  name.autofocus = true;
  name.value = info?.name || "";
  const aspect = field("画幅", editing ? "edit-project-aspect" : "aspect", element("select"));
  aspect.name = "aspect";
  for (const v of PROJECT_ASPECT_RATIOS) {
    const o = element("option", v);
    o.value = v;
    aspect.append(o);
  }
  aspect.value = info?.aspect_ratio || "16:9";
  const minutes = field("单集时长（分钟）", editing ? "edit-project-minutes" : "episode-minutes", element("input"));
  minutes.name = "episode_minutes";
  minutes.type = "number";
  minutes.min = 1;
  minutes.max = 30;
  minutes.step = 0.5;
  minutes.required = true;
  minutes.value = String(info?.episode_minutes ?? 3);
  const error = element("div", "", "error");
  error.setAttribute("role", "alert");
  const footer = element("footer", "", "footer"),
    cancel = element("button", "取消", "cancel"),
    submit = element("button", editing ? "保存" : "创建短剧", "primary");
  cancel.type = "button";
  submit.type = "submit";
  cancel.onclick = () => dialog.close();
  footer.append(cancel, submit);
  form.append(error, footer);
  dialog.append(
    head,
    element(
      "p",
      editing ? "修改短剧信息；需要更换剧本时重新导入，保存后保留原稿历史。" : "选择创作模式，填写标题、画幅和单集时长；剧本模式可以导入已有剧本，也可以创作新剧本。",
    ),
    form,
  );
  let filename = existingScript?.original_name || '', text = "", ticket = 0, keptExisting = !!existingScript, scriptChanged = false;
  mode.value = info?.creation_mode === '自由创作' ? 'free' : 'script';
  if (editing) selected.textContent = filename || '尚未导入剧本';
  const active = () => dialog.isConnected;
  const set = (providedName, body) => {
    if (typeof body !== 'string' || providedName && !body.trim()) throw Error('剧本不能为空');
    if (new Blob([body]).size > maxScriptBytes) throw Error(`剧本不能超过${maxScriptBytes/1024/1024}MB`);
    keptExisting = false; scriptChanged = true;
    filename = providedName;
    text = body;
    selected.textContent = filename;
    clear.hidden = !body;
    if (!name.value) name.value = filename.replace(/\.(txt|text|md)$/i, "");
  };
  mode.onchange = () => {
    scriptGroup.hidden = mode.value !== "script";
  };
  mode.onchange();
  clear.onclick = () => {
    ticket++;
    if (editing) {
      filename = existingScript?.original_name || ''; text = ''; keptExisting = !!existingScript; scriptChanged = false;
      selected.textContent = filename || '尚未导入剧本'; clear.hidden = true;
    } else set("", "");
    file.value = "";
    picker.value = "";
  };
  imp.onclick = () => file.click();
  write.onclick = () => {
    const values = { title: name.value.trim(), aspect_ratio: aspect.value, episode_minutes: Number(minutes.value) };
    dialog.close();
    writeScript(values);
  };
  file.onchange = async () => {
    const n = ++ticket;
    try {
      const f = file.files?.[0];
      if (!f) return;
      if (!/\.(txt|text|md)$/i.test(f.name)) throw Error("请选择TXT或Markdown剧本");
      if (f.size > maxScriptBytes) throw Error(`剧本不能超过${maxScriptBytes/1024/1024}MB`);
      const body = await f.text();
      if (active() && n === ticket) set(f.name, body);
    } catch (e) {
      error.textContent = e.message;
    }
  };
  choose.onclick = async () => {
    const n = ++ticket;
    try {
      const assets = await listScripts();
      if (!active() || n !== ticket) return;
      picker.replaceChildren(element("option", "请选择剧本"));
      picker.firstChild.value = "";
      for (const a of assets.filter((a) => a.category === "scripts")) {
        const o = element("option", a.originalName);
        o.value = a.id;
        picker.append(o);
      }
      picker.hidden = false;
      error.textContent = assets.some(a => a.category === "scripts") ? "" : "素材库暂无剧本，请先在片库的素材 / 剧本中导入";
    } catch (e) {
      error.textContent = e.message;
    }
  };
  picker.onchange = async () => {
    const n = ++ticket;
    try {
      if (!picker.value) return;
      const body = await readScript(picker.value);
      if (active() && n === ticket)
        set(picker.selectedOptions[0].textContent, body);
    } catch (e) {
      error.textContent = e.message;
    }
  };
  form.onsubmit = async (event) => {
    event.preventDefault();
    error.textContent = "";
    if (mode.value === "script" && !text.trim() && !keptExisting && (!editing || info.creation_mode !== "剧本" || scriptChanged)) {
      error.textContent = "请导入或选择剧本";
      return;
    }
    submit.disabled = true;
    try {
      const basic_info = {name: name.value.trim(), creation_mode: mode.value === 'script' ? '剧本' : '自由创作', aspect_ratio: aspect.value, episode_minutes: Number(minutes.value)};
      await save(editing ? {basic_info, ...(mode.value === 'script' && scriptChanged && text.trim() ? {source:{text, original_name:filename}} : {})}
        : {basic_info:{...basic_info, original_script_filename:mode.value === 'script' ? filename : '', original_script:mode.value === 'script' ? text : ''}});
      dialog.close();
    } catch (e) {
      error.textContent = e.message;
    } finally {
      submit.disabled = false;
    }
  };
  root.append(dialog);
  dialog.addEventListener(
    "close",
    () => {
      ticket++;
      dialog.remove();
    },
    { once: true },
  );
  showPanelDialog(dialog);
  return dialog;
}

export const newScriptDraft = () => ({ requirement: "", title: "", body: "", written: false, aspect_ratio: "16:9", episode_minutes: 3, draft_id: null, started_at: 0, saved: null, creation: null });

/** 剧本创作页：state由外层持有，离开页面或切换页面后内容仍在；销毁只停止查询，不中断后台创作。 */
export function renderScriptWriter(root, { state, request, createProject, back, confirm = message => root.ownerDocument.defaultView.confirm(message), pollMs = 2000 }) {
  let alive = true, timer = null, starting = false, saving = false, failure = "";
  const headers = { "Content-Type": "application/json", "X-Drama-Request": "1" };
  const heading = element("div", "", "library-heading"), backButton = element("button", "←", "back");
  backButton.type = "button";
  backButton.setAttribute("aria-label", "返回上一页");
  backButton.onclick = () => back();
  heading.append(backButton, element("h2", "创作剧本"));
  const form = element("form", "", "script-writer");
  const field = (parent, text, key, input) => {
    const label = element("label", text);
    input.id = `script-writer-${key}`;
    label.htmlFor = input.id;
    input.value = String(state[key]);
    input.oninput = () => { state[key] = input.type === "number" ? Number(input.value) : input.value; paint(); };
    parent.append(label, input);
    return input;
  };
  const requirement = field(form, "创作要求", "requirement", element("textarea"));
  requirement.maxLength = 10000;
  requirement.placeholder = "例如：古装悬疑，女主是仵作，查一桩连环案，结局反转；一共 3 集，对白精炼。";
  const aspect = element("select");
  for (const value of PROJECT_ASPECT_RATIOS) {
    const option = element("option", value);
    option.value = value;
    aspect.append(option);
  }
  const options = element("div", "", "script-writer-options"), aspectCell = element("div"), minutesCell = element("div");
  field(aspectCell, "画幅", "aspect_ratio", aspect);
  const minutes = element("input");
  minutes.type = "number"; minutes.min = 1; minutes.max = 30; minutes.step = 0.5;
  field(minutesCell, "单集时长（分钟）", "episode_minutes", minutes);
  options.append(aspectCell, minutesCell);
  const actions = element("div", "", "workflow-generation-row"), generate = element("button", "", "primary script-generate"),
    stop = element("button", "停止", "script-stop"), progress = element("p", "", "meta");
  generate.type = stop.type = "button";
  progress.setAttribute("role", "note");
  actions.append(generate, stop);
  const result = element("section", "", "script-writer-result");
  const title = field(result, "短剧标题", "title", element("input"));
  title.maxLength = 100;
  const body = field(result, "剧本（可直接修改）", "body", element("textarea"));
  body.className = "script-writer-body";
  const save = element("button", "", "primary script-save");
  save.type = "button";
  result.append(save, element("p", "剧本会存入素材库，并用它创建短剧。", "meta"));
  const error = element("div", "", "error");
  error.setAttribute("role", "alert");
  form.onsubmit = event => event.preventDefault();
  form.append(options, actions, progress, result, error);
  root.replaceChildren(heading, form);

  const paint = () => {
    const running = !!state.draft_id, busy = running || starting || saving;
    for (const input of [requirement, aspect, minutes, title, body]) input.disabled = busy;
    generate.disabled = busy || !state.requirement.trim();
    generate.textContent = running || starting ? "正在创作…" : state.body ? "重新创作" : "开始创作";
    stop.hidden = !running;
    progress.hidden = !running;
    if (running) progress.textContent = `已用 ${Math.max(0, Math.round((Date.now() - state.started_at) / 1000))} 秒，篇幅越长越久，可以先去别的页面。`;
    result.hidden = !state.written || running;
    save.disabled = busy || !state.title.trim() || !state.body.trim();
    save.textContent = saving ? "正在保存并创建…" : "保存并创建短剧";
    error.textContent = failure;
  };
  const poll = async () => {
    const id = state.draft_id;
    try {
      const { draft } = await request(`library/script-drafts/${encodeURIComponent(id)}`);
      if (!alive || state.draft_id !== id) return;
      if (draft.status !== "running") {
        state.draft_id = null;
        if (draft.status === "completed") {
          state.title = title.value = draft.title || state.title;
          state.body = body.value = draft.body;
          state.written = true;
        } else if (draft.status === "failed") failure = `创作失败：${draft.error}`;
      }
    } catch (cause) {
      if (!alive || state.draft_id !== id) return;
      state.draft_id = null;
      failure = cause.message;
    }
    paint();
    if (state.draft_id) timer = setTimeout(poll, pollMs);
  };
  generate.onclick = async () => {
    if (state.body && !confirm("重新创作会替换当前剧本，是否继续？")) return;
    starting = true;
    failure = "";
    paint();
    try {
      const { draft } = await request("library/script-drafts", { method: "POST", headers, body: JSON.stringify({ requirement: `${!state.written && state.title.trim() ? `剧名：${state.title.trim()}\n` : ""}${state.requirement}`, episode_minutes: state.episode_minutes }) });
      state.draft_id = draft.id;
      state.started_at = Date.now();
    } catch (cause) { failure = cause.message; }
    starting = false;
    if (!alive) return;
    paint();
    if (state.draft_id) timer = setTimeout(poll, pollMs);
  };
  stop.onclick = async () => {
    const id = state.draft_id;
    state.draft_id = null;
    clearTimeout(timer);
    paint();
    try { await request(`library/script-drafts/${encodeURIComponent(id)}`, { method: "DELETE", headers }); }
    catch (cause) { if (alive) { failure = cause.message; paint(); } }
  };
  save.onclick = async () => {
    saving = true;
    failure = "";
    paint();
    try {
      const name = state.title.trim(), filename = `${name.replace(/[\\/\x00-\x1f]/g, "_")}.txt`;
      // 创建失败后重试：内容没变就沿用已入库的剧本和同一个创建请求，不重复保存或创建。
      const script = JSON.stringify([filename, state.body]);
      if (state.saved !== script) {
        await request("library/scripts", { method: "POST", headers, body: JSON.stringify({ originalName: filename, body: state.body }) });
        state.saved = script;
      }
      const basic_info = { name, creation_mode: "剧本", aspect_ratio: state.aspect_ratio, episode_minutes: state.episode_minutes, original_script_filename: filename, original_script: state.body };
      const key = JSON.stringify(basic_info);
      if (state.creation?.key !== key) state.creation = { key, id: crypto.randomUUID() };
      await createProject({ basic_info }, state.creation.id);
    } catch (cause) {
      failure = state.saved ? `剧本已在素材库，创建短剧失败：${cause.message}` : cause.message;
    }
    saving = false;
    if (alive) paint();
  };
  paint();
  if (state.draft_id) void poll();
  return () => { alive = false; clearTimeout(timer); };
}
