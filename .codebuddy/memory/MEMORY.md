# MEMORY

## 项目：ToDo 人机协同工作台（/home/zhann/Tasks）
- 技术选型（2026-10-03 定稿）：todo-server 用 Node≥22 原生 node:http + node:sqlite，零 npm 依赖、纯 JS ESM、手写薄路由；todo-web 无构建静态 HTML/JS 由 server 托管；todo-cli = bash+curl。端口默认 7423，数据 data/todo.db（WAL）。
- 用户偏好：轻量化、依赖扁平，拒绝八竿子打不着的架构（不上框架/ORM/构建链/WebSocket）。
- 核心概念「页（Page）」：一张页 = 一张独立任务清单；生命周期 open → archived；归档即封存（只读，写操作 409，v1 不可恢复）。Agent 会话恢复 = GET /api/open。旧 tasks.md 一文件对应一页。
- 规范文档：docs/architecture.md、docs/api.md（CLI 命令映射表在内）。
- 架构：统一后端 `todo-server`；前端两个入口：`todo-cli`（Agent 用，省 token）、`todo-web`（人用）。
- 任务管理约定（沿用旧原型 v2）：行格式 `#N 状态 描述`，状态 ∈ {✅ 🚧 🔲 ❓ ❌}；备注以 ` —— ` 追加；Agent 会话恢复只跑 list(open)，动手前 add，完成即 done。
- 旧原型位于 `~/Chapter/scripts/tasks.sh`，纯 sed/grep 单文件实现，作为语义参考，最终会被 todo-cli 替代。
- 任务清单文件为 `tasks.md`；用户会提供 tasks.sh 时应优先用它管理任务历史。
- 用户偏好：每轮任务完成后 git 提交；重写/重构前先备份；有 Docker 用 Docker。
