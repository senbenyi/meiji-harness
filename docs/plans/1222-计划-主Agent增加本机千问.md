# 主 Agent 增加本机千问

- 类型：小改动（1 个源码文件、1 个测试文件）
- 目标：设置页“主 Agent”可选「千问（本机）」`qwen-local`，与文本模型使用同一配置。
- 非目标：不改主 Agent 默认模型（仍为 GPT）和当前已保存的选择；不改文本、图片、视频选项；不改 drama-server。

## 验收标准
| AC | 输入/状态 → 可观测结果 |
|---|---|
| AC-1 | 设置页主 Agent 选项 → GPT、Claude（本地）、Grok（本地）、千问（本机） |
| AC-2 | 新环境的主 Agent 默认值 → 仍为 `codex-gpt` |
| AC-3 | 选择千问（本机） → 向 Harness 登记 `qwen-local`，上下文 65,536、输出 32,768，并设为主 Agent 默认模型 |
| AC-4 | 主 Agent 形式的流式、带工具请求 → drama-server 经本机 Ollama 返回工具调用 |

## 影响范围
`modelOptions.session` 由 settingsSpec（校验与默认值，取首项）、`main_agent/settings/main-agent.js`（登记名称与上限）、设置页渲染读取，新增项放末尾，均无需改动。GitNexus 见验证结果。

## 改动
1. `projects/drama/src/settings/model-settings.js` — session 列表末尾增加 `qwenLocal` → AC-1/2/3
2. `projects/drama/tests/model-settings.test.js` — 更新主 Agent 选项断言，增加上限断言 → AC-1/3

验证：根 `npm test` 不新增失败；真实请求核对 AC-4。

## 验证结果
- AC-1/2/3：model-settings 单测通过；用设置服务保存 session=qwen-local，登记的模型 ID、名称、上限与默认模型均正确，保存前默认仍为 codex-gpt。
- 沙箱（Linux）内根 `npm test`：drama 387/388，唯一失败为字幕渲染原生组件缺少 Linux 版本，去掉本次改动后同样失败。
- 本机（macOS，2026-12-22）根 `npm test`：退出码 0，共 540 项全部通过，失败、取消、跳过均为 0。各套件通过数：http-client 67、prompt-composer 25、setting 11、task 42、工程测试 7、drama 388；production-pipeline 在本机通过，沙箱中的唯一失败未出现。
- AC-4：直接向 `127.0.0.1:11435/v1/chat/completions` 发流式、带工具请求（`qwen-local`，max_tokens=32768，未传 tool_choice），两轮均为 HTTP 200：
  - 第一轮 25.8 秒（发起前模型未载入 Ollama，含载入时间），`finish_reason=tool_calls`，工具参数为合法 JSON，字段与类型符合定义。
  - 回传工具结果后第二轮 1.8 秒（首包 0.9 秒），`finish_reason=stop`，回复与工具结果一致。
  - 请求由脚本按主 Agent 的形式发出，未经 Harness 会话；真实主 Agent 的长提示词与完整工具集未验证。
- GitNexus：更新前索引过期。`detect-changes --scope all` 覆盖整个工作区（含其他未提交改动）：14 个文件、3 个符号、500 条流程，风险 critical。其中 `model-settings.js` 标记的是 `beforeSave`，差异中该函数内容未改；`modelOptions` 不在图谱中，影响查询为 UNKNOWN，影响范围以源码核对为准。
- `analyze --index-only` 成功（30.9 秒），索引已是最新；分析器提示部分流程因上限未收录。
- 重启：经用户同意，Harness 于 2026-12-22 16:19:18 用 `npm run restart -- drama` 重启，3080 正常监听，日志无错误。16:19:29 主 Agent 设置由 `claude-local` 变为 `qwen-local`；写入入口只有设置页接口，非本次验证操作，说明运行中的服务已接受该选项。
- 待办：设置页选项的实际显示（需登录）、千问在 Harness 会话中的真实主 Agent 运行尚未验证。
