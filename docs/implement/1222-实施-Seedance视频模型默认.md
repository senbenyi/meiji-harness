# Seedance 视频模型默认实施记录

## 已修改文件
- `packages/http-client/src/llm-server/params.js` — Seedance 请求参数与接口选择
- `packages/http-client/src/llm-server/client.js` — 站内下载地址按服务地址补全
- `projects/drama/src/settings/model-settings.js` — Seedance 选项置首，videoUsesReferences
- `projects/drama/src/node_box/video_render/runtime/executor.js`、新增 `text_prompt.js` — 选 Seedance 时发送前把提示词转成纯文字
- `packages/http-client/tests/models.test.js`、`projects/drama/tests/` 下的 model-settings、asset-preparation、h3-prompt、memory、production-executors、production-resume、production-pipeline 与 helpers/production-fixture
- `projects/drama/AGENTS.md`

## 验收标准核对
| AC | 状态 | 验证方式与证据 |
|---|---|---|
| AC-1 | 通过 | 单测：新目录默认 doubao-seedance-2.5，可保存为 MiniMax-H3 |
| AC-2 | 通过 | 单测核对路径与请求体 |
| AC-3 | 通过 | asset-preparation 新增全流程用例：前面步骤的产物不变，请求只含文字且没有参考编号 |
| AC-4 | 通过 | 单测核对站内路径与外部地址 |
| AC-5 | 未验收 | 等待重启时修改 ~/.dsh/storages/drama/models.json |
| AC-6 | 通过 | 见下 |

## 测试
- http-client：66 → 67 通过，0 失败。
- drama：385 通过、1 失败 → 387 通过、1 失败，0 取消。失败的是同一项全流程测试，停在分集导出：测试在 Linux 环境运行，缺少 @napi-rs/canvas 的 Linux 二进制，与本次改动无关；在 Mac 上未运行。
- 未真实调用 Seedance。

## 人工待办
- 重启 drama-server 和 Harness，并把已保存的视频模型改为 Seedance。
- Seedance 的实际效果需真实出片确认；没有参考图，人物长相可能前后不一致。
- GitNexus 索引未更新（执行环境无法安装）。
