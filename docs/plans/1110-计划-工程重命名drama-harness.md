# 工程重命名 drama-harness

- 类型：工程配置调整（完整流程）。
- 目标：将同级 agent-harness 目录及根包名改为 drama-harness，保留已有修改和业务包接口。
- 非目标：业务函数、历史报告、服务端口及外部 DeepSeek 宿主源码。

## 验收标准与调研结论

| AC | 输入/状态 → 可观测结果 | 调研依据 |
|---|---|---|
| AC-1 | 原目录 → drama-harness，Git 与未提交文件保留 | 原目录为独立 Git 仓库，目标目录不存在 |
| AC-2 | 基座 web profile → 插件链接解析到新目录 | ~/.dsh/profiles/web/package.json、pnpm 锁及 node_modules 符号链接含旧绝对路径 |
| AC-3 | 新目录工程测试与复制验证 → 通过 | 基线 scripts/tests 7 通过、0 失败、0 取消 |
| AC-4 | 图谱迁移 → 从新路径完整建立索引 | 项目指引要求路径迁移后完整建图 |

## 调用链与影响范围

configure-harness.sh / restart-harness.sh 通过自身位置计算项目路径；基座通过 web profile 的 @drama/harness-plugin 链接加载项目。此次不编辑函数、类或方法，影响为目录与配置字面路径，使用源码和 profile 引用检查。GitNexus status 显示现有索引仅两个既有文档发生变化，完成后在新目录重新建图。

## 改动

1. 移动完整仓库，更新根 package.json、package-lock.json 名称。
2. 更新 web profile 清单、锁与插件符号链接的旧路径。
3. 新目录执行工程测试、verify:copy、git diff --check；完整建立新路径图谱。

## 验证结果

目录、根包名及 web profile 路径已更新，原有修改保留。工程测试迁移前后均 7 通过、0 失败、0 取消；verify:copy 与 git diff --check 通过。基座插件 realpath 指向新目录。新路径图谱完整建图成功，使用独立 ~/.gitnexus/indexes/drama-harness 存储，详见实施记录。
