# 本地Claude文本通道

- 类型：新功能
- 目标：Drama 文本模型新增“Claude（本地）”选项，经 drama-server 调用本机已登录的 Claude Code CLI（`claude -p`），与现有 GPT（Codex）通道并存、可在设置页切换。
- 非目标：不删除或改动 Codex 通道行为；不改主 Agent 会话模型（session 仍只有 GPT）；不新增 Anthropic API Key 通道；不读取、转存 Claude 登录令牌。

## 验收标准与调研结论
| AC | 输入/状态 → 可观测结果 | 状态 | 依据或缺口 |
|---|---|---|---|
| AC-1 | 设置页文本模型下拉 → 出现 GPT、Claude（本地）、Qwen；选 Claude 保存后重开仍为 Claude；session 选项不变 | 未确认 | `projects/drama/src/settings/model-settings.js` modelOptions.text |
| AC-2 | 文本模型为 claude-local 时，盒子 `complete/turn` 请求体 model=claude-local 发往 drama-server | 未确认 | `packages/http-client` 透传 model；drama 无其他分支 |
| AC-3 | drama-server 收到 model=claude-local → 启动 `claude -p`，system/developer 进系统提示，历史转为对话记录，返回 OpenAI chat.completion（含流式） | 未确认 | `server/drama-server/src/server.js` 现仅对 codex-gpt 分流 |
| AC-4 | 请求带 tools 且模型调用工具 → 返回 finish_reason=tool_calls 与原工具名/参数，服务内不执行工具；下一轮带 tool 结果可继续 | 未确认 | `src/node_box/shared/agent/model_loop.js:20` 使用 tools+toolChoice:auto |
| AC-5 | Claude 未登录/未安装/取消/超时 → 返回明确错误（401/502/499/504）并清理子进程与临时目录 | 未确认 | 沿用 server.js 队列、超时、取消机制 |
| AC-6 | 本机真实调用：登录后一次纯文本与一次工具调用成功 | 未验收 | 当前本机 `claude auth status` 为 loggedIn=false，需用户先登录 |

## 调用链与证据
盒子 model_loop → `packages/http-client` chatParameters（model 透传）→ llm-http POST `127.0.0.1:11435/v1/chat/completions` → drama-server `server.js`：`model==='codex-gpt'` 走 `completeCodex`（codex app-server 子进程），其余转发 Ollama 上游。

| 来源（文件:行） | 支持的结论 |
|---|---|
| projects/drama/src/settings/model-settings.js:5-11 | 选项目录唯一来源，GPT 值为 codex-gpt |
| projects/drama/src/harness_server/project_routes.js:52 | 设置页从 modelOptions 渲染，无需改 UI |
| server/drama-server/src/server.js:202-232 | Codex 分流、流式 SSE、tool_calls 输出格式，可复用 |
| server/drama-server/src/codex-client.js | 工具由调用方执行：模型发起工具调用即结束本轮并返回 toolCalls |
| 实测 `claude -p --output-format stream-json --mcp-config` | init 事件列出临时 MCP 工具 `mcp__caller__<name>`；`--safe-mode` 会去掉 MCP，不可用 |

## 问题
| AC | 预期 | 实际 | 根因 |
|---|---|---|---|
| AC-1~5 | 可选 Claude | 只有 Codex 与 Qwen | 未实现 |

## 待用户决定
无（需用户在终端执行 `claude` 登录一次，属于人工待办）。

## 改动
### 阶段 1：drama-server Claude 通道（外部服务仓库 server/drama-server）
1. 新增 `src/claude-client.js` — `createClaudeClient({executable=CLAUDE_BIN||'claude', model=CLAUDE_TEXT_MODEL})`：临时目录中以 `-p --output-format stream-json --include-partial-messages --verbose --tools "" --setting-sources "" --strict-mcp-config --disable-slash-commands --no-session-persistence --permission-prompts none --system-prompt` 运行，提示从 stdin 写入；`claudeMessages` 校验并转换消息；文本增量回调 onText；见到 assistant tool_use（`mcp__caller__*`）在消息结束时返回 toolCalls 并结束进程；result 事件取最终文本；未登录映射 401。→ AC-3/4/5
2. 新增 `src/claude-tools-mcp.js` — 最小 stdio MCP 服务，只声明调用方工具，tools/call 不返回结果（工具由 HTTP 调用方执行）。→ AC-4
3. `src/server.js` — 将 codex-gpt 分支泛化为本地 CLI 通道表 `{codex-gpt: completeCodex, claude-local: completeClaude}`，backend 名称随之区分。`src/index.js` 注入 `createClaudeClient()`。→ AC-3
4. `tests/claude-client.test.js`、`tests/server.test.js` 补测试；`.env.example`/README 补 CLAUDE_BIN、CLAUDE_TEXT_MODEL 说明。

验证：`npm test`（drama-server）— 新增用例通过，原用例不新增失败。

### 阶段 2：Drama 设置选项
1. `projects/drama/src/settings/model-settings.js:modelOptions.text` — `[gpt, qwen]` → `[gpt, {value:'claude-local', label:'Claude（本地）'}, qwen]`，默认仍 GPT。→ AC-1/2
2. `projects/drama/tests/model-settings.test.js` — 增加 Claude 选项保存/请求体断言。

验证：根 `npm test` 不新增失败；重启 drama-server 与 Harness，设置页可见并可切换。

## 验证结果
- AC-1/2 通过：model-settings 新用例（选项、保存重开、请求体 model=claude-local、切回 codex-gpt）。
- AC-3/4/5 通过：drama-server `tests/claude-client.test.js` 6 例（模拟 CLI）；真实 `claude` 可执行文件经本客户端启动、加载临时 MCP 后返回 401 未登录，说明参数与链路可用。
- AC-6 未验收：本机 Claude Code CLI 未登录（`claude auth status` loggedIn=false），待用户登录并重启 drama-server 后真实调用。
- drama-server `npm test` 70/70；根 `npm test` 全部通过（65+25+11+42+7+320），cancelled=0；`git diff --check` 通过。

## 补充（小改动）：剧本改编整稿输出上限
- 类型：小改动
- 目标：剧本改编一次 submit 整稿（全部章节全文），Claude Code 默认单次输出上限较低（超出报 max_output_tokens），子进程需放开上限。
- 改动：`server/drama-server/src/claude-client.js` childEnv — 保留调用方设置的 `CLAUDE_CODE_MAX_OUTPUT_TOKENS`；未设置时默认 128000（CLI 按模型上限自动截取）。→ AC-7
- AC-7：子进程环境含 CLAUDE_CODE_MAX_OUTPUT_TOKENS（默认 128000，可被服务环境覆盖），其他 CLAUDE* 宿主变量仍不带入。
- 验证：drama-server `npm test`；根 `npm test`。
- 验证结果：drama-server `npm test` 70/70 通过（AC-7 用例覆盖默认与覆盖值）；Drama 仓库无改动，根测试不受影响。剧本改编真实调用仍待 CLI 登录后验收。

## 补充（小改动）：主 Agent 也可选本地 Claude
- 类型：小改动
- 目标：用户要求主 Agent 会话模型也可选 Claude（本地）。主 Agent 由 Harness 经 `openai-completions` 调同一 drama-server 地址，model id 即 `claude-local`，服务端已支持流式与工具调用，无需改服务。
- 改动：
  1. `projects/drama/src/settings/model-settings.js:modelOptions.session` — `[gpt]` → `[gpt, claude]`，默认仍 GPT；text 复用同一 claude 选项常量。→ AC-8
  2. `projects/drama/src/main_agent/settings/main-agent.js:configureMainAgent` — 模型显示名由固定 'GPT' → 按 modelOptions.session 中的 label。→ AC-8
  3. 测试：`tests/main-agent.test.js`、`tests/model-settings.test.js` 更新。
- AC-8：保存 session=claude-local → Harness provider 模型 id=claude-local、名称“Claude（本地）”，agent-default-model 指向 claude-local；session 选项含 GPT 与 Claude。
- 验证：根 `npm test`；重启 Harness 后设置页主 Agent 下拉可见。
- 验证结果：main-agent/model-settings 用例 8/8；根 `npm test` 全部通过（65/25/11/42/7/321），cancelled=0；Harness 已重启。主 Agent 真实走 Claude 仍待 CLI 登录、重启 drama-server 后验收。
