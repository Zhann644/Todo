# Tasks — ToDo 人机协同工作台

> 行格式（v2，沿用原型约定）：`#编号 状态 描述`，状态 ∈ {✅ 🚧 🔲 ❓ ❌}，备注以 ` —— ` 追加。
> 消费约定：会话恢复只跑 `list`（open 切片）；动手前 `add` 立卡；完成即 `done`；需要全文 `show N`。
> 旧原型：`~/Chapter/scripts/tasks.sh`（单文件 sed/grep 版，语义参考，CLI 落地后退役）。
> 本清单已于 2026-10-03 签入本项目 .todo 运行时（系统内为准；此文件为入口记录与导出快照，可用 task import 重新同步）。

## 00-规范与架构
#1 ✅ 确定整体架构与技术栈 —— Node≥22 原生 node:http+node:sqlite，零 npm 依赖纯 JS ESM；web 无构建静态页由 server 托管；cli=bash+curl
#2 ✅ 编写架构文档：server / todo-cli（Agent 用）/ todo-web（人用）职责边界与数据流 —— docs/architecture.md
#3 ✅ 定义核心数据模型与 API 规范（页、任务、分区、状态机、归档只读、并发策略） —— docs/api.md

## 01-todo-server（统一后端）
#4 ✅ 搭建 todo-server 工程骨架（目录结构、依赖管理、启动入口） —— 零 npm 依赖，node:test 集成测试 5/5 通过
#5 ✅ 实现任务 CRUD API（对应原型 add/edit/set/start/done/cancel 语义） —— PATCH 通用更新，note 追加式
#6 ✅ 实现查询能力：list 过滤（open/all/状态）、/api/open 切片、/api/stats、/api/search
#7 ✅ 持久化存储设计与实现 —— SQLite 单文件 data/todo.db（WAL），node:sqlite 内置模块
#8 ✅ 并发写入策略 —— 单进程 + SQLite 事务天然串行化，无脏写
#9 🔲 端与身份：请求来源标识（cli/web/agent）、可选的轻量认证
#19 ✅ 实现页管理 API：列表/新建/归档/改标题，归档页所有写操作返回 409
#23 ✅ 实现 db.js：建表（pages/tasks）、WAL 模式

## 02-todo-cli（Agent 用）
#10 ✅ todo-cli 骨架：对接 server API，替代直接操作文件 —— 单文件 Node ≥18 内置 fetch，零依赖
#11 ✅ 命令集全新设计（不逐条兼容旧 tasks.sh 语义；保留 list/add/done 消费约定与行格式输出）
#21 ✅ cli 页命令：page list/add/use/rename/archive，当前页（TASKS_PAGE > ~/.tasks-page，首用自动 pin）
#12 ✅ 输出精简（省 token）与清晰错误处理；支持 TASKS_SERVER / TASKS_PAGE 环境变量

## 03-todo-web（人用）
#13 ✅ todo-web 骨架与页面框架 —— vanilla HTML/CSS/JS 无构建，Win10 浅色风（矩形/1px 描边/Segoe UI）
#14 ✅ 任务看板/列表：状态筛选 Tab（带计数）、分区分组、分段进度条 + 图例
#20 ✅ 多页导航与页管理 UI：侧栏页列表（迷你进度条）、新建/重命名/归档页、归档区只读展示
#22 ✅ 归档页恢复（unarchive）——用户确认必要（防误触/重拾旧页）：POST /api/pages/:id/unarchive + cli page unarchive + Web 看板/归档区恢复按钮
#15 ✅ 任务编辑、状态流转与备注交互：状态菜单、双击行内编辑、备注追加弹窗、删除确认

## 04-迁移与部署
#16 ❌ 旧数据迁移——属另一项目，不做 —— 用户确认无需迁移
#17 ✅ Docker 化：server + web 一键部署 —— node:22-alpine 零安装层，镜像 todo-workbench 238MB，数据卷持久化已验证
#18 ✅ tasks.sh 正式退役（无兼容层；~/Chapter/scripts/tasks.sh 仅作语义参考）
#24 ✅ 启动/停止脚本 scripts/start.sh（start/stop/restart/status，启动前清理端口残留进程，健康检查+日志）

## 05-便携与嵌入（server 可执行文件拖入 .todo/runtime 即用，客户端装任意处）
#25 ❌ CLI 本地模式——取消：不要本地模式（违背人机协同初衷），server 永远在，客户端纯连接
#26 🔲 server 库化补丁：BASE_PATH 子路径挂载（/api/* 与静态资源支持前缀），文档化各框架接入胶水
#27 ✅ 行格式导入/导出——task export [页id] [文件] / task import <文件>，v2 行格式（`# 标题`+`## 分区`+`#N 状态 描述 —— 备注`）为跨工具数据货币，导入原样保留状态/备注/分区
#28 ✅ 独立简单 web 静态服务器 todo-web/serve.js（web 与 API 分机部署；弃用"内联单文件"方案）
#29 ✅ 安装脚本 scripts/install.sh：cli→~/.local/share/todo/bin+软链 ~/.local/bin；server→部署到项目 .todo/runtime 并生成 start.sh（start/stop/restart）
#30 ✅ server CORS 支持：CORS_ORIGIN 环境变量（'*' 或来源白名单）+ OPTIONS 预检；web 端 config.js 配置 API 绝对地址
