import { createServer } from 'node:http';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { join, dirname, extname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { openDb } from './db.js';
import { Router } from './router.js';
import { register as registerPages, statsFor } from './pages.js';
import { register as registerTasks, toLine, STATUSES, OPEN_STATUSES } from './tasks.js';
import { HttpError } from './errors.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

const now = () => new Date().toISOString();

// CORS：web 与 API 分机部署时必须。
// CORS_ORIGIN='*'（默认）或逗号分隔的来源白名单，如 'http://a:7424,http://b'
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

// 跨页查询：所有 open 页的待办切片（Agent 会话恢复入口）
function openSlice(db) {
  return db
    .prepare("SELECT * FROM pages WHERE status = 'open' ORDER BY id")
    .all()
    .map((p) => ({
      page: { id: p.id, title: p.title },
      tasks: db
        .prepare(
          `SELECT * FROM tasks WHERE page_id = ? AND status IN (${OPEN_STATUSES.map(() => '?').join(',')}) ORDER BY seq`,
        )
        .all(p.id, ...OPEN_STATUSES)
        .map((r) => ({ ...r, line: toLine(r) })),
    }));
}

// 全局统计：每页各状态计数
function globalStats(db, includeArchived) {
  const where = includeArchived ? '' : "WHERE status = 'open'";
  return db
    .prepare(`SELECT * FROM pages ${where} ORDER BY id`)
    .all()
    .map((p) => ({
      page: { id: p.id, title: p.title, status: p.status },
      ...statsFor(db, p.id),
    }));
}

// 关键词搜索（跨 open 页）
function search(db, q) {
  const like = '%' + q.replace(/[\\%_]/g, (m) => '\\' + m) + '%';
  return db
    .prepare(
      `SELECT t.*, p.title AS page_title FROM tasks t
       JOIN pages p ON p.id = t.page_id
       WHERE p.status = 'open' AND t.desc LIKE ? ESCAPE '\\'
       ORDER BY t.page_id, t.seq`,
    )
    .all(like)
    .map((r) => ({
      page_id: r.page_id,
      page_title: r.page_title,
      id: r.id,
      seq: r.seq,
      status: r.status,
      desc: r.desc,
      note: r.note,
      line: `#${r.seq} ${r.status} ${r.desc}${r.note ? ` —— ${r.note}` : ''}`,
    }));
}

export function createApp({ dataDir, webDir } = {}) {
  const db = openDb(dataDir);
  const staticDir = webDir ?? join(ROOT, '..', 'todo-web');
  const router = new Router();
  registerPages(router, db);
  registerTasks(router, db);

  router.add('GET', '/api/open', ({ query }) => {
    const section = (query.get('section') || '').trim().toLowerCase();
    const groups = openSlice(db);
    if (!section) return groups;
    return groups
      .map((g) => ({
        ...g,
        tasks: g.tasks.filter((t) => t.toLowerCase().includes(section)),
      }))
      .filter((g) => g.tasks.length > 0);
  });

  router.add('GET', '/api/stats', ({ query }) =>
    globalStats(db, query.get('include') === 'archived'),
  );

  router.add('GET', '/api/search', ({ query }) => {
    const q = (query.get('q') || '').trim();
    if (!q) throw new HttpError(400, '缺少 q 参数');
    return search(db, q);
  });

  const server = createServer(async (req, res) => {
    try {
      const cors = corsHeaders(req);
      if (req.method === 'OPTIONS') {
        res.writeHead(204, cors);
        return res.end();
      }
      const url = new URL(req.url, 'http://localhost');
      if (url.pathname.startsWith('/api/')) {
        const m = router.find(req.method, url.pathname);
        if (!m) throw new HttpError(404, '未知接口');
        const body = ['POST', 'PATCH', 'PUT'].includes(req.method)
          ? await readBody(req)
          : {};
        return send(res, m.status, m.handler({ db, params: m.params, query: url.searchParams, body }), cors);
      }
      serveStatic(res, staticDir, url.pathname);
    } catch (err) {
      const cors = corsHeaders(req);
      if (err instanceof HttpError) return send(res, err.statusCode, { error: err.message }, cors);
      console.error(err);
      return send(res, 500, { error: '服务器内部错误' }, cors);
    }
  });

  server.on('close', () => db.close());
  return server;
}

function serveStatic(res, staticDir, pathname) {
  const rel = pathname === '/' ? 'index.html' : decodeURIComponent(pathname.slice(1));
  let file = join(staticDir, rel);
  if (!file.startsWith(staticDir)) return send(res, 403, { error: '禁止访问' });
  if (!existsSync(file) || statSync(file).isDirectory()) {
    // 无扩展名路径回退到 index.html（前端路由友好）
    if (!extname(rel)) file = join(staticDir, 'index.html');
    if (!existsSync(file)) return send(res, 404, { error: '未找到资源' });
  }
  const body = readFileSync(file);
  res.writeHead(200, {
    'Content-Type': MIME[extname(file)] || 'application/octet-stream',
    'Content-Length': body.length,
  });
  res.end(body);
}

const isMain =
  process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).toString();
if (isMain) {
  const port = Number(process.env.PORT) || 7423;
  createApp().listen(port, () => {
    console.log(`todo-server listening on http://localhost:${port}`);
  });
}
