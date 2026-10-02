# Tasks — ToDo 人机协同工作台

> 行格式（v2，沿用原型约定）：`#编号 状态 描述`，状态 ∈ {✅ 🚧 🔲 ❓ ❌}，备注以 ` —— ` 追加。
> 消费约定：会话恢复只跑 `list`（open 切片）；动手前 `add` 立卡；完成即 `done`；需要全文 `show N`。
> 旧原型：`~/Chapter/scripts/tasks.sh`（单文件 sed/grep 版，待迁移后退役）。

## 00-规范与架构
#1 ✅ 确定整体架构与技术栈 —— Node≥22 原生 node:http+node:sqlite，零 npm 依赖纯 JS ESM；web 无构建静态页由 server 托管；cli=bash+curl
#2 ✅ 编写架构文档：server / todo-cli（Agent 用）/ todo-web（人用）职责边界与数据流 —— docs/architecture.md
#3 ✅ 定义核心数据模型与 API 规范（页、任务、分区、状态机、归档只读、并发策略） —— docs/api.md

## 01-todo-server（统一后端）
#4 🔲 搭建 todo-server 工程骨架（目录结构、依赖管理、启动入口）
#5 🔲 实现任务 CRUD API（对应原型 add/edit/set/start/done/cancel 语义）
#6 🔲 实现查询能力：list 过滤（open/all/状态/编号）、find 关键词、stats、sections
#7 🔲 持久化存储设计与实现（SQLite 或文件，需支持多端并发）
#8 🔲 并发写入策略：乐观锁/版本号或队列化写入，避免多 Agent 互踩
#9 🔲 端与身份：请求来源标识（cli/web/agent）、可选的轻量认证
#19 🔲 实现页管理 API：列表/新建/归档/改标题，归档页所有写操作返回 409
#23 🔲 实现 db.js：建表（pages/tasks）、WAL 模式、旧 tasks.md 迁移函数

## 02-todo-cli（Agent 用）
#10 🔲 todo-cli 骨架：对接 server API，替代直接操作文件
#11 🔲 迁移 tasks.sh 全部语义，保持命令名与输出格式兼容
#21 🔲 cli 页命令：page list/add/archive，当前页选择（TASKS_PAGE 或 .tasks-page）
#12 🔲 输出精简（省 token）与清晰错误处理；支持 TASKS_SERVER 地址环境变量

## 03-todo-web（人用）
#13 🔲 todo-web 骨架与页面框架
#14 🔲 任务看板/列表：状态筛选、分区导航、stats 概览
#20 🔲 多页导航与页管理 UI：页列表侧栏、新建页、打开页、归档区（封存页只读展示）
#22 🔲 评估归档页恢复（unarchive）需求：v1 默认封存不可动
#15 🔲 任务编辑、状态流转与备注交互

## 04-迁移与部署
#16 🔲 旧数据迁移脚本：tasks.md（v2 行格式）→ server 导入
#17 🔲 Docker 化：server + web 一键部署
#18 🔲 tasks.sh 兼容层评估（指向 server 的薄封装）或正式退役
