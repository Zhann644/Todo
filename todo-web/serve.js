#!/usr/bin/env node
// serve.js — todo-web 静态服务器（零依赖；web 与 API 分机部署时用它托管前端）
//
// 用法: WEB_PORT=7424 node todo-web/serve.js
// 前端调用的 API 地址在 config.js 里配置（跨域需 server 端设置 CORS_ORIGIN）

import { createServer } from 'node:http';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { join, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.WEB_PORT) || 7424;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

createServer((req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    const rel = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname.slice(1));
    let file = join(ROOT, rel);
    if (!file.startsWith(ROOT)) {
      res.writeHead(403);
      return res.end('Forbidden');
    }
    if (!existsSync(file) || statSync(file).isDirectory()) {
      if (!extname(rel)) file = join(ROOT, 'index.html'); // 无扩展名路径回退首页
      if (!existsSync(file)) {
        res.writeHead(404);
        return res.end('Not Found');
      }
    }
    const body = readFileSync(file);
    res.writeHead(200, {
      'Content-Type': MIME[extname(file)] || 'application/octet-stream',
      'Content-Length': body.length,
      'Cache-Control': 'no-cache',
    });
    res.end(body);
  } catch (e) {
    res.writeHead(500);
    res.end('Internal Error');
  }
}).listen(PORT, () => {
  console.log(`todo-web serving on http://localhost:${PORT}`);
});
