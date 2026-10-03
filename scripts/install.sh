#!/usr/bin/env bash
# install.sh — 安装客户端 / 部署 server 运行时
#
# 用法:
#   scripts/install.sh cli                 安装客户端（todo + todo-web）到 ~/.local/share/todo/bin，软链 ~/.local/bin
#   scripts/install.sh dist [目标目录]     部署 server 到项目（默认 ./.todo/runtime）：仅 todo-server.mjs + start.sh
#   scripts/install.sh server [目标目录]   源码目录版部署（同上布局）
#
# 布局：server 程序在 <目标>/，数据在 <目标>/../data（即 .todo/runtime 与 .todo/data）
# 客户端装任意处（如 ~/.local/share/todo/bin），用 TODO_API_BASE / TASKS_SERVER 连接 server
set -eu

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cmd="${1:-help}"

case "$cmd" in
cli)
    BIN_DIR="${2:-$HOME/.local/share/todo/bin}"
    mkdir -p "$BIN_DIR" "$HOME/.local/bin"
    cp "$ROOT/dist/todo" "$BIN_DIR/todo"
    cp "$ROOT/dist/todo-web.mjs" "$BIN_DIR/todo-web"
    chmod +x "$BIN_DIR/todo" "$BIN_DIR/todo-web"
    ln -sf "$BIN_DIR/todo" "$HOME/.local/bin/todo"
    ln -sf "$BIN_DIR/todo-web" "$HOME/.local/bin/todo-web"
    echo "已安装客户端:"
    echo "  $HOME/.local/bin/todo      （CLI，TASKS_SERVER 连 server）"
    echo "  $HOME/.local/bin/todo-web  （Web 服务器，WEB_PORT/TODO_API_BASE 可覆盖）"
    echo "启动 Web: todo-web   （默认 http://localhost:7424，API 默认 http://localhost:7423）"
    ;;

dist)
    DEST="${2:-$PWD/.todo/runtime}"
    [ -f "$ROOT/dist/todo-server.mjs" ] || node "$ROOT/scripts/build.mjs"
    mkdir -p "$DEST"
    rm -f "$DEST/todo-web.mjs" "$DEST/task" "$DEST/task.js"   # 清理旧布局残留
    cp "$ROOT/dist/todo-server.mjs" "$DEST/"
    cp "$ROOT/dist/start.sh" "$DEST/"
    chmod +x "$DEST/start.sh"
    echo "已部署 server 到 $DEST"
    echo "  启动: $DEST/start.sh start"
    echo "  数据: $(dirname "$DEST")/data/"
    echo "  提醒: 将 .todo/ 加入项目 .gitignore"
    echo "  客户端(Web/CLI)不在 runtime —— 用 scripts/install.sh cli 安装到任意机器"
    ;;

server)
    DEST="${2:-$PWD/.todo/runtime}"
    mkdir -p "$DEST"
    rm -rf "$DEST/todo-server" "$DEST/todo-web"
    cp -r "$ROOT/todo-server" "$DEST/"
    rm -rf "$DEST/todo-server/test"
    SRV="todo-server/src/index.js"
    cat > "$DEST/start.sh" <<RUNNER
#!/usr/bin/env bash
# 生成的启停脚本（源码目录版）
set -eu
cd "\$(dirname "\$0")"
PORT="\${PORT:-7423}"
DATA_DIR="\${DATA_DIR:-\$PWD/../data}"
mkdir -p "\$DATA_DIR"
stop() {
    [ -f "\$DATA_DIR/server.pid" ] && kill "\$(cat "\$DATA_DIR/server.pid")" 2>/dev/null || true
    rm -f "\$DATA_DIR/server.pid"
}
case "\${1:-start}" in
start)
    stop; sleep 0.3
    PORT="\$PORT" DATA_DIR="\$DATA_DIR" nohup node $SRV >>"\$DATA_DIR/server.log" 2>&1 &
    echo \$! >"\$DATA_DIR/server.pid"
    echo "todo-server API http://localhost:\$PORT（数据 \$DATA_DIR）"
    ;;
stop)
    stop; echo "已停止"
    ;;
restart)
    stop; sleep 0.3; "\$0" start
    ;;
*)
    echo "用法: \$0 [start|stop|restart]"; exit 1
    ;;
esac
RUNNER
    chmod +x "$DEST/start.sh"
    echo "已部署到 $DEST（源码目录版）"
    echo "  启动: $DEST/start.sh start"
    echo "  数据: $(dirname "$DEST")/data/"
    ;;

*)
    echo "用法: $0 [cli|dist|server] [目录]"
    exit 1
    ;;
esac
