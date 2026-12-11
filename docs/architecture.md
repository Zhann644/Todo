# 架构文档 — ToDo 人机协同工作台（v3）

## 设计原则

1. **依赖扁平**：todo-server 零 npm 运行时依赖（只用 Node 原生模块）；todo-web 无构建步骤；todo-cli 是单文件 Node 脚本，零安装依赖。
2. **不过度设计**：不上消息队列、微服务、ORM、前端框架。一个进程、一个 HTTP API、一个文件目录。
3. **文件即事实**：任务数据以 v2/v3 行格式文本保存，直接被 git 跟踪，可 diff、可合并、可回滚。
4. **人机协同**：API 同时服务 CLI（Agent，省 token 的精简输出）和 Web（人，可视化操作），语义一致。

## 组件

```
┌─────────────┐   ┌─────────────┐
│  todo-cli   │   │  todo-web   │
│ (Node 单文件)│   │ (静态 HTML/ │
│             │   │  CSS/JS)    │
└──────┬──────┘   └──────┬──────┘
       │   HTTP JSON     │
       └────────┬────────┘
        ┌───────▼────────┐
        │  todo-server   │   Node ≥22，纯 JS ESM
        │   node:http    │   零 npm 依赖
        │   store.js     │   每请求读文件，写时原子替换
        └───────┬────────┘
          ┌─────▼──────────────┐
          │ .todo/pages/       │  page-0001.md …
          │ page-NNNN.md       │  行格式文本，git 跟踪
          └────────────────────┘
```

- **todo-server**：唯一写入口。路由是手写薄分发（`router.js`，不引框架）。API 默认监听 `:7423`。
- **todo-web**：纯 HTML/CSS/JS，由 `todo-web/serve.js` 托管在 `:7424`，调 `/api/*`。
- **todo-cli**：`todo-cli/todo`，Node 单文件（`#!/usr/bin/env node`），用内置 `fetch` 调 API。
- **存储**：`.todo/pages/page-NNNN.md`。没有 SQLite、没有数据库文件、没有迁移脚本。

## 核心概念

### 页（Page）

- 一张页 = 一张独立任务清单（对应旧方案中的一个 tasks.md 文件）。
- 页有生命周期：**open（打开）→ archived（归档）**。
- 归档即封存：所有写操作（增改任务、父子/依赖、留言、标题）返回 409；只保留读。
- 任务永远属于某一张页。Agent 会话恢复 = `GET /api/open`（所有 open 页的待办切片）。

### 任务（Task）

- 页内用 `seq`（即 `#N`）标识任务；跨 API 的 id 为 `${page_id}-${seq}`，例如 `1-3`。
- 状态：`🔲` 待办、`🚧` 进行中、`✅` 完成、`❓` 待澄清、`❌` 已取消。
- 备注：任务行里的 ` —— 备注`。
- **分组**：沿用 v2 的 `section`（文件里的 `## 标题`）。不另建 group 表。
- **父任务**：`parent` 指向同页 `seq`；可多层，形成树。
- **依赖**：`deps` 是同页 `seq` 数组；表示“这些任务完成/取消后我才能做”。
- **留言**：每条留言独立存为任务下的 `@comment` JSON 行。

## 文件格式（v2 + v3 可选元数据）

v2 行格式完全保留；v3 只增加三种可选行，旧页没有这些行时解析/渲染字节不变：

```md
# 工作台开发
<!-- todo: id=1 status=open created=2026-11-10 archived= -->

## 待办
#1 🔲 定义数据模型 —— 已讨论
  @comment {"id":"c-...","author":"alice","body":"先做关系校验","created_at":"2026-11-29T10:00:00.000Z"}
#2 🔲 实现依赖
  @deps 1
#3 🔲 写 API 测试
  @parent 2
  @deps 1,2
```

- `@parent <seq>`：父任务；不写即无父任务。
- `@deps 1,2`：依赖；逗号分隔，写入时去重排序；不写即无依赖。
- `@comment {json}`：一条留言；`id/author/body/created_at` 必须在一行内（JSON 会转义换行）。
- 元数据行必须缩进两个空格，并紧跟所属任务行。
- 无法解析或暂不认识的元数据行（如损坏的 `@comment`）会原样保留，写回时不丢手工数据。
- 渲染顺序固定：任务行 → `@parent` → `@deps` → 多条 `@comment`；同数据必产同字节。
- 旧页（无元数据）parse → render 字节一致；不需要迁移。

### 派生字段（不落盘）

- `blocked_by`：`deps` 中状态不是 `✅`/`❌` 的 seq。手工编辑导致依赖缺失时，缺失项也算阻塞。
- `blocked`：`blocked_by.length > 0`。
- `children`：直接子任务 seq 列表。
- `dependents`：直接依赖本任务的 seq 列表。
- `comment_count`：留言条数。
- 这些字段每次请求从页内任务计算，不写入文件，避免冗余与不一致。

## 关系约束

写入（创建/更新任务）时由 server 校验，违反返回 400：

- 依赖：不能依赖自己、不能依赖不存在的 seq、不能重复、不能形成环。
- 父子：不能以自己为父、父任务必须存在、沿 parent 链不能回到自己。
- 删除任务：若仍有子任务，或仍被其他任务依赖，返回 409 并列出阻塞者；需先处理子任务/解除依赖。
- 所有关系只在同一页内；不支持跨页依赖。

## 并发策略

- 单进程 server；每个请求直接读文件，不缓存，因此 `git checkout`/手工改文件下一次请求即生效。
- 写操作：内存修改 → 渲染全文 → 写 `page-NNNN.md.tmp` → `rename` 原子替换。
- 没有跨进程文件锁；**不要多人/多进程同时直改同一页文件**。server 停机期间可放心手工整理。
- 多人协作 = 多个客户端连同一个 server，而不是各改各的文件。
- Web 前端每 5 秒轮询；切回标签页/窗口聚焦立即刷新。暂不做 WebSocket。

## 目录结构

```
todo-server/
  src/
    index.js        # 入口：http server、CORS、/api/open /api/stats /api/search
    router.js       # 薄路由分发
    store.js        # 文件解析/渲染、页与任务 CRUD、关系校验、留言
    pages.js        # 页 CRUD / 归档
    tasks.js        # 任务 CRUD、依赖/父子、留言端点
    errors.js       # HttpError
  test/
    api.test.js     # v2 页/任务/归档/持久化
    v3.test.js      # 依赖/父子/留言/旧页字节级兼容
todo-web/
  index.html
  app.js            # 看板/分组/依赖/子任务/留言弹窗
  style.css
  serve.js
todo-cli/
  todo              # 单文件 CLI
docs/
pages/              # 仓库内示例/真实页（运行时通常用 .todo/pages）
scripts/
  build.mjs         # 生成 dist/ 单文件发行版
```

## 运行与部署

**架构模型：server 永远在（单可执行文件形态），客户端（CLI/Web）装任意处、纯连接。web 与 API 可分机部署。**

- 安装 bundle（源码仓库，一次）：`scripts/install.sh cli`，安装到 `~/.local/share/todo`：
  - `bin/todo`、`bin/todo-web`，并软链 `~/.local/bin/todo`、`~/.local/bin/todo-web`；
  - `server/todo-server`（编译版单文件 server）与 `server/start.sh`。
- 项目内部署 server：`todo deploy [目标目录]`（默认 `./.todo/runtime`）。命令只从 `~/.local/share/todo/server` 复制 `todo-server` 与 `start.sh`，**不构建、不需要源码**；数据目录默认在目标目录的上级 `pages/`。
  启动：`<目标>/start.sh start`。`--dest <目录>` 可显式指定目标；`TODO_HOME` 可指定 bundle 根目录。
- 直接运行：`scripts/start.sh` 同时拉起 API(:7423) 与 web 静态服务器(:7424)；也可分别
  `node todo-server/src/index.js`（`PORT`/`PAGES_DIR`）与 `node todo-web/serve.js`（`WEB_PORT`）
- 数据目录默认 `$PWD/.todo/pages`，可用 `PAGES_DIR` 覆盖；测试必须使用临时 `PAGES_DIR`。
- 分机部署：web 文件放任意机器，`node todo-web/serve.js` 托管（或任意静态服务器）；前端
  `todo-web/config.js` 里把 `TODO_API_BASE` 改成 API 绝对地址；server 端设置 `CORS_ORIGIN`
  （`'*'` 或站点来源白名单）允许跨域。
- Docker（仅 API）：`docker build -t todo-workbench . && docker run -d -p 7423:7423 -v todo-data:/data todo-workbench`
- CLI：`todo …`（`scripts/install.sh cli` 装到 `~/.local/share/todo/bin`），`TASKS_SERVER` 指向 server、`TASKS_PAGE` 选页、`TASKS_AUTHOR` 设留言默认作者。
- 旧原型 tasks.sh 已退役，仅作语义参考。

## 测试

```bash
cd todo-server
npm test          # = node --test test/*.test.js
```

测试全部使用 `mkdtemp` 临时 `PAGES_DIR`，不会读写仓库里的 `pages/` 用户数据。覆盖：

- 页生命周期、任务 CRUD、过滤、跨页 open/stats/search、重启后持久化；
- 依赖 blocked/blocked_by、自依赖/缺失/重复/环、依赖持久化；
- 父子嵌套、继承分区、父子环、删除被 409 阻止；
- 留言添加/列表/作者/删除/计数/重启持久化；
- 真实旧页 `pages/page-0001.md` 的 parse→render 与 API 写回字节级一致。
