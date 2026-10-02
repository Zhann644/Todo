# MEMORY

## 项目：ToDo 人机协同工作台（/home/zhann/Tasks）
- 架构：统一后端 `todo-server`；客户端两个入口：`todo-cli`（Agent 用，省 token）、`todo-web`（人用）。
- 部署模型（2026-10-03 用户定稿）：**server 永远在，客户端纯连接，不做本地模式**（用户明确拒绝，称违背人机协同初衷）。server 目标形态=单可执行文件（server+web 内联的 todo.mjs）拖入项目 `.todo/runtime/` 运行；CLI/Web 装任意处（如 ~/.local/share/todo/bin），TASKS_SERVER 连接。
- 技术选型：todo-server 用 Node≥22 原生 node:http + node:sqlite，零 npm 依赖、纯 JS ESM、手写薄路由；todo-web 无构建静态 HTML/JS 由 server 托管；todo-cli = 单文件 Node≥18 内置 fetch（todo-cli/task.js，可执行）。端口默认 7423，数据 SQLite data/todo.db（WAL）。
- Docker：镜像 todo-workbench（node:22-alpine），Dockerfile+compose 就绪。本机环境：Docker Hub 直连超时，需用 docker.m.daocloud.io 镜像源；无 compose 插件，用 docker run。
- 用户偏好：轻量化、依赖扁平，拒绝八竿子打不着的架构（不上框架/ORM/构建链/WebSocket）；每轮任务完成后 git 提交；重写/重构前先备份；有 Docker 用 Docker；及时清理残留进程/缓存。
- 核心概念「页（Page）」：一张页 = 一张独立任务清单；生命周期 open → archived；归档即封存（只读，写操作 409，v1 不可恢复）。Agent 会话恢复 = GET /api/open（或 cli `task open`）。
- 任务管理约定（v2 行格式）：`#N 状态 描述`，状态 ∈ {✅ 🚧 🔲 ❓ ❌}；备注以 ` —— ` 追加；Agent 会话恢复只跑 open 切片，动手前 add，完成即 done。行格式同时是跨工具导入/导出的数据货币。
- 旧原型 `~/Chapter/scripts/tasks.sh` 已正式退役（用户拍板），仅作语义参考，无兼容层。
- 任务清单：`tasks.md`（当前工作区无 tasks.sh，手动维护）；规范文档 docs/architecture.md、docs/api.md。
