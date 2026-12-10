# 项目Schema派生模型节点数据实施记录

## 已修改文件
- `projects/drama/src/drama_runtime/drama_document.js`、`drama_model.js` — 权威项目Schema标注模型可写字段、名称映射、正文类型和目标范围，不改变落盘字段。
- `projects/drama/src/drama_runtime/model_projection.js` — 自动派生节点结构、单章与数组修改包装、媒体落盘结构、任务写入范围和完整业务视图。
- `projects/drama/src/node_box/shared/agent/contracts.js` — 从项目Schema取得生成/修改结构，通用审核仍唯一维护。
- `projects/drama/src/node_box/shared/agent/agent_context.js`、`task_basis.js` — 模型接收冻结项目业务JSON与目标范围，任务冻结派生结构及目标定义。
- `projects/drama/src/node_box/shared/agent/agent_tools.js` — 项目上下文、JSON文件和全文读取统一业务视图，隐藏执行检查点；原著和候选覆盖检查保留。
- `projects/drama/src/shared/nodes/node_rule_files.js` — 制作节点返回格式自动派生，辅助记忆整理仍读取专属格式。
- 删除五个制作节点 `skills/<节点>-output-format.json`；节点业务spec继续保留。
- `projects/drama/src/node_box/shot_design/skills/shot_design-spec.md` — 明确既有ID仅作为项目上下文，不得提交程序字段。
- `projects/drama/tests/node-rule-files.test.js` — 改为验证单一Schema来源、无独立格式文件、隔离复制与冻结。
- `projects/drama/tests/model-projection.test.js` — 验证字段投影、范围拒绝、正文与名称转换、完整业务视图及媒体类型。
- `projects/drama/tests/agent-runtime.test.js` — 验证三动作真实请求中的project/target、越界提交拒绝与隐藏检查点读取。
- `projects/drama/AGENTS.md`、`projects/drama/docs/development/开发规范.md` — 同步唯一Schema来源和完整项目上下文约定。
- 对应计划文档 — 记录范围与验证。

## 验收标准核对
| AC | 状态 | 验证方式与证据 |
|---|---|---|
| AC-1 | 通过 | 实际模型请求中包含完整冻结业务JSON和target，三动作均验证 |
| AC-2 | 通过 | 五份制作格式文件移除；类型/枚举/必填继承项目Schema；程序字段不进入提交Schema |
| AC-3 | 通过 | 剧本文件落盘、名称编译与提示词真实模拟链路通过 |
| AC-4 | 通过 | 通用reviewContract及错误类型/整项目提交拒绝测试 |
| AC-5 | 通过 | 现有单章、局部镜头、单分片与不可变候选相关回归通过 |
| AC-6 | 通过 | 原有规则HTTP及JSDOM分组展示测试通过，无引用且媒体类型真实 |
| AC-7 | 通过 | 修改Schema后新契约采用新枚举，已冻结契约保持原样；复制src即可运行 |

## 测试
- 基线：284通过、0失败、0 cancelled。
- 最终Drama全量：293通过、0失败、0 cancelled（新增9项）。
- 阶段验证包括45项原有业务链路、78项规则/页面/投影测试；开发中发现的共享Schema注解串扰已修复，并验证基础ID无注解污染。
- 工具读取错误的测试断言改为真实tool.error，修正后相关42项通过。
- git diff --check通过。未修改公共包/工程入口，未额外运行无关测试；未调用真实供应商生成。
- GitNexus共用契约impact为CRITICAL，UNKNOWN调用方已由源码补查；detect_changes完整返回38变化符号、425流程，全工作区101文件（包含原有改动），无partial/truncated标志。
- 收尾集中更新索引并重启Harness，结果以本次实际工具返回为准。

## 人工待办
无阻断项。真实模型输出效果尚未验收；新建生成/修改任务采用新投影，旧任务保留原冻结契约。完整项目JSON会增加模型输入量，正文文件仍按需读取。
