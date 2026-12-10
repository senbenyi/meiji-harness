# 工程重命名 drama-harness 实施记录

## 已修改文件

- 完整仓库目录移动至 `/Users/devin/meiji/drama-harness`，保留 `.git`、依赖和已有未提交修改。
- 根 package.json、package-lock.json 与本地 node_modules 锁名称改为 drama-harness。
- 本机 web profile 清单、两份 pnpm 锁及 @drama/harness-plugin 符号链接指向新目录。

## 验收标准核对

| AC | 状态 | 验证方式与证据 |
|---|---|---|
| AC-1 | 通过 | 原目录已移动，Git 和文件保留，新根包名一致 |
| AC-2 | 通过 | realpath 解析为 /Users/devin/meiji/drama-harness/projects/drama |
| AC-3 | 通过 | 工程测试 7 通过、0 失败、0 取消；verify:copy 通过；git diff --check 通过 |
| AC-4 | 通过 | 新路径完整建图成功：10,505 节点、25,589 边；独立索引目录 ~/.gitnexus/indexes/drama-harness |

## 测试

迁移前后 scripts/tests 均为 7 通过、0 失败、0 取消。verify:copy 覆盖不同目录、修改项目目录与包名、离线 npm ci、本地链接及插件入口导入。

## 人工待办

无。迁移时 3080 未运行服务，本次未启动业务服务。首次默认索引目标因缺少有效存储归属元数据被拒绝，改用独立外部索引目录后完整建图成功；旧索引未删除。图谱流程存在工具自身的遍历预算截断，不能作为完整调用链覆盖证明；本次只调整目录与配置路径，不编辑业务函数。
