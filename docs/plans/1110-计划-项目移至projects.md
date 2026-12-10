# 项目移至 projects

- 类型：工程配置调整（完整流程）。
- 目标：drama-harness 与 clawler-harness 分别移动为 projects/drama、projects/clawler，保留内容与已有修改。
- 非目标：业务函数、插件公开包名、profile 名、服务端口与历史报告。

## 验收标准与依据

| AC | 输入/状态 → 可观测结果 | 依据 |
|---|---|---|
| AC-1 | 两个原目录 → projects 下去掉后缀的新目录 | 两个目标目录不存在，projects 为空 |
| AC-2 | 启动与插件加载 → 从新位置找到共享基座及业务插件 | shell 启动入口与 build-desktop 使用相邻 deepseek-harness；profile 为绝对链接 |
| AC-3 | 原运行服务 → 同端口恢复 | clawler 基座正在 3082 运行；drama 的 3080 未运行 |
| AC-4 | 路径相关测试与工程验收 → 通过 | 工程测试、复制验证、抓包 setup/交互测试、图片审核集成测试 |

## 调用链与影响范围

启动脚本基于自身目录计算 shared Harness 路径；基座通过 web profile 的 @drama/harness-plugin 及抓包 profile 链接加载插件。迁移新增一层 projects，需更新共享基座相对路径、profile 清单与锁、符号链接及图片审核测试依赖路径。本次不修改业务函数、类或方法，影响集中在路径字面值。图谱在新目录完整重建。

## 改动与验证

1. 移动目录，drama 根包名同步为 drama。
2. 更新启动脚本、构建脚本、profile 清单/锁/链接、可选桌面入口及当前开发文档。
3. 验证工程测试、verify:copy、抓包交互测试、图片审核集成、git diff --check；恢复 3082 并检查 HTTP。

## 验证结果

AC-1 至 AC-4 均通过。原目录已移为 projects/drama 与 projects/clawler，配置与文件保留。工程测试迁移前后均 7 通过、0 失败、0 取消，抓包 setup/预览/真实交互测试 7 通过，图片审核集成 71 通过，verify:copy、shell 语法及 git diff --check 通过。3082 首页和面板脚本均返回 HTTP 200。新路径完整建图成功：10,511 节点、25,595 边。图谱自身的流程遍历存在预算截断，不作为完整调用覆盖证明。
