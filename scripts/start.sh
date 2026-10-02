#!/usr/bin/env bash
# start.sh — todo-server 启动/停止（无 Docker 时的直跑方式）
#
# 用法:
#   scripts/start.sh            启动（自动清掉端口残留进程，避免 EADDRINUSE）
#   scripts/start.sh stop       停止（pid 文件 + 端口占用 + 进程匹配，三重清理）
#   scripts/start.sh restart    重启
#   scripts/start.sh status     查看状态
#
# 环境变量: PORT（默认 7423）、DATA_DIR（默认 ./data，相对仓库根）
set -eu

PORT="${PORT:-7423}"
DATA_DIR="${DATA_DIR:-./data}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PID_FILE="${DATA_DIR%/}/todo-server.pid"
LOG_FILE="${DATA_DIR%/}/server.log"
BASE="http://localhost:$PORT"

# 端口占用者（fuser/lsof 二选一，都没有则跳过）
port_pids() {
    if command -v fuser >/dev/null 2>&1; then
        fuser "$PORT"/tcp 2>/dev/null || true
    elif command -v lsof >/dev/null 2>&1; then
        lsof -ti tcp:"$PORT" 2>/dev/null || true
    fi
}

# 进程名匹配（兜底）
server_pids() {
    pgrep -f "node .*todo-server/src/index.js" 2>/dev/null || true
}

stop() {
    local pids
    pids="$( { cat "$PID_FILE" 2>/dev/null; echo; port_pids; echo; server_pids; echo; } | tr ' ' '\n' | grep -E '^[0-9]+$' | sort -un || true )"
    if [ -z "$pids" ]; then
        echo "无运行中的 todo-server"
        rm -f "$PID_FILE"
        return 0
    fi
    kill $pids 2>/dev/null || true
    sleep 0.5
    kill -9 $pids 2>/dev/null || true
    rm -f "$PID_FILE"
    echo "已停止: $(echo $pids | tr '\n' ' ')"
}

start() {
    stop >/dev/null 2>&1 || true   # 清残留，防 EADDRINUSE
    mkdir -p "$DATA_DIR"
    cd "$ROOT"
    PORT="$PORT" DATA_DIR="$DATA_DIR" nohup node todo-server/src/index.js >>"$LOG_FILE" 2>&1 &
    echo $! >"$PID_FILE"
    cd - >/dev/null
    # 健康检查：最多等 6 秒
    for _ in $(seq 1 20); do
        if curl -sf "$BASE/api/stats" >/dev/null 2>&1; then
            echo "todo-server 已启动: $BASE (pid $(cat "$PID_FILE")，日志 $LOG_FILE)"
            return 0
        fi
        sleep 0.3
    done
    echo "启动失败，日志尾部:" >&2
    tail -5 "$LOG_FILE" >&2
    exit 1
}

status() {
    if [ -f "$PID_FILE" ] && kill -0 "$(cat "$PID_FILE")" 2>/dev/null; then
        echo "运行中 (pid $(cat "$PID_FILE")): $BASE"
    else
        echo "未运行"
        exit 1
    fi
}

case "${1:-start}" in
    start) start ;;
    stop) stop ;;
    restart) stop; start ;;
    status) status ;;
    *) echo "用法: $0 [start|stop|restart|status]"; exit 1 ;;
esac
