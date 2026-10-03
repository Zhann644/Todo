# 协作与冲突约定（v2）

> 适用范围：`.todo/pages/*.md`（行格式文件）与 todo-server 的多端使用。
> 原则：**server 是唯一权威写入方；文件是唯一事实；git 负责历史与同步。**

## 1. 数据流向

```
写操作（CLI/Web/API）→ todo-server → 原子写回 pages/*.md → git（你决定何时 commit）
外部变更（git checkout/revert、手工编辑文件）→ server 无状态读 → 下一次请求即生效
```

- server **不缓存**数据：每个请求直接读文件，因此 `git checkout`、`git revert`、手工修改立即生效。
- 不要在 server 运行时手工编辑文件：合法，但会与并发写产生竞态（后写覆盖）。批量手改请先 `start.sh stop`。

## 2. git 合并约定（行级）

v2 行格式天然行级 diff，合并冲突按以下规则取舍：

| 冲突类型 | 处理方式 |
|---|---|
| 不同任务行各自变更 | 直接保留双方（行级独立，无冲突） |
| 同一行（同 seq 同任务）双向修改 | 以业务为准手动取舍；建议以"更晚完成/更接近最终意图"的一侧为准 |
| meta 行 `<!-- todo: ... -->` 冲突 | `status` 以封存/恢复意图为准；`created` 取较早；`archived` 取非空且较晚 |
| 新增任务撞 seq（双方各自加了 seq=N） | 合并后出现重复 seq → 手动重排其一，或整页删除后 `todo import` 重建 |
| 分区块顺序变化 | 渲染按分区首次出现序聚合，重排不影响语义，任选一侧 |

## 3. 多人协作模式

- **一项目一 server 实例**：所有修改走 API（CLI 用 `TASKS_SERVER`、Web 用 `TODO_API_BASE` 指向它）。
- **不要多人同时直改文件**：文件写没有锁，并发手改以最后写盘者为准。
- server 停机期间（`start.sh stop`）可以放心手工整理文件，改完再启动。
- 跨机协作 = 多个客户端连同一个 server，而不是各改各的文件。

## 4. 备份与恢复

- 文件即数据：`.todo/pages/` 进 git 并 push，就是备份。
- 恢复任意历史版本：`git checkout <commit> -- .todo/pages/` 即可，server 无需重启。
- 归档页（status=archived）同样以文件形式保存，只读由 server 强制（写操作 409）。
