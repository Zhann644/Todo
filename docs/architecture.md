# 架构文档 — ToDo 人机协同工作台

## 设计原则

1. **依赖扁平**：todo-server 零 npm 运行时依赖（只用 Node 原生模块）；todo-web 无构建步骤；todo-cli 零安装（bash + curl）。
2. **不过度设计**：不上消息队列、微服务、ORM、前端框架。一个进程、一个 SQLite 文件、一套 JSON API。
3. **人机协同**：API 同时服务 CLI（Agent，省 token 的精简输出）和 Web（人，可视化操作），语义一致。

## 组件

```
┌─────────────┐   ┌─────────────┐
│  todo-cli   │   │  todo-web   │
│ (bash+curl) │   │ (静态 JS)    │
└──────┬──────┘   └──────┬──────┘
       │   HTTP JSON     │
       └────────┬────────┘
        ┌───────▼────────┐
        │  todo-server   │   Node ≥22，纯 JS ESM
        │  node:http     │   零 npm 依赖
        │  node:sqlite   │
        └───────┬────────┘
          ┌─────▼─────┐
          │ data/     │   SQLite 单文件（WAL 模式）
          │ todo.db   │
          └───────────┘
```

- **todo-server**：唯一写入口。路由用手写薄分发（不引框架）。测试用 `node:test`。
- **todo-web**：纯 HTML/CSS/JS 静态文件，由 server 托管在 `/`，调 `/api/*`。
- **todo-cli**：原型 `tasks.sh` 的直系后代，命令语义保持兼容，存储从文件改为 HTTP。

## 核心概念：页（Page）

- 一张页 = 一张独立任务清单（对应旧方案中的一个 tasks.md 文件）。
- 页有生命周期：**open（打开）→ archived（归档）**。
- 归档即封存：所有写操作（增改任务、改标题）被拒绝，返回 409；只保留读。
- 任务永远属于某一张页。Agent 会话恢复 = `GET /api/open`（所有 open 页的待办切片）。

## 数据模型

```sql
pages(
  id INTEGER PRIMARY KEY,
  title TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open',      -- open | archived
  created_at TEXT NOT NULL,
  archived_at TEXT
)

tasks(
  id INTEGER PRIMARY KEY,
  page_id INTEGER NOT NULL REFERENCES pages(id),
  seq INTEGER NOT NULL,                     -- 页内序号，对应旧 #编号
  status TEXT NOT NULL DEFAULT '🔲',        -- ✅ 🚧 🔲 ❓ ❌
  section TEXT,                             -- 分区（原 ## 标题），可空
  desc TEXT NOT NULL,
  note TEXT,                                -- 备注，展示为 " —— 备注"
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
)
```

- 旧任务迁移：一个旧 tasks.md 文件 → 一张页；`#N` → `seq`；`## 标题` → `section`。

## 状态机（沿用原型 v2）

`🔲` 待办 → `🚧` 进行中 → `✅` 完成；`❓` 待澄清；`❌` 已取消（附原因）。备注以 ` —— ` 追加。

## 并发策略

单进程 + SQLite 事务（WAL）：写操作天然串行化，无脏写。任务行带 `updated_at`，前端轮询刷新即可，暂不做 WebSocket。

## 目录结构

```
todo-server/
  src/
    index.js        # 入口：http server + 静态托管
    router.js       # 薄路由分发
    db.js           # node:sqlite 初始化与迁移
    pages.js        # 页 CRUD / 归档
    tasks.js        # 任务 CRUD / 查询
  test/
todo-web/
  index.html
  app.js
  style.css
todo-cli/
  task              # 可执行 bash 脚本
docs/
```

## 运行与部署

**架构模型：server 永远在（单可执行文件形态），客户端（CLI/Web）装任意处、纯连接。web 与 API 可分机部署。**

- 直接运行：`scripts/start.sh` 同时拉起 API(:7423) 与 web 静态服务器(:7424)；也可分别
  `node todo-server/src/index.js`（`PORT`/`DATA_DIR`）与 `node todo-web/serve.js`（`WEB_PORT`）
- 分机部署：web 文件放任意机器，`node todo-web/serve.js` 托管（或任意静态服务器）；前端
  `todo-web/config.js` 里把 `TODO_API_BASE` 改成 API 绝对地址；server 端设置 `CORS_ORIGIN`
  （`'*'` 或站点来源白名单）允许跨域
- Docker（仅 API）：`docker build -t todo-workbench . && docker run -d -p 7423:7423 -v todo-data:/data todo-workbench`
- cli：`task …`（装于 `~/.local/share/todo/bin` 等任意位置），`TASKS_SERVER` 指向 server、`TASKS_PAGE` 选页
- 旧原型 tasks.sh 已退役，仅作语义参考
