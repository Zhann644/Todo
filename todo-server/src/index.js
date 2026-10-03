// index.js — 入口：纯 API（无静态托管）；存储为 .todo/pages/ 行格式文件
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
import { Router } from './router.js';
import { register as registerPages } from './pages.js';
import { register as registerTasks } from './tasks.js';
import { allPages, toLine, OPEN, statsFor } from './store.js';
import { HttpError } from './errors.js';


// CORS：web 与 API 分机部署时必须
const BASE_PATH = (process.env.BASE_PATH || '').replace(/\/+$/, ''); // 子路径挂载（#7）
const CORS_ORIGINS = (process.env.CORS_ORIGIN || '*').split(',').map((s) => s.trim());
const CORS_BASE = {
  'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Max-Age': '86400',
};
function corsHeaders(req) {
  const origin = req.headers.origin;
  const allow = CORS_ORIGINS.includes('*')
    ? '*'
    : origin && CORS_ORIGINS.includes(origin)
      ? origin
      : null;
  return allow ? { ...CORS_BASE, 'Access-Control-Allow-Origin': allow } : { ...CORS_BASE };
}

function send(res, status, data, extra = {}) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    ...extra,
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > 1 << 20) {
        reject(new HttpError(413, '请求体过大'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new HttpError(400, '无效 JSON'));
      }
    });
    req.on('error', reject);
  });
}

export function createApp() {
  const router = new Router();
  registerPages(router);
  registerTasks(router);

  // Agent 会话恢复：所有 open 页的待办切片（section=关键词过滤）
  router.add('GET', '/api/open', ({ query }) => {
    const section = (query.get('section') || '').trim().toLowerCase();
    const groups = allPages()
      .filter((p) => p.status === 'open')
      .map((p) => ({
        page: { id: p.id, title: p.title },
        tasks: p.tasks
          .filter((t) => OPEN.includes(t.status))
          .sort((a, b) => a.seq - b.seq)
          .map((t) => ({ ...t, id: `${p.id}-${t.seq}`, page_id: p.id, line: toLine(t) })),
      }));
    if (!section) return groups;
    return groups
      .map((g) => ({ ...g, tasks: g.tasks.filter((t) => t.line.toLowerCase().includes(section)) }))
      .filter((g) => g.tasks.length > 0);
  });

  router.add('GET', '/api/stats', ({ query }) =>
    allPages()
      .filter((p) => query.get('include') === 'archived' || p.status === 'open')
      .map((p) => ({ page: { id: p.id, title: p.title, status: p.status }, ...statsFor(p.tasks) })),
  );

  router.add('GET', '/api/search', ({ query }) => {
    const q = (query.get('q') || '').trim();
    if (!q) throw new HttpError(400, '缺少 q 参数');
    const like = q.toLowerCase();
    const out = [];
    for (const p of allPages()) {
      if (p.status !== 'open') continue;
      for (const t of p.tasks) {
        if (t.desc.toLowerCase().includes(like)) {
          out.push({ page_id: p.id, page_title: p.title, id: `${p.id}-${t.seq}`, seq: t.seq, status: t.status, desc: t.desc, note: t.note, line: toLine(t) });
        }
      }
    }
    return out;
  });

  const server = createServer(async (req, res) => {
    try {
      const cors = corsHeaders(req);
      if (req.method === 'OPTIONS') {
        res.writeHead(204, cors);
        return res.end();
      }
      const url = new URL(req.url, 'http://localhost');
      let pathname = url.pathname;
      if (BASE_PATH) {
        if (pathname === BASE_PATH) {
          res.writeHead(302, { Location: BASE_PATH + '/' });
          return res.end();
        }
        if (!pathname.startsWith(BASE_PATH + '/')) {
          throw new HttpError(404, '未挂载路径（BASE_PATH=' + BASE_PATH + '）');
        }
        pathname = pathname.slice(BASE_PATH.length) || '/';
      }
      if (pathname.startsWith('/api/')) {
        const m = router.find(req.method, pathname);
        if (!m) throw new HttpError(404, '未知接口');
        const body = ['POST', 'PATCH', 'PUT'].includes(req.method) ? await readBody(req) : {};
        return send(res, m.status, m.handler({ params: m.params, query: url.searchParams, body }), cors);
      }
      // 纯 API 服务：Web 界面由 todo-web 单独托管
      return send(res, 404, {
        error: '这是 API 服务（无 Web 界面）。Web 入口见 todo-web（默认 7424）',
      });
    } catch (err) {
      const cors = corsHeaders(req);
      if (err instanceof HttpError) return send(res, err.statusCode, { error: err.message }, cors);
      console.error(err);
      return send(res, 500, { error: '服务器内部错误' }, cors);
    }
  });

  return server;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const port = Number(process.env.PORT) || 7423;
  createApp().listen(port, () => {
    console.log(`todo-server listening on http://localhost:${port}`);
  });
}
