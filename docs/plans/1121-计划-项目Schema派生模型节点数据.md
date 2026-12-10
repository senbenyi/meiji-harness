# 项目Schema派生模型节点数据

- 类型：结构调整与功能实现
- 目标：向模型提供冻结项目业务JSON，明确目标写入范围，从项目Schema派生可写数据结构，替代每个制作节点的返回格式文件。
- 非目标：不迁移现有存储结构、不修改已有项目与任务文件、不把审核状态/稳定ID/媒体地址交给模型生成、不变更供应商调用协议。

## 验收标准与调研结论
| AC | 输入/状态 → 可观测结果 | 状态与依据 |
|---|---|---|
| AC-1 | 制作文本动作 → 模型收到冻结的完整项目业务JSON及明确目标路径/单元范围 | 待实现；当前agent_context仅提供单元与snapshot_ref |
| AC-2 | 生成/修改可写结构 → 从项目Schema派生，无节点output-format.json重复定义；程序字段不可提交 | 待实现；当前三个文本与两个媒体节点各维护格式文件 |
| AC-3 | 剧本正文、名称关系、提示词 → 模型填写创作内容，程序保存正文引用、编译ID并维护版本/状态 | 已确认现有pipeline转换，保持不变 |
| AC-4 | 审核 → 所有文本节点共用reviewContract，不得提交项目产物替代审核报告 | 已确认共用，移除各文件中的重复引用 |
| AC-5 | 单章/分镜局部修改/单分片 → 仅修改授权范围，其他节点及已有候选保留 | 保留现有pipeline；分镜局部操作结构由通用数组修改派生器从同一镜头Schema构建，无独立字段定义 |
| AC-6 | 查看规则 → 显示自动派生的完整结构，无引用，媒体仍为真实接口结果 | 保持现有expandedNodeFormat接口与页面分组 |
| AC-7 | Schema约束变化与任务冻结 → 新任务采用新派生结构，旧任务冻结结构不被磁盘变化覆盖 | 通过隔离复制及真实提交测试验证 |

## 调用链与证据
ProductionService.run → freezeTaskBasis → outputContract → 项目Schema投影；文本executor → buildAgentContext → createAgentTools.submit → parseCandidate → 各节点compileCandidate/applyCandidate → commitTextCandidate。规则页ProductionService.rules与模型运行共用expandedNodeFormat。

| 来源 | 支持结论 |
|---|---|
| src/node_box/shared/agent/contracts.js | 当前返回定义来自各节点格式文件，通用审核已存在 |
| src/drama_runtime/drama_document.js、drama_model.js | 运行项目Schema与剧本节点数据权威；文档草案不能充当运行模板 |
| src/node_box/script_adaptation/runtime/pipeline.js | 全稿/单章编译及不可变正文文件落盘已隔离 |
| src/node_box/shot_design/runtime/model_content.js | 名称编译为ID、局部修改合并及素材需求由程序处理，需保留 |
| src/node_box/video_prompt/runtime/pipeline.js | 提示词编译后保存prompt_ref，引用/声线/版本由程序维护 |

GitNexus：/Users/devin/harness/projects/drama，修改前索引有效。expandedNodeFormat为CRITICAL（136符号、101直接影响、40流程、12模块）；多个新增/动态符号impact为UNKNOWN，已源码补查调用链与测试，不将无结果视为无影响。共用模型契约与项目Schema变更需全项目回归。新增元数据只注解模型可写字段，不改变持久化必填数据。图谱有执行流覆盖限制。

## 待用户决定
无。保留现有分镜局部修改能力，以从同一项目字段Schema自动生成的通用数组操作包装承载，不维护第二份镜头结构；媒体和辅助记忆整理保持各自真实业务流程。

## 改动
1. `projects/drama/src/drama_runtime/drama_document.js`、`drama_model.js` — 为权威Schema标注readOnly、模型名称映射、正文内容Schema、可写目标元数据。
2. 新建 `projects/drama/src/drama_runtime/model_projection.js` — 通用可写投影、目标范围及完整项目业务视图；创作字段从原Schema选取，单章/数组局部修改从同一类型派生。
3. `projects/drama/src/node_box/shared/agent/contracts.js` — 从项目Schema派生各动作；通用审核唯一维护，媒体结构由项目字段派生。
4. `projects/drama/src/node_box/shared/agent/{agent_context,task_basis}.js` — 将冻结项目业务JSON与目标范围提供给模型，并冻结目标定义；不提供程序执行检查点或作者执行索引给审核者。
5. `projects/drama/src/shared/nodes/node_rule_files.js` 与五个制作节点格式文件 — 规格仍归各节点，返回格式改为程序派生并删除重复文件，辅助记忆整理文件不变；分镜规格同步说明项目ID可读但不可提交，避免与完整项目上下文冲突。
6. `agent_tools.js` 的上下文、快照JSON与全文读取统一使用业务视图，内部执行状态不会通过原快照读取绕回模型。测试覆盖节点规则、模型上下文、Schema来源与冻结、边界拒绝及真实业务链路；同步 `projects/drama/AGENTS.md`、既有开发规范。

## 验证
阶段一：投影与契约相关测试，证明字段类型/枚举/必填约束继承，程序字段被排除，正文/名称转换保留。
阶段二：上下文/规则UI/生成修改审核链路测试，完整项目冻结视图、目标范围、程序字段拒绝、单章边界。
收尾：`npm run test:drama`、`npm test`（若共享公共包无改动仅项目全量即可）、detect_changes、git diff --check，集中索引更新并重启Harness。测试不调用真实供应商生成。

## 验证结果
基线：Drama全量284通过、0失败、0 cancelled。

- 阶段一原有剧本、分镜编译、模型上下文等45项通过。过程中发现Schema复用基础id实例时原地注解会串扰，已改为复制字段Schema后标注，并增加基础ID不受模型注解污染的断言。
- 阶段二规则、投影、页面与上下文相关78项通过；新增工具隐藏状态测试最初误读validation_error（非提交工具错误在tool响应中），已修正为核对真实tool.error，再验证相关42项通过。
- 最终 `npm run test:drama`：293通过、0失败、0 cancelled，比基线新增9项。真实模型生成未执行。
- AC-1：三种动作均收到完整业务JSON、明确目标路径，实际模型请求测试验证；业务视图保留来源与文件引用，隐藏内部执行状态，读取工具一致使用此视图。
- AC-2/AC-4/AC-6：删除五份制作节点返回文件，页面与运行契约共用项目Schema派生；通用reviewContract唯一维护；原有HTTP及媒体展示验证通过。
- AC-3/AC-5：原有不可变文件、程序ID/版本维护、名称编译、单章边界、分镜局部修改及真实媒体模拟链路测试通过；恶意回传整项目/状态/其他节点被拒绝。
- AC-7：隔离复制src后修改项目Schema枚举，新契约跟随变化，已冻结契约仍接受原任务合法数据；不依赖docs或节点格式文件。
- detect_changes(scope=all)完整返回38变化符号、425影响流程（全工作区101文件，包含大量既有改动）；无partial/truncated标志；全局critical风险不视为本次独立风险结论，已通过项目全量回归。
- git diff --check通过。未修改公共packages或工程入口，不额外扩大到公共包测试。
- 最终集中执行索引更新和Harness重启，实际结果以本次工具返回为准。保留工作区既有修改，未提交；已有业务数据未改写。
