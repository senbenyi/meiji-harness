# 字幕canvas按需加载

- 类型：小改动
- 目标：`@napi-rs/canvas` 只在实际烧录字幕时加载，与字幕无关的模块和测试不再因缺少原生绑定而无法加载。
- 非目标：不改字幕渲染效果、字体选择、SRT解析和剪辑/导出流程；不重装依赖。

## 背景
`projects/drama/src/node_box/shared/media/subtitles.js` 在模块顶层静态导入 `@napi-rs/canvas`。该文件经 `timeline_renderer.js` → `editing`/`delivery` 执行器 → `node_box/registry.js` 被大部分模块间接加载。原生绑定与当前平台不匹配时（如在 Linux 中使用 macOS 安装的 node_modules），36 个测试文件中有 17 个整体加载失败（149 通过 / 17 文件失败），规则、记忆、分镜等与字幕无关的测试也无法执行。

## 影响范围
GitNexus 本次不可用（索引位于本机 `~/.gitnexus/indexes`，当前执行环境无法访问，npx 安装超时），改用源码检索核对：
- `subtitleTrack`：仅 `timeline_renderer.js:33` 在 `subtitle_mode==='burn'` 时调用，已是 async，签名不变。
- `captionFont`：模块内部函数，仅 `subtitleTrack` 调用。
- `parseSubtitles`、`clipSubtitles`：不使用 canvas，行为不变。
- 全仓库仅 `subtitles.js` 引用 `@napi-rs/canvas`。

## AC
- AC-1：缺少 canvas 原生绑定时，导入 `subtitles.js` 不报错，`parseSubtitles`/`clipSubtitles` 可用。
- AC-2：调用 `subtitleTrack` 时才加载 canvas；绑定可用时输出与改动前一致（PNG轨道与 subtitle-track.txt）。
- AC-3：`npm run test:drama` 不新增失败；原先因加载失败的文件恢复执行（仍需原生绑定的用例除外）。

## 改动
1. `projects/drama/src/node_box/shared/media/subtitles.js` — 删除顶层 `import {createCanvas,GlobalFonts} from '@napi-rs/canvas'`；新增 `loadCanvas()` 缓存 `import('@napi-rs/canvas')`；`subtitleTrack` 内 `await loadCanvas()` 后取得 `createCanvas`/`GlobalFonts`；`captionFont(text)` → `captionFont(text,GlobalFonts)`。→ AC-1、AC-2

验证：`npm run test:drama` — 失败文件数下降，无新增失败；`node -e` 导入 `subtitles.js` 并调用 `parseSubtitles` 成功。AC-2 的实际渲染需在原生绑定可用的本机（macOS）运行剪辑/导出相关测试确认。

## 验证结果
执行环境：Linux VM（node v22.23.5），使用 macOS 安装的 node_modules，`@napi-rs/canvas` 无 linux-arm64 绑定。

| AC | 状态 | 证据 |
|---|---|---|
| AC-1 | 已确认 | `node -e` 导入 `subtitles.js` 成功，`parseSubtitles`、`clipSubtitles` 输出正确 |
| AC-2 | 部分确认 | 调用 `subtitleTrack` 时才报缺少原生绑定，证明为按需加载；实际渲染输出未在绑定可用环境验证（未验收） |
| AC-3 | 已确认 | 改动前：166 用例 149 通过，17 个文件加载失败；改动后：319 用例 318 通过、1 失败、0 取消 |

剩余失败：`production-pipeline.test.js`「从创建到所有制作阶段…ffmpeg剪辑与最终导出」在 editing 烧录字幕时报缺少原生绑定，属环境限制，非本次新增。

人工待办：在 macOS 本机运行 `npm run test:drama`，确认上述端到端用例通过（AC-2）；GitNexus 本次不可用，需在本机运行 `node .gitnexus/run.cjs detect-changes --scope all --repo .` 和 `node .gitnexus/run.cjs analyze --index-only` 更新索引。
