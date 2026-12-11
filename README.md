# ToDo — 人机协同工作台

统一后端 + 双客户端的任务管理系统：`todo-server`（零依赖 API）、`todo`（CLI，Agent/人共用）、`todo-web`（vanilla JS 看板）。任务数据以行格式文本文件为唯一存储，直接被 git 跟踪，天然可 diff、可合并、可回滚。

## v3 能力

- **依赖**：`@deps 1,2`，自动计算 `blocked`/`blocked_by`；自依赖、缺失、重复、环都会被 400 拒绝。
- **父子任务**：`@parent 1`，看板缩进显示，可从父任务直接新建子任务；删除有子/被依赖的任务返回 409。
- **分组**：沿用 `section`（文件里的 `## 标题`），看板分组可折叠、显示计数、可「+ 添加」到组；CLI `sections` 统计。
- **留言**：每条留言是任务下的 `@comment {json}` 行，支持列表/添加/删除/作者/计数。
- **v2 兼容**：没有元数据行的旧页解析后渲染字节一致，不需要迁移。

## 快速开始

先安装客户端 + 编译版 server bundle（源码仓库，一次即可）：

```bash
scripts/install.sh cli
```

安装到 `~/.local/share/todo`：

```
~/.local/share/todo/
  bin/todo            # CLI（~/.local/bin/todo 软链）
  bin/todo-web        # Web 静态服务器（~/.local/bin/todo-web 软链）
  server/todo-server  # 编译好的单文件 API server
  server/start.sh     # 项目部署时一起复制
```

在项目目录内部署 server（只从 `~/.local/share/todo/server` 复制，不需要源码）：

```bash
cd /path/to/project
todo deploy                     # -> ./.todo/runtime/{todo-server,start.sh}
.todo/runtime/start.sh start    # 数据在 ./.todo/pages/
```

也可指定目标目录：

```bash
todo deploy /srv/todo/runtime
```

之后更新 bundle：`scripts/install.sh cli`；项目重新部署：`todo deploy`。
旧的 `scripts/install.sh dist` 模式仍然可用。

```bash
export TASKS_SERVER=http://localhost:7423
todo page add "我的第一页"
todo add -s 日常 "第一个任务"
todo done 1
```

### 依赖 / 子任务 / 留言

```bash
todo add -s 后端 设计表结构          # #1
todo add -s 后端 实现接口 -d 1       # #2 依赖 #1
todo sub 2 add 补边界用例            # #3 是 #2 的子任务
todo dep 2                           # 查看依赖
todo dep 2 add 4                     # 追加依赖
todo comment 2 add --author alice 这里需要确认
todo show 2                          # 父/依赖/阻塞/子任务/留言
todo list blocked                    # 只看阻塞中的任务
```

## 测试

```bash
cd todo-server
npm test        # = node --test test/*.test.js，全部使用临时 PAGES_DIR
```

更多用法见 `todo help`、`docs/api.md`、`docs/architecture.md`、`docs/collab.md`。

## License

AGPL-3.0 © 2026 Origi-nal
