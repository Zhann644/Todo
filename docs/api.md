# API 规范 v3

Base URL: `http://<host>:7423/api`

- 请求/响应均为 JSON（除静态资源）。
- 错误统一：`{ "error": "描述" }`。状态码：400 参数/关系错误、404 不存在、409 归档页拒写或删除被阻止、413 请求体过大、500 内部错误。
- 时间均为 ISO 8601 字符串。
- 页内任务用 `seq`（`#N`）标识；跨接口任务 id 为 `${page_id}-${seq}`，例如 `1-3`。
- 所有依赖/父子关系只在同一页内。

## 任务对象

`GET /api/tasks/:id`、任务列表、`/api/open`、`/api/search` 返回同一形状：

```json
{
  "id": "1-3",
  "page_id": 1,
  "seq": 3,
  "status": "🔲",
  "section": "待办",
  "desc": "写 API 测试",
  "note": "覆盖依赖/父子/留言",
  "parent": 2,
  "deps": [1, 2],
  "comments": [
    {
      "id": "c-5d0d…",
      "author": "alice",
      "body": "先做关系校验",
      "created_at": "2026-11-29T10:00:00.000Z"
    }
  ],
  "comment_count": 1,
  "blocked": true,
  "blocked_by": [1, 2],
  "children": [4],
  "dependents": [],
  "line": "#3 🔲 写 API 测试 —— 覆盖依赖/父子/留言"
}
```

- `blocked_by`：`deps` 中状态不是 `✅`/`❌` 的 seq；依赖缺失（手工改文件）也算阻塞。
- `blocked`：等价于 `blocked_by.length > 0`。
- `children`：直接子任务 seq；`dependents`：直接依赖本任务的 seq。
- `line`：v2 单行格式，CLI 可直接打印；元数据不进入 `line`。
- `parent` 无父任务时为 `null`；`deps`/`comments` 永远为数组。

## 页（Pages）

### GET /pages?include=archived
列出页。默认只返回 open 页；`include=archived` 时附归档页（open 在前，归档按归档时间倒序）。

```json
[
  { "id": 1, "title": "工作台开发", "status": "open", "created": "2026-11-10", "archived": "",
    "stats": { "total": 18, "open": 15, "blocked": 2,
      "counts": { "✅": 3, "🚧": 2, "🔲": 12, "❓": 1, "❌": 0 } } }
]
```

- `stats.blocked` 只统计仍在 open 状态（🚧🔲❓）且被阻塞的任务。

### POST /pages
新建页。`{ "title": "页标题" }` → 201 返回完整页对象。

### GET /pages/:id
单页详情（含 stats）。

### PATCH /pages/:id
改标题。仅 open 页可改，否则 409。

### POST /pages/:id/archive
归档页：`status → archived`，记 `archived` 日期。归档后该页所有写操作 409。

### POST /pages/:id/unarchive
恢复归档页：`status → open`，清空 `archived`。未归档页调用返回 409。

### DELETE /pages/:id
物理删除页及其全部任务（无回收站）。不检查页内关系；整页删除后任务一起消失。

## 任务（Tasks）

### GET /pages/:id/tasks?filter=<f>
页内任务列表，按 `seq` 排序，返回任务对象数组。

- `f` ∈ `open`（默认，🚧🔲❓）| `all` | `blocked`（open 且被阻塞）| 单个状态符（✅🚧🔲❓❌）。

```json
[
  { "seq": 1, "status": "🔲", "desc": "定义数据模型", "line": "#1 🔲 定义数据模型", "...": "" },
  { "seq": 3, "status": "🚧", "desc": "实现路由", "blocked": true, "blocked_by": [1], "...": "" }
]
```

### GET /tasks/:id
单任务完整对象。

### POST /pages/:id/tasks
新增任务。归档页 → 409。

```json
{ "desc": "写 API 测试", "section": "待办", "parent": 2, "deps": [1, 2] }
```

- `desc` 必填。
- `section` 可选；用现有 `section` 作为分组，不另建 group。
- `parent` 可选；未显式给 `section` 时，子任务继承父任务的分区。
- `deps` 可选，同页 seq 数组。
- seq 自动取页内最大值 +1。
- 关系非法（自依赖/缺失/重复/环、父自环/缺失）→ 400。

### PATCH /tasks/:id
通用更新，字段均可选：

| 字段 | 语义 |
|---|---|
| `status` | ✅🚧🔲❓❌ 之一 |
| `desc` | 非空新描述 |
| `section` | 分组名；`null`/`""` 清除分组 |
| `note` | 追加式：追加为 ` —— <note>`；空字符串忽略 |
| `noteSet` | 替换式：直接设为该值；`""`/`null` 清除备注 |
| `parent` | 父任务 seq；`null` 清除父任务 |
| `deps` | 依赖 seq 数组；`[]` 清除；重复/自依赖/缺失/环 → 400 |

示例：`{ "status": "✅", "note": "落地备注" }`。归档页 → 409。

### DELETE /tasks/:id
删除单任务（仅 open 页）。若仍有子任务或被其他任务依赖 → 409，并在 `error` 中列出阻塞者：

```json
{ "error": "任务 #1 不能删除：仍有子任务 #2，依赖它的任务 #3。请先删除子任务或解除依赖" }
```

## 依赖（deps）

- `deps` 是页内 seq 数组，例如 `[1,2]`。
- 写入校验：不能依赖自己、不能依赖不存在的 seq、不能重复、不能形成环（含多级环），违反 400。
- `blocked_by` = `deps` 中状态不是 `✅`/`❌` 的 seq；依赖任务被 `❌` 取消也算解除。
- `blocked` = `blocked_by` 非空。
- 依赖是派生的：不需要单独表，文件里就是任务行下的 `@deps 1,2`。

## 父子任务（parent）

- `parent` 是页内父任务 seq；`null` 表示根任务。
- 可多层嵌套；`children` 只给直接子任务，`parent` 给直接父任务。
- 写入校验：不能以自己为父、父任务必须存在、沿 parent 链不能回到自己，违反 400。
- 删除父任务不会级联删除：有子任务时 409。
- 文件里就是任务行下的 `@parent <seq>`；缩进只用于显示，文件不强制缩进任务行。

## 留言（Comments）

留言按任务存储，每条是文件里的一行 `  @comment {json}`；`GET /tasks/:id` 同时带 `comments` 与 `comment_count`。归档页只允许读。

### GET /tasks/:id/comments
返回留言数组（按创建顺序）。

```json
[
  { "id": "c-...", "author": "user", "body": "先做关系校验", "created_at": "2026-11-29T10:00:00.000Z" }
]
```

### POST /tasks/:id/comments
`{ "body": "留言内容", "author": "alice" }` → 201 返回留言对象。

- `body` 必填（去空白后非空），否则 400。
- `author` 可选，默认 `user`。
- `id`、`created_at` 由 server 生成。
- 归档页 → 409。

### DELETE /tasks/:id/comments/:commentId
删除一条留言 → `{ "ok": true, "id": "c-...", "comment_count": 1 }`。留言不存在 → 404。

## 跨页查询

### GET /api/open?section=<关键词>
Agent 会话恢复切片：所有 **open 页** 的 open 任务，按页分组；任务为完整任务对象（含 `blocked` 等）。

```json
[
  { "page": { "id": 1, "title": "工作台开发" },
    "tasks": [ { "seq": 3, "status": "🔲", "desc": "...", "line": "#3 🔲 ...", "blocked": false } ] }
]
```

`section` 为本地关键词过滤（匹配任务 `line`），不传返回全部。

### GET /stats?include=archived
全局统计：每页 `counts/total/open/blocked`。

```json
[
  { "page": { "id": 1, "title": "工作台开发", "status": "open" },
    "counts": { "✅": 3, "🚧": 2, "🔲": 12, "❓": 1, "❌": 0 },
    "total": 18, "open": 15, "blocked": 2 }
]
```

### GET /api/search?q=<关键词>
在所有 open 页的任务描述中做大小写不敏感包含匹配。返回任务对象，额外带 `page_title`：

```json
[ { "page_title": "工作台开发", "id": "1-3", "seq": 3, "line": "#3 ...", "blocked": true, "...": "" } ]
```

## 存储格式（v3）

页文件 `.todo/pages/page-NNNN.md` 的 v2 行格式不变，新增三种可选任务元数据行（两个空格缩进）：

```md
#3 🔲 写 API 测试 —— 覆盖依赖/父子/留言
  @parent 2
  @deps 1,2
  @comment {"id":"c-...","author":"alice","body":"先做关系校验","created_at":"2026-11-29T10:00:00.000Z"}
```

- 没有元数据行的旧页 parse→render 字节一致，不需要迁移。
- 元数据行只属于紧邻的上一条任务行。
- `@comment` 的 JSON 必须在单行内（换行会被 JSON 转义）。
- `blocked/blocked_by/children/dependents/comment_count` 都是读取时派生，不落盘。

## CLI（todo-cli/todo，Node ≥18 单文件，零依赖）

统一语义：`todo task ...` 为任务操作显式前缀（可省略）；`todo open`（别名 `pending`）为跨页待办切片。

当前页解析：`TASKS_PAGE` 环境变量优先，其次 `~/.tasks-page`；首次使用自动 pin 第一个 open 页。
留言默认作者：`TASKS_AUTHOR`（默认 `user`），可用 `--author` 覆盖。
部署：`todo deploy [目标目录]` 从已安装的 `~/.local/share/todo/server` 复制 `todo-server` 与 `start.sh` 到目标目录，默认 `./.todo/runtime`；不构建、不需要源码。bundle 由 `scripts/install.sh cli` 安装。

| 命令 | API |
|---|---|
| `todo deploy [目标目录]` / `todo deploy --dest <目录>` | 从 `~/.local/share/todo/server` 复制编译版 server + start.sh（默认 `./.todo/runtime`） |
| `todo page [current]` | GET /api/pages/:id |
| `todo page list [all]` | GET /api/pages[?include=archived] |
| `todo page add <标题>` | POST /api/pages（并设为当前页） |
| `todo page use <id>` | GET /api/pages/:id + 本地 pin |
| `todo page rename <id> <标题>` | PATCH /api/pages/:id |
| `todo page archive <id>` | POST /api/pages/:id/archive |
| `todo page unarchive <id>` | POST /api/pages/:id/unarchive |
| `todo page rm <id>` | DELETE /api/pages/:id |
| `todo list [open\|all\|blocked\|状态符\|关键词]` | GET /api/pages/:id/tasks?filter=all（本地过滤/排序） |
| `todo add [-s 分区] [-p 父任务] [-d 依赖...] <描述...>` | POST /api/pages/:id/tasks |
| `todo show <n>` | GET /api/pages/:id/tasks?filter=all（本地定位；含父/依赖/阻塞/留言） |
| `todo dep <n> [list]` | GET 任务后展示依赖 |
| `todo dep <n> add <m...>` | PATCH /api/tasks/:id `{deps}` |
| `todo dep <n> rm <m...>` | PATCH /api/tasks/:id `{deps}` |
| `todo dep <n> set [m...]` | PATCH /api/tasks/:id `{deps}`（省略 m 清空） |
| `todo sub <n> [list]` | GET 任务后递归展示子任务 |
| `todo sub <n> add <描述...>` | POST /api/pages/:id/tasks `{parent:n}` |
| `todo comment <n> [list]` | GET /api/tasks/:id/comments |
| `todo comment <n> add [--author 作者] <文本...>` | POST /api/tasks/:id/comments |
| `todo comment <n> rm <留言id前缀>` | DELETE /api/tasks/:id/comments/:commentId |
| `todo start/done/cancel/set/edit <n>` | PATCH /api/tasks/:id |
| `todo note <n> [-s 备注\|-c]` | PATCH /api/tasks/:id（noteSet） |
| `todo rm <n>` | DELETE /api/tasks/:id（有子/被依赖时 409） |
| `todo sections` | GET 全任务后按 section 统计（总/待办/完成/阻塞） |
| `todo open` / `pending` | GET /api/open |
| `todo stats [all]` | GET /api/stats[?include=archived] |
| `todo export [页id] [文件]` | GET 组合，渲染 v3 行格式（含 @parent/@deps/@comment） |
| `todo import <文件>` | POST /api/pages + 逐条 POST/PATCH + 留言 POST（尽量还原关系） |

示例：

```bash
todo add -s 后端 设计表结构
todo add -s 后端 实现接口 -d 1
todo add -s 后端 写测试 -p 2 -d 1,2
todo add -s 后端 部署 -p 2
todo dep 3                      # 查看 #3 的依赖
todo dep 3 add 4,5              # 追加依赖
todo dep 3 rm 5                 # 移除依赖
todo dep 3 set 1                # 重设依赖
todo sub 2 list                 # 查看 #2 的子任务树
todo sub 2 add 补一个边界用例
todo comment 2 add --author alice 这里需要确认
todo comment 2 list
todo comment 2 rm c-5d0d         # 支持 id 前缀
todo show 3                     # 父/依赖/阻塞/子任务/留言
todo list blocked               # 只看阻塞中的任务
todo sections                   # 分组计数
```

## Web UI（todo-web）

- 任务卡片按 `parent` 缩进显示；`父 #n` 徽标可点击定位。
- 徽标显示依赖、阻塞（`阻塞 ← #1,#2`）、子任务数、留言数；「阻塞」页签只列阻塞中的任务。
- 卡片操作：新建子任务、编辑依赖、打开留言、备注、改分组、删除。
- 留言弹窗：列出作者/时间/正文，可添加（作者默认 `user`）和删除。
- 分组头：可折叠（按页记在 localStorage），显示总数/待办/完成/阻塞，并可「+ 添加」把新任务直接放进该组。
- 归档页只读：隐藏写操作，留言只可查看。

## 备注

- `note` 与 `noteSet` 的区别：CLI `todo done <n> 备注` 用追加 `note`；Web 备注编辑用替换 `noteSet`。
- `GET /api/open` 与 `/api/search` 返回的任务对象包含 v3 派生字段，CLI/Agent 可直接用 `blocked_by`。
- 已知限制：关系仅同页；导入留言会重新生成 `id`/`created_at`（正文与作者保留）；删除父任务不级联。
