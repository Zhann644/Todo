# ToDo — 人机协同工作台

统一后端 + 双客户端的任务管理系统：`todo-server`（单文件 API）、`todo`（CLI，Agent/人共用）、`todo-web`（Web 界面）。任务数据以 v2 行格式文本文件为唯一存储，直接被 git 跟踪，天然可 diff、可合并、可回滚。

## 快速开始

```bash
# 部署（程序在 .todo/runtime，数据在 .todo/pages/）
scripts/install.sh dist
.todo/runtime/start.sh start

# 客户端（任意机器）
scripts/install.sh cli
export TASKS_SERVER=http://localhost:7423

todo page add "我的第一页"
todo add -s 日常 "第一个任务"
todo done 1
```

更多用法见 `todo help`、`docs/architecture.md`、`docs/api.md`、`docs/collab.md`。

## License

AGPL-3.0 © 2026 Origi-nal
