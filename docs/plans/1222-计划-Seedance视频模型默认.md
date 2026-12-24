# Seedance 视频模型默认

- 类型：新功能，完整流程（公共客户端、模型设置、视频执行器、测试）。
- 目标：drama 接入 drama-server 的 `POST /v1/videos/seedance`（doubao-seedance-2.5），并设为视频模型默认值。
- 非目标：不改分片时长规则和 H3 提示词结构；不删除 MiniMax H3；不真实调用模型；不提交 git。

## 验收标准与调研结论
| AC | 输入/状态 → 可观测结果 | 状态 | 依据或缺口 |
|---|---|---|---|
| AC-1 | 新环境的视频模型默认值 → doubao-seedance-2.5，设置页可切回 MiniMax H3 | 已确认 | model-settings.js 默认取 options 首项 |
| AC-2 | 选 Seedance、任意分片 → 请求 /v1/videos/seedance，720P，时长与画幅取自分片 | 已确认 | params.js 原先只接受 MiniMax-H3 |
| AC-3 | 选 Seedance → 前面的步骤和已保存的提示词不变；视频生成只发文字，参考编号换成名称并补上外观、声线文字，不发送图片和音色 | 已确认 | 平台文档只有一个 image_url，且须公网 https；drama 的参考图和音色在本机，以 data URL 发送 |
| AC-4 | 服务返回站内下载路径 → 按服务地址补全后下载 | 已确认 | client.js 原先只接受完整地址 |
| AC-5 | 本机已保存的设置改为 Seedance | 未验收 | 旧代码读到未知模型会让全部设置读取报错，须与重启一起做 |
| AC-6 | 根 npm test 不新增失败 | 已确认 | 见验证结果 |

## 调用链与证据
video_render/runtime/executor.js → models.generateVideo（model-settings.js）→ http-client videoParameters → drama-server → 平台。
GitNexus 在本次执行环境无法安装（npm 源被拒），影响范围用文本检索核对：generateVideo 只由视频执行器调用，videoParameters 只由 client.js 调用。

## 待用户决定
无。用户已选定：全部分片用 Seedance，不带参考图；视频生成之前的步骤不改。

## 改动
1. `packages/http-client/src/llm-server/params.js` — 新增 seedancePayload，按模型选择接口 → AC-2
2. `packages/http-client/src/llm-server/client.js` — 补全站内下载地址 → AC-4
3. `projects/drama/src/settings/model-settings.js` — 新增选项并置首；videoUsesReferences 标明模型能否用参考素材 → AC-1/3
4. `video_render/runtime/executor.js`、新增 `video_render/runtime/text_prompt.js` — 发送前把提示词转成纯文字 → AC-3
5. 测试与 `projects/drama/AGENTS.md`

## 验证结果
见 `docs/implement/1222-实施-Seedance视频模型默认.md`。
