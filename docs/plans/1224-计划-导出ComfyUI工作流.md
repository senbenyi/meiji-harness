# 导出ComfyUI工作流

- 类型：新功能（完整流程：新增只读导出，涉及至少 3 个文件）
- 目标：在视频提示词步骤按已保存提示词导出可拖进 ComfyUI 的 MiniMax H3 工作流，并按当前 GPU 已下载的官方 Turbo LoRA 写入对应文件。
- 非目标：不改接口出片、提示词生成和 TXT 导出；不叠加风格/人物等其他 LoRA；不把 larryvrh 自定义节点 LoRA 写入官方模板；不在导出时下载权重。

## 验收标准与调研结论
| AC | 输入/状态 → 可观测结果 | 判定 | 依据 |
|---|---|---|---|
| AC-1 | 已有提示词 → 步骤内出现 LoRA 选择和“导出全部 ComfyUI”；多集且本集有提示词时另有“导出本集 ComfyUI”；没有提示词时不出现 | 已确认可做 | 现有 TXT 导出已按同样范围显示 |
| AC-2 | 选择官方 Turbo 后导出 → ZIP 内每片一份官方模板 JSON：文生用 T2V、首尾帧用 I2V、多模态用 R2V；提示词、时长、H3 原生宽高与短剧一致 | 已确认可做 | 分片 mode 为 text/first_frame/reference；官方模板已下载 |
| AC-3 | 官方 Turbo：文生/首尾帧写入 `minimax_h3_fl2v_turbo_8step_v1.0_comfyui_bf16.safetensors` 并打开 turbo、8 步；多模态写入 `minimax_h3_ref2v_turbo_4step_v0.1_comfyui_bf16.safetensors` 并打开 turbo、4 步。选择不使用 LoRA 时关闭 turbo | 已确认可做 | GPU 上这两份文件已下完并链到 `ComfyUI/models/loras/` |
| AC-4 | 首尾帧 ZIP 含首帧和可选尾帧；多模态按 `<Picture N>` / `<Audio N>` 顺序放入 input 文件，JSON 的 LoadImage/LoadAudio 指向这些文件名 | 已确认可做 | 提示词保存了 reference_images 与 voice_references |
| AC-5 | 范围内没有提示词、集不存在或 LoRA 参数无效 → 报错，不生成空包；没有提示词的分片跳过 | 已确认可做 | 与 TXT 导出失败口径一致；ComfyUI 不能用“尚未生成”占位 JSON |

## 调用链与证据
面板链接 → harness-http `GET /api/drama/production-comfy` → ProductionService.exportComfy → 读取提示词/图片/音频 → 填写官方模板 → ZIP。

| 来源 | 支持的结论 |
|---|---|
| `production_routes.js` production-prompts | 只读下载已有相同鉴权与 Content-Disposition |
| `video_prompt/runtime/export.js` | 按集和分片顺序收集已保存提示词 |
| `clip.mode` | 决定 T2V / I2V / R2V |
| GPU `models/loras` | 当前只有上述两份 Turbo LoRA |
| 官方 T2V/I2V 子图 widgets | turbo_mode、lora_name、turbo_steps 可直接改 |
| 官方 R2V | 单图 `LoraLoaderModelOnly` + Turbo 开关；参考图为 LoadImage |

影响分析：`exportPrompts` 为 UNKNOWN，源码确认仅路由调用。`promptsText` 与 `ProductionService` 为 CRITICAL，本次不改已有方法，只新增只读导出。`createProductionRoutes` 图谱未找到，源码确认仅 `project_routes.js` 使用。

## 问题
当前只能导出提示词 TXT，不能把分片交给其他已部署 MiniMax H3 的 ComfyUI。

## 待用户决定
无。LoRA 仅提供当前已下载的官方 Turbo，以及不使用 LoRA。

## 改动
1. `projects/drama/src/node_box/video_prompt/templates/*.json` — 收入官方 T2V/I2V/R2V 模板 → AC-2
2. `projects/drama/src/node_box/video_prompt/runtime/comfy_export.js`（新增）— 按分片填模板、收集素材、打 ZIP → AC-2 至 AC-5
3. `projects/drama/src/node_box/shared/production/service.js` — 新增 `exportComfy` → AC-2
4. `projects/drama/src/harness_server/production_routes.js` — `GET /api/drama/production-comfy` → AC-2
5. `projects/drama/src/client/project-document-view.js`、`client/ui/project-ui.css` — LoRA 选择与导出链接 → AC-1
6. `projects/drama/tests/comfy-export.test.js`、`project-document-ui.test.js` → 全部 AC
7. `projects/drama/AGENTS.md` — 同步口径

验证：`npm run test:drama` 基线 414 通过、0 失败；改后无新增失败。浏览器检查选择与下载。`git diff --check`。

## 验证结果
- `npm run test:drama`：改后 418 通过、0 失败、0 取消（基线 414，新增 4 条）。
- `git diff --check` 无输出。
- 浏览器：测试数据页面可见 LoRA 选择和“导出全部 ComfyUI”，切换“不使用 LoRA”后链接带 `lora=none`；无提示词时不显示。本机没有可打开的真实短剧，未做真实 ZIP 下载。
- GitNexus detect-changes：6 文件、4 符号，风险 critical（`ProductionService` 在公共链路）；本次只新增只读导出。索引已更新。
- AC-1 至 AC-5 通过，详见 `docs/implement/1224-实施-导出ComfyUI工作流.md`。
