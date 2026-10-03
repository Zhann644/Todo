#!/usr/bin/env bash
# todo-server 启停（与 todo-server.mjs 同目录放置；数据在 ../data）
set -eu
cd "$(dirname "$0")"
PORT="${PORT:-7423}"
DATA_DIR="${DATA_DIR:-$PWD/../data}"
mkdir -p "$DATA_DIR"

stop() {
    [ -f "$DATA_DIR/server.pid" ] && kill "$(cat "$DATA_DIR/server.pid")" 2>/dev/null || true
    rm -f "$DATA_DIR/server.pid"
}

case "${1:-start}" in
start)
    stop; sleep 0.3
    PORT="$PORT" DATA_DIR="$DATA_DIR" nohup node todo-server.mjs >>"$DATA_DIR/server.log" 2>&1 &
    echo $! >"$DATA_DIR/server.pid"
    echo "todo-server API http://localhost:$PORT（数据 $DATA_DIR）"
    ;;
stop)
    stop; echo "已停止"
    ;;
restart)
    stop; sleep 0.3; "$0" start
    ;;
*)
    echo "用法: $0 [start|stop|restart]"; exit 1
    ;;
esac
