# 导出ComfyUI工作流实施记录

## 已修改文件
- `projects/drama/src/node_box/video_prompt/templates/video_minimax_h3_{t2v,i2v,r2v}.json`（新增）— 收入官方 MiniMax H3 模板
- `projects/drama/src/node_box/video_prompt/runtime/comfy_export.js`（新增）— 按分片模式填写模板、收集素材、打 ZIP
- `projects/drama/src/node_box/shared/production/service.js` — 新增 `exportComfy`
- `projects/drama/src/harness_server/production_routes.js` — 新增 `GET /api/drama/production-comfy`
- `projects/drama/src/client/project-document-view.js`、`client/ui/project-ui.css` — LoRA 选择与导出链接
- `projects/drama/tests/comfy-export.test.js`（新增 3 条）、`project-document-ui.test.js`（新增 1 条）
- `projects/drama/AGENTS.md` — 同步口径

## 验收标准核对
| AC | 状态 | 验证方式与证据 |
|---|---|---|
| AC-1 | 通过 | UI 测试覆盖无提示词、单集、多集、本集无提示词；浏览器在测试数据页面看到默认“官方 Turbo LoRA”和“导出全部 ComfyUI”，无提示词时不出现 |
| AC-2 | 通过 | 模板填写测试核对文生提示词、时长、16:9 为 1344×768、9:16 为 768×1344；接口测试 ZIP 内 JSON 提示词与已保存正文一致 |
| AC-3 | 通过 | 模板测试：Turbo 时文生/首尾帧写入 fl2v 8 步 LoRA 并打开 turbo，多模态写入 ref2v 4 步；`lora=none` 关闭 turbo。浏览器切换“不使用 LoRA”后链接带 `lora=none` |
| AC-4 | 通过 | 素材测试：首尾帧 ZIP 含 `input/clip1_first.png`，多模态含参考图和音频，JSON 的 LoadImage/LoadAudio 指向这些文件名 |
| AC-5 | 通过 | 接口测试：无提示词、集不存在、LoRA 参数无效均报错；缺提示词的分片跳过并写入使用说明 |

## 测试
基线 drama 414 通过、0 失败；改动后 418 通过、0 失败、0 取消（新增 4 条）。`git diff --check` 无输出。
浏览器检查使用测试数据页面：LoRA 默认官方 Turbo，切换后链接变为 `lora=none`；多集出现“导出本集 ComfyUI”；没有提示词时不显示导出控件。当前本机 `~/.dsh/storages/drama/projects` 没有可打开的真实短剧，片库因缺失 `project.json` 读取失败，因此未在真实短剧上下载 ZIP。接口下载由测试覆盖。
GitNexus detect-changes：6 个已跟踪文件、4 个符号（含新增 `exportComfy`），风险 critical，来自 `ProductionService` 位于公共链路；本次只新增只读导出，已有方法未改，全量 drama 测试覆盖。索引已更新：24,328 节点、354,584 边、533 流程；流程提取有预算截断，未把未显示流程当作无影响。

## 人工待办
- 已重启 Harness，新前端已加载。
- 在已部署 MiniMax H3 的 ComfyUI 中运行导出 JSON 时，需要同名 Turbo LoRA；当前 GPU 仍是 fp16 视频 VAE，官方模板扫描的 int8 视频 VAE 和 latent upscaler 未安装。
- git 提交由用户完成。
