#!/usr/bin/env bash
# install.sh — 安装 CLI / 部署 server 运行时
#
# 用法:
#   scripts/install.sh cli                 安装 task 命令到 ~/.local/share/todo/bin，软链 ~/.local/bin
#   scripts/install.sh server [目标目录]    部署 server+web 到项目（默认 ./.todo/runtime）
#
# server 部署后: <目标>/start.sh start|stop；Web 端 config.js 里 TODO_API_BASE 指向 API 地址
set -eu

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cmd="${1:-help}"

case "$cmd" in
cli)
    BIN_DIR="${2:-$HOME/.local/share/todo/bin}"
    mkdir -p "$BIN_DIR" "$HOME/.local/bin"
    cp "$ROOT/todo-cli/task.js" "$BIN_DIR/task"
    chmod +x "$BIN_DIR/task"
    ln -sf "$BIN_DIR/task" "$HOME/.local/bin/task"
    echo "已安装: $HOME/.local/bin/task → $BIN_DIR/task"
    echo "使用前设置: export TASKS_SERVER=http://<server地址>:7423"
    echo "当前页文件: ~/.tasks-page（也可用 TASKS_PAGE 覆盖）"
    ;;

server)
    DEST="${2:-$PWD/.todo/runtime}"
    mkdir -p "$DEST"
    rm -rf "$DEST/todo-server" "$DEST/todo-web"
    cp -r "$ROOT/todo-server" "$ROOT/todo-web" "$DEST/"
    rm -rf "$DEST/todo-server/test"

    cat > "$DEST/start.sh" <<'RUNNER'
#!/usr/bin/env bash
# 生成的启停脚本：运行 API + web
set -eu
cd "$(dirname "$0")"
PORT="${PORT:-7423}"
WEB_PORT="${WEB_PORT:-7424}"
DATA_DIR="${DATA_DIR:-$PWD/../data}"  # 数据在 .todo/data（runtime 的上一级）
mkdir -p "$DATA_DIR"

stop() {
    [ -f "$DATA_DIR/server.pid" ] && kill "$(cat "$DATA_DIR/server.pid")" 2>/dev/null || true
    [ -f "$DATA_DIR/web.pid" ] && kill "$(cat "$DATA_DIR/web.pid")" 2>/dev/null || true
    rm -f "$DATA_DIR/server.pid" "$DATA_DIR/web.pid"
}

case "${1:-start}" in
start)
    stop
    sleep 0.3
    PORT="$PORT" DATA_DIR="$DATA_DIR" nohup node todo-server/src/index.js >>"$DATA_DIR/server.log" 2>&1 &
    echo $! >"$DATA_DIR/server.pid"
    WEB_PORT="$WEB_PORT" nohup node todo-web/serve.js >>"$DATA_DIR/web.log" 2>&1 &
    echo $! >"$DATA_DIR/web.pid"
    echo "API http://localhost:$PORT · Web http://localhost:$WEB_PORT"
    echo "分机访问 Web 时：编辑 todo-web/config.js 里 TODO_API_BASE 指向 API 地址"
    ;;
stop)
    stop
    echo "已停止"
    ;;
restart)
    stop; sleep 0.3; "$0" start
    ;;
*)
    echo "用法: $0 [start|stop|restart]"
    exit 1
    ;;
esac
RUNNER
    chmod +x "$DEST/start.sh"

    echo "已部署到 $DEST"
    echo "  启动: $DEST/start.sh start"
    echo "  停止: $DEST/start.sh stop"
    echo "  数据: ${DEST%/*}/data/（SQLite，备份=复制；升级只需重新部署 runtime）"
    echo "  提醒: 将 .todo/ 加入项目 .gitignore"
    ;;

*)
    echo "用法: $0 [cli|server] [目录]"
    exit 1
    ;;
esac
