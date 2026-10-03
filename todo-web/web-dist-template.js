#!/usr/bin/env node
// web-dist-template.js — todo-web 单文件版的源模板（build.mjs 读取此文件并注入内联页面）
// 用法: todo-web [start|stop|restart|status|fg]
const { createServer } = require('node:http');
const { spawn } = require('node:child_process');
const { readFileSync, writeFileSync, unlinkSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');

const PORT = Number(process.env.WEB_PORT) || 7424;
const API_BASE = process.env.TODO_API_BASE || 'http://localhost:7423';
const PID_FILE = join(tmpdir(), `todo-web-${PORT}.pid`);
const HTML = '__HTML_JSON__'; // build.mjs 替换为 JSON 字符串

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function serve() {
  writeFileSync(PID_FILE, String(process.pid));
  const server = createServer((req, res) => {
    const body = HTML.replaceAll('__API_BASE__', API_BASE);
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Length': Buffer.byteLength(body),
      'Cache-Control': 'no-cache',
    });
    res.end(body);
  });
  server.on('error', (err) => {
    console.error(`错误: ${err.code === 'EADDRINUSE' ? `端口 ${PORT} 已被占用（可能有旧实例在跑，试试 todo-web stop 或手动 kill）` : err.message}`);
    process.exit(1);
  });
  server.listen(PORT, () => {
    console.log(`todo-web http://localhost:${PORT} (API: ${API_BASE}) pid=${process.pid}`);
  });
  const cleanup = () => { try { unlinkSync(PID_FILE); } catch { /* 已清理 */ } };
  process.on('exit', cleanup);
  process.on('SIGINT', () => { cleanup(); process.exit(0); });
  process.on('SIGTERM', () => { cleanup(); process.exit(0); });
}

function readPid() {
  try { return Number(readFileSync(PID_FILE, 'utf8').trim()); } catch { return null; }
}
function alive(pid) {
  try { process.kill(pid, 0); return true; } catch { return false; }
}
function runningPid() {
  const pid = readPid();
  return pid && alive(pid) ? pid : null;
}
async function portUp() {
  try { const r = await fetch(`http://localhost:${PORT}/`); return r.ok; } catch { return false; }
}

async function start() {
  const pid = runningPid();
  if (pid) return console.log(`todo-web 已在运行 (pid ${pid}) http://localhost:${PORT}`);
  if (await portUp()) {
    console.error(`错误: 端口 ${PORT} 已有服务在跑（可能是旧实例，无 pid 文件）。请手动处理后再 start。`);
    process.exit(1);
  }
  const child = spawn(process.execPath, [__filename, '__serve'], {
    detached: true,
    stdio: 'ignore',
    env: process.env,
  });
  child.unref();
  for (let i = 0; i < 20; i++) {
    if (await portUp()) {
      return console.log(`todo-web 已启动 http://localhost:${PORT} (pid ${child.pid})`);
    }
    await sleep(150);
  }
  console.error('todo-web 启动失败');
  process.exit(1);
}

async function stop() {
  const pid = runningPid();
  if (!pid) {
    try { unlinkSync(PID_FILE); } catch { /* 无 pid 文件 */ }
    return console.log('todo-web 未在运行');
  }
  process.kill(pid, 'SIGTERM');
  for (let i = 0; i < 20 && alive(pid); i++) await sleep(100);
  try { unlinkSync(PID_FILE); } catch { /* 已清理 */ }
  console.log(`已停止 (pid ${pid})`);
}

async function main() {
  const cmd = process.argv[2] || 'start';
  switch (cmd) {
    case 'start': return start();
    case 'fg': return serve(); // 前台运行（调试）
    case '__serve': return serve(); // 守护化内部入口
    case 'stop': return stop();
    case 'restart': await stop(); await start(); return;
    case 'status': {
      const pid = runningPid();
      return console.log(pid ? `运行中 (pid ${pid}) http://localhost:${PORT}` : '未运行');
    }
    default:
      console.log('用法: todo-web [start|stop|restart|status|fg]');
      process.exit(1);
  }
}

main();
