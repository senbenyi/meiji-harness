# 项目移至 projects 实施记录

## 已修改文件

- 两个完整目录移动为 `/Users/devin/harness/projects/drama` 与 `/Users/devin/harness/projects/clawler`，保留原有修改、依赖、配置与数据。
- drama 的根清单与锁包名为 drama；configure-harness.sh、restart-harness.sh 与 clawler 启动/构建脚本改用两级相对基座路径。
- 本机 web profile 清单、pnpm 锁及 drama 插件链接、clawler profile 清单与插件链接、可选桌面入口指向新目录。
- image_verify 的界面测试依赖路径及当前开发说明同步新位置。

## 验收标准核对

| AC | 状态 | 证据 |
|---|---|---|
| AC-1 | 通过 | 新目录存在、两个原目录不再存在，原文件保留 |
| AC-2 | 通过 | 插件 realpath 指向新位置；clawler setup、构建与可选入口安装成功 |
| AC-3 | 通过 | 3082 首页和面板脚本 HTTP 200；原未运行的 drama 3080 保持未启动 |
| AC-4 | 通过 | 85 项测试、复制验收、shell 语法和差异检查通过；新路径完整建图成功 |

## 测试

工程基线与迁移后均为 7 通过、0 失败、0 取消。clawler 相关测试为 7 通过，image_verify 与 Qwen 集成为 71 通过，均无失败或取消。verify:copy 覆盖异地复制、离线安装、插件导入和公共包链接。图谱为 10,511 节点、25,595 边，其流程遍历受工具预算限制。

## 人工待办

已打开旧工作区的编辑器需重新打开新目录。
