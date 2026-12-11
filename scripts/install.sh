#!/usr/bin/env bash
# install.sh — 安装客户端 / 部署 server 运行时
#
# 用法:
#   scripts/install.sh cli                 安装客户端 + 编译版 server bundle 到 ~/.local/share/todo
#                                          （todo/todo-web 在 bin/，todo-server/start.sh 在 server/）
#   scripts/install.sh dist [目标目录]     部署 server 到项目（默认 ./.todo/runtime）：仅 todo-server + start.sh
#   scripts/install.sh server [目标目录]   源码目录版部署（同上布局）
#
# 布局：server 程序在 <目标>/（即 .todo/runtime），任务数据在 .todo/pages/*.md（git 跟踪）
# 客户端装任意处（如 ~/.local/share/todo/bin），用 TODO_API_BASE / TASKS_SERVER 连接 server
# 项目内部署：装好 cli bundle 后，在项目目录执行 `todo deploy` 或 `todo deploy <目标目录>`。
set -eu

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cmd="${1:-help}"

case "$cmd" in
cli)
    BIN_DIR="${2:-$HOME/.local/share/todo/bin}"
    TODO_DIR="$(dirname "$BIN_DIR")"
    SERVER_DIR="$TODO_DIR/server"
    [ -f "$ROOT/dist/todo" ] || node "$ROOT/scripts/build.mjs"
    mkdir -p "$BIN_DIR" "$SERVER_DIR" "$HOME/.local/bin"
    cp "$ROOT/dist/todo" "$BIN_DIR/todo"
    cp "$ROOT/dist/todo-web" "$BIN_DIR/todo-web"
    cp "$ROOT/dist/todo-server" "$SERVER_DIR/todo-server"
    cp "$ROOT/dist/start.sh" "$SERVER_DIR/start.sh"
    chmod +x "$BIN_DIR/todo" "$BIN_DIR/todo-web" "$SERVER_DIR/todo-server" "$SERVER_DIR/start.sh"
    ln -sf "$BIN_DIR/todo" "$HOME/.local/bin/todo"
    ln -sf "$BIN_DIR/todo-web" "$HOME/.local/bin/todo-web"
    echo "已安装客户端 + server bundle:"
    echo "  $HOME/.local/bin/todo      （CLI，TASKS_SERVER 连 server）"
    echo "  $HOME/.local/bin/todo-web  （Web 服务器，WEB_PORT/TODO_API_BASE 可覆盖）"
    echo "  $SERVER_DIR/todo-server    （todo deploy 的复制来源）"
    echo "  $SERVER_DIR/start.sh"
    # 若 todo-web 守护进程在跑，自动重启以加载新页面
    PIDF="/tmp/todo-web-${WEB_PORT:-7424}.pid"
    if [ -f "$PIDF" ] && kill -0 "$(cat "$PIDF")" 2>/dev/null; then
      "$BIN_DIR/todo-web" restart
    fi
    echo "启动 Web: todo-web   （默认 http://localhost:7424，API 默认 http://localhost:7423）"
    echo "项目内部署 server: cd <项目> && todo deploy"
    ;;

dist)
    DEST="${2:-$PWD/.todo/runtime}"
    [ -f "$ROOT/dist/todo-server" ] || node "$ROOT/scripts/build.mjs"
    mkdir -p "$DEST"
    rm -f "$DEST/todo-web" "$DEST/task" "$DEST/task.js"   # 清理旧布局残留
    cp "$ROOT/dist/todo-server" "$DEST/"
    cp "$ROOT/scripts/start.sh.tmpl" "$DEST/start.sh"
    chmod +x "$DEST/start.sh"
    # 若服务原本在跑，自动重启以加载新构建
    PID_FILE="/tmp/todo-server-${PORT:-7423}.pid"
    if [ -f "$PID_FILE" ] && kill -0 "$(cat "$PID_FILE")" 2>/dev/null; then
      "$DEST/start.sh" restart
    fi
    echo "已部署 server 到 $DEST"
    echo "  启动: $DEST/start.sh start"
    echo "  数据: $(dirname "$DEST")/pages/"
    echo "  提醒: 将 .todo/runtime/ 与 .todo/data/ 加入项目 .gitignore"
    echo "  客户端(Web/CLI)不在 runtime —— 用 scripts/install.sh cli 安装到任意机器"
    ;;

server)
    DEST="${2:-$PWD/.todo/runtime}"
    mkdir -p "$DEST"
    rm -rf "$DEST/todo-server" "$DEST/todo-web"
    cp -r "$ROOT/todo-server" "$DEST/"
    rm -rf "$DEST/todo-server/test"
    cp "$ROOT/scripts/start.sh.tmpl" "$DEST/start.sh"
    chmod +x "$DEST/start.sh"
    echo "已部署到 $DEST（源码目录版）"
    echo "  启动: $DEST/start.sh start"
    echo "  数据: $(dirname "$DEST")/pages/"
    ;;

*)
    echo "用法: $0 [cli|dist|server] [目录]"
    exit 1
    ;;
esac
