#!/usr/bin/env bash
# start.sh — todo-server(API) + todo-web(静态) 启停（无 Docker 时直跑）
#
# 用法:
#   scripts/start.sh            启动 API(:7423) + web(:7424)，启动前清理端口残留
#   scripts/start.sh stop       全部停止
#   scripts/start.sh restart    重启
#   scripts/start.sh status     查看状态
#
# 环境变量: PORT(7423)、WEB_PORT(7424)、DATA_DIR(./data)、CORS_ORIGIN(web 分机部署时设为站点来源)
set -eu

PORT="${PORT:-7423}"
WEB_PORT="${WEB_PORT:-7424}"
DATA_DIR="${DATA_DIR:-./data}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PID_FILE="${DATA_DIR%/}/todo-server.pid"
PID_FILE_WEB="${DATA_DIR%/}/todo-web.pid"
LOG_FILE="${DATA_DIR%/}/server.log"
LOG_FILE_WEB="${DATA_DIR%/}/web.log"

# 端口占用者（fuser/lsof 二选一）
port_pids() {
    if command -v fuser >/dev/null 2>&1; then
        fuser "$1"/tcp 2>/dev/null || true
    elif command -v lsof >/dev/null 2>&1; then
        lsof -ti tcp:"$1" 2>/dev/null || true
    fi
}

# 进程名匹配（兜底）
app_pids() {
    pgrep -f "node .*todo-server/src/index.js" 2>/dev/null || true
    pgrep -f "node .*todo-web/serve.js" 2>/dev/null || true
}

stop() {
    local pids
    pids="$( {
        cat "$PID_FILE" 2>/dev/null; echo
        cat "$PID_FILE_WEB" 2>/dev/null; echo
        port_pids "$PORT"; echo
        port_pids "$WEB_PORT"; echo
        app_pids; echo
    } | tr ' ' '\n' | grep -E '^[0-9]+$' | sort -un || true )"
    if [ -z "$pids" ]; then
        echo "无运行中的 todo 进程"
        rm -f "$PID_FILE" "$PID_FILE_WEB"
        return 0
    fi
    kill $pids 2>/dev/null || true
    sleep 0.5
    kill -9 $pids 2>/dev/null || true
    rm -f "$PID_FILE" "$PID_FILE_WEB"
    echo "已停止: $(echo $pids | tr '\n' ' ')"
}

wait_up() { # wait_up <url> — 最多等 6 秒
    for _ in $(seq 1 20); do
        curl -sf "$1" >/dev/null 2>&1 && return 0
        sleep 0.3
    done
    return 1
}

start() {
    stop >/dev/null 2>&1 || true   # 清残留，防 EADDRINUSE
    mkdir -p "$DATA_DIR"
    cd "$ROOT"

    PORT="$PORT" DATA_DIR="$DATA_DIR" nohup node todo-server/src/index.js >>"$LOG_FILE" 2>&1 &
    echo $! >"$PID_FILE"
    WEB_PORT="$WEB_PORT" nohup node todo-web/serve.js >>"$LOG_FILE_WEB" 2>&1 &
    echo $! >"$PID_FILE_WEB"
    cd - >/dev/null

    if wait_up "http://localhost:$PORT/api/stats"; then
        echo "todo-server API : http://localhost:$PORT (pid $(cat "$PID_FILE")，日志 $LOG_FILE)"
    else
        echo "todo-server 启动失败，日志尾部:" >&2; tail -5 "$LOG_FILE" >&2; exit 1
    fi
    if wait_up "http://localhost:$WEB_PORT/"; then
        echo "todo-web      : http://localhost:$WEB_PORT (pid $(cat "$PID_FILE_WEB")，日志 $LOG_FILE_WEB)"
    else
        echo "todo-web 启动失败，日志尾部:" >&2; tail -5 "$LOG_FILE_WEB" >&2; exit 1
    fi
}

status() {
    local ok=0
    if [ -f "$PID_FILE" ] && kill -0 "$(cat "$PID_FILE")" 2>/dev/null; then
        echo "API : 运行中 (pid $(cat "$PID_FILE")): http://localhost:$PORT"
    else
        echo "API : 未运行"; ok=1
    fi
    if [ -f "$PID_FILE_WEB" ] && kill -0 "$(cat "$PID_FILE_WEB")" 2>/dev/null; then
        echo "web : 运行中 (pid $(cat "$PID_FILE_WEB")): http://localhost:$WEB_PORT"
    else
        echo "web : 未运行"; ok=1
    fi
    exit $ok
}

case "${1:-start}" in
    start) start ;;
    stop) stop ;;
    restart) stop; start ;;
    status) status ;;
    *) echo "用法: $0 [start|stop|restart|status]"; exit 1 ;;
esac
