# API 规范 v1

Base URL: `http://<host>:7423/api`

- 请求/响应均为 JSON（除静态资源）。
- 错误统一：`{ "error": "描述" }`，HTTP 状态码 400（参数错）/ 404（不存在）/ 409（归档页拒绝写）。
- 时间均为 ISO 8601 字符串。

## 页（Pages）

### GET /pages?include=archived
列出页。默认只返回 open 页；`include=archived` 时附归档页（按归档时间倒序）。

```json
[
  { "id": 1, "title": "工作台开发", "status": "open", "created_at": "...", "archived_at": null,
    "stats": { "total": 18, "open": 15, "done": 3 } }
]
```

### POST /pages
新建页。`{ "title": "页标题" }` → 201 返回完整页对象。

### GET /pages/:id
单页详情（含 stats）。

### POST /pages/:id/archive
归档页：`status → archived`，记 `archived_at`。
归档后该页所有任务写操作返回 409。

### POST /pages/:id/unarchive
恢复归档页：`status → open`，清空 `archived_at`。未归档页调用返回 409。
归档后该页所有任务写操作返回 409。

### PATCH /pages/:id
改标题。仅 open 页可改，否则 409。

## 任务（Tasks）

### GET /pages/:id/tasks?filter=<f>
页内任务列表。`f` ∈ `open`（默认，🚧🔲❓）| `all` | 单个状态符（✅🚧🔲❓❌）。
按 `seq` 排序。**返回渲染后的行字符串数组**（CLI 直接逐行打印）：

```json
["#1 🔲 定义数据模型 —— 已落地", "#3 🚧 实现路由"]
```

单任务对象（GET /tasks/:id、POST/PATCH 返回值）含 `line` 字段，即上述行格式。

### GET /tasks/:id
单任务完整对象。

### POST /pages/:id/tasks
新增任务。`{ "desc": "描述", "section": "分区名(可选)" }` → 201。
`seq` 自动取页内最大值 +1。归档页 → 409。

### PATCH /tasks/:id
通用更新，字段可选：`status`（✅🚧🔲❓❌ 之一）、`desc`、`section`、`note`（追加式：传字符串则追加为 " —— xx"）。
示例：`{ "status": "✅", "note": "落地备注" }`。归档页 → 409。

### DELETE /tasks/:id
物理删除单任务（仅 open 页）。归档页 → 409。

## 跨页查询

### GET /api/open
Agent 会话恢复切片：所有 **open 页** 的 open 任务，按页分组；任务为对象数组（含 `line`）：

```json
[
  { "page": { "id": 1, "title": "工作台开发" },
    "tasks": [ { "seq": 3, "status": "🔲", "desc": "...", "line": "#3 🔲 定义...", "..." : "" } ] }
]
```

### GET /stats?include=archived
全局统计：每页各状态计数（对应原型 `stats` + `sections` 合并）。

## CLI（todo-cli/todo，Node ≥18 单文件，零依赖）

统一语义：`todo task ...` 为任务操作显式前缀（可省略）；`todo open`（别名 pending）为跨页待办切片。

当前页解析：`TASKS_PAGE` 环境变量优先，其次 `~/.tasks-page`；首次使用自动 pin 第一个 open 页。

| 命令 | API |
|---|---|
| `todo page [current]` | GET /api/pages/:id |
| `todo page list [all]` | GET /api/pages[?include=archived] |
| `todo page add <标题>` | POST /api/pages（并设为当前页） |
| `todo page use <id>` | GET /api/pages/:id + 本地 pin |
| `todo page rename <id> <标题>` | PATCH /api/pages/:id |
| `todo page archive <id>` | POST /api/pages/:id/archive |
| `todo page unarchive <id>` | POST /api/pages/:id/unarchive |
| `todo list [open\|all\|状态符\|关键词]` | GET /api/pages/:id/tasks?filter=…（关键词为本地过滤） |
| `todo add [-s 分区] <描述...>` | POST /api/pages/:id/tasks |
| `todo show <n>` | GET /api/pages/:id/tasks?filter=all 本地按 seq 定位 |
| `task start/done/cancel/set/edit <n>` | PATCH /api/tasks/:id |
| `todo rm <n>` | DELETE /api/tasks/:id |
| `todo open` | GET /api/open |
| `todo stats [all]` | GET /api/stats[?include=archived] |
| `todo export [页id] [文件]` | GET 组合（页详情+全任务），渲染 v2 行格式输出 |
| `todo import <文件>` | POST /api/pages + 逐条 POST/PATCH（状态/备注/分区原样保留） |

服务启停：`scripts/start.sh [start|stop|restart|status]`（启动前自动清理端口残留进程）。
