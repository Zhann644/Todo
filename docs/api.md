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
归档页：`status → archived`，记 `archived_at`。**不可逆（v1 不提供恢复）。**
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

### GET /open?section=<关键词>
Agent 会话恢复切片：所有 **open 页** 的 open 任务，按页分组：

```json
[
  { "page": { "id": 1, "title": "工作台开发" },
    "tasks": ["#3 🔲 定义...", "#5 🚧 ..."] }
]
```

### GET /stats?include=archived
全局统计：每页各状态计数（对应原型 `stats` + `sections` 合并）。

## CLI 命令映射（todo-cli）

| 命令 | API |
|---|---|
| `page list [all]` | GET /pages |
| `page add "标题"` | POST /pages |
| `page archive N` | POST /pages/:id/archive |
| `list [filter]` | GET /pages/当前页/tasks?filter=… |
| `show N` | GET /tasks/:id |
| `add [-s 分区] "描述"` | POST /pages/:id/tasks |
| `start N` / `done N [备注]` / `cancel N [原因]` / `set N 状态 [备注]` | PATCH /tasks/:id |
| `edit N "新描述"` | PATCH /tasks/:id |
| `find 关键词` | GET /search?q=… （跨 open 页搜索） |
| `open`（会话恢复） | GET /open |

当前页：cli 通过 `TASKS_PAGE` 环境变量或本地 `.tasks-page` 记录，缺省取 id 最小的 open 页。
