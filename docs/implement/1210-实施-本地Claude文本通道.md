# 本地Claude文本通道实施记录

## 已修改文件
- `projects/drama/src/settings/model-settings.js` — 文本模型新增 `claude-local`（Claude（本地）），默认仍 GPT，主 Agent 选项不变。
- `projects/drama/tests/model-settings.test.js` — 新增 Claude 选项保存、请求体与切换用例。
- 外部服务 `server/drama-server`：
  - 新增 `src/claude-client.js` — 每次请求在临时目录运行 `claude -p`（stream-json），系统提示 + 对话记录输入，文本增量流式，工具调用即返回 tool_calls，未登录 401，取消/退出清理子进程与临时目录，不带入宿主 `CLAUDE*` 环境变量。
  - 新增 `src/claude-tools-mcp.js` — 只声明调用方工具的最小 stdio MCP，不执行工具。
  - `src/server.js` — codex-gpt 分支泛化为本地 CLI 通道表（codex-gpt → Codex，claude-local → Claude），队列/超时/取消/SSE 逻辑共用。
  - `src/index.js` — 注入 `createClaudeClient()`。
  - 补充：子进程默认 `CLAUDE_CODE_MAX_OUTPUT_TOKENS=128000`（可覆盖），避免剧本改编整稿 submit 超出 CLI 默认输出上限。
  - `tests/claude-client.test.js`、`README.md`、`.env.example` — 测试与说明（CLAUDE_BIN、CLAUDE_TEXT_MODEL）。

## 验收标准核对
| AC | 状态 | 验证方式与证据 |
|---|---|---|
| AC-1 | 通过 | model-settings 用例：选项顺序、保存重开、session 不含 Claude |
| AC-2 | 通过 | 用例断言请求体 model=claude-local |
| AC-3 | 通过 | claude-client 用例：系统提示、对话记录、隔离参数、HTTP 分流与 SSE |
| AC-4 | 通过 | 用例：两个并行 tool_use 返回 tool_calls；未注册工具拒绝；续接记录 |
| AC-5 | 通过 | 用例：未登录 401、未找到、崩溃、取消；真实 CLI 返回 401 |
| AC-6 | 未验收 | 本机 claude CLI 未登录 |

## 测试
- drama-server：基线 64 → 70，全部通过，cancelled=0。
- 根 `npm test`：全部通过（65/25/11/42/7/320），无失败、无 cancelled。
- `git diff --check` 两仓库通过；GitNexus detect-changes 显示 critical/105 文件，来自工作区既有未提交改动，本次仅改 modelOptions 常量与测试；索引已更新。

## 人工待办
- 在终端运行 `claude` 完成登录（Claude Code CLI 与桌面端登录不共用）。
- 重启 drama-server（当前由另一个终端的 `npm start` 运行）与 Harness（`npm run restart -- drama`），设置页文本模型选择“Claude（本地）”。
