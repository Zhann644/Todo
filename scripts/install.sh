#!/usr/bin/env bash
# install.sh — 安装 CLI / 部署 server 运行时
#
# 用法:
#   scripts/install.sh cli                 安装 task 命令到 ~/.local/share/todo/bin，软链 ~/.local/bin
#   scripts/install.sh server [目标目录]    部署源码目录版（默认 ./.todo/runtime）
#   scripts/install.sh dist [目标目录]     部署单文件版（dist/todo-server.mjs + todo-web.mjs + task.js）
#
# 布局：程序在 <目标>/，数据在 <目标>/../data（即 .todo/runtime 与 .todo/data）
set -eu

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cmd="${1:-help}"

gen_start() { # gen_start <目录> <运行模式: src|dist>
    local DEST="$1" MODE="$2"
    local SRV="todo-server/src/index.js" WEB="todo-web/serve.js"
    [ "$MODE" = dist ] && SRV="todo-server.mjs" && WEB="todo-web.mjs"
    cat > "$DEST/start.sh" <<RUNNER
#!/usr/bin/env bash
# 生成的启停脚本（模式: $MODE）
set -eu
cd "\$(dirname "\$0")"
PORT="\${PORT:-7423}"
WEB_PORT="\${WEB_PORT:-7424}"
DATA_DIR="\${DATA_DIR:-\$PWD/../data}"
API_BASE="\${TODO_API_BASE:-http://localhost:\$PORT}"
mkdir -p "\$DATA_DIR"

stop() {
    [ -f "\$DATA_DIR/server.pid" ] && kill "\$(cat "\$DATA_DIR/server.pid")" 2>/dev/null || true
    [ -f "\$DATA_DIR/web.pid" ] && kill "\$(cat "\$DATA_DIR/web.pid")" 2>/dev/null || true
    rm -f "\$DATA_DIR/server.pid" "\$DATA_DIR/web.pid"
}

case "\${1:-start}" in
start)
    stop
    sleep 0.3
    PORT="\$PORT" DATA_DIR="\$DATA_DIR" nohup node $SRV >>"\$DATA_DIR/server.log" 2>&1 &
    echo \$! >"\$DATA_DIR/server.pid"
    WEB_PORT="\$WEB_PORT" TODO_API_BASE="\$API_BASE" nohup node $WEB >>"\$DATA_DIR/web.log" 2>&1 &
    echo \$! >"\$DATA_DIR/web.pid"
    echo "API http://localhost:\$PORT · Web http://localhost:\$WEB_PORT · 数据 \$DATA_DIR"
    ;;
stop)
    stop
    echo "已停止"
    ;;
restart)
    stop; sleep 0.3; "\$0" start
    ;;
*)
    echo "用法: \$0 [start|stop|restart]"
    exit 1
    ;;
esac
RUNNER
    chmod +x "$DEST/start.sh"
}

case "$cmd" in
cli)
    BIN_DIR="${2:-$HOME/.local/share/todo/bin}"
    mkdir -p "$BIN_DIR" "$HOME/.local/bin"
    cp "$ROOT/todo-cli/task.js" "$BIN_DIR/task"
    chmod +x "$BIN_DIR/task"
    ln -sf "$BIN_DIR/task" "$HOME/.local/bin/task"
    echo "已安装: $HOME/.local/bin/task → $BIN_DIR/task"
    echo "使用前设置: export TASKS_SERVER=http://<server地址>:7423"
    ;;

server)
    DEST="${2:-$PWD/.todo/runtime}"
    mkdir -p "$DEST"
    rm -rf "$DEST/todo-server" "$DEST/todo-web"
    cp -r "$ROOT/todo-server" "$ROOT/todo-web" "$DEST/"
    rm -rf "$DEST/todo-server/test"
    gen_start "$DEST" src
    echo "已部署到 $DEST（源码目录版）"
    echo "  启动: $DEST/start.sh start"
    echo "  数据: $(dirname "$DEST")/data/"
    echo "  提醒: 将 .todo/ 加入项目 .gitignore"
    ;;

dist)
    DEST="${2:-$PWD/.todo/runtime}"
    # dist 缺失则自动构建
    [ -f "$ROOT/dist/todo-server.mjs" ] || node "$ROOT/scripts/build.mjs"
    mkdir -p "$DEST"
    cp "$ROOT/dist/todo-server.mjs" "$ROOT/dist/todo-web.mjs" "$DEST/"
    cp "$ROOT/dist/task.js" "$DEST/task"
    chmod +x "$DEST/task"
    gen_start "$DEST" dist
    echo "已部署到 $DEST（单文件版）"
    echo "  启动: $DEST/start.sh start"
    echo "  停止: $DEST/start.sh stop"
    echo "  数据: $(dirname "$DEST")/data/"
    echo "  CLI : $DEST/task（或用 install.sh cli 安装到用户目录）"
    echo "  提醒: 将 .todo/ 加入项目 .gitignore"
    ;;

*)
    echo "用法: $0 [cli|server|dist] [目录]"
    exit 1
    ;;
esac
