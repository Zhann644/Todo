#!/usr/bin/env node
// todo-server.mjs — 单文件发行版（由 scripts/build.mjs 生成，勿手改）
// 用法: PORT=7423 DATA_DIR=./data node todo-server.mjs
import { DatabaseSync } from 'node:sqlite';
import { createServer } from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { mkdirSync } from 'node:fs';

// ── errors.js ──
const __ns_errors = (() => {
class HttpError extends Error {
  constructor(statusCode, message) {
    super(message);
    this.statusCode = statusCode;
  }
}
return { HttpError };
})();

// ── db.js ──
const __ns_db = (() => {
const SCHEMA = `
CREATE TABLE IF NOT EXISTS pages (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  title       TEXT NOT NULL,
  status      TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'archived')),
  created_at  TEXT NOT NULL,
  archived_at TEXT
);

CREATE TABLE IF NOT EXISTS tasks (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  page_id    INTEGER NOT NULL REFERENCES pages(id),
  seq        INTEGER NOT NULL,
  status     TEXT NOT NULL DEFAULT '🔲' CHECK (status IN ('✅', '🚧', '🔲', '❓', '❌')),
  section    TEXT,
  desc       TEXT NOT NULL,
  note       TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (page_id, seq)
);

CREATE INDEX IF NOT EXISTS idx_tasks_page ON tasks(page_id, seq);
`;

function openDb(dataDir = process.env.DATA_DIR || './data') {
  mkdirSync(dataDir, { recursive: true });
  const db = new DatabaseSync(join(dataDir, 'todo.db'));
  db.exec('PRAGMA journal_mode = WAL');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(SCHEMA);
  return db;
}
return { openDb };
})();

// ── router.js ──
const __ns_router = (() => {
class Router {
  #routes = [];

  add(method, pattern, handler, status = 200) {
    this.#routes.push({
      method,
      segs: pattern.split('/').filter(Boolean),
      handler,
      status,
    });
  }

  find(method, pathname) {
    const parts = pathname.split('/').filter(Boolean);
    outer: for (const r of this.#routes) {
      if (r.method !== method || r.segs.length !== parts.length) continue;
      const params = {};
      for (let i = 0; i < r.segs.length; i++) {
        const s = r.segs[i];
        if (s.startsWith(':')) params[s.slice(1)] = decodeURIComponent(parts[i]);
        else if (s !== parts[i]) continue outer;
      }
      return { handler: r.handler, params, status: r.status };
    }
    return null;
  }
}
return { Router };
})();

// ── pages.js ──
const __ns_pages = (() => {
const now = () => new Date().toISOString();

function statsFor(db, pageId) {
  const rows = db
    .prepare('SELECT status, COUNT(*) AS n FROM tasks WHERE page_id = ? GROUP BY status')
    .all(pageId);
  const counts = { '✅': 0, '🚧': 0, '🔲': 0, '❓': 0, '❌': 0 };
  let total = 0;
  for (const r of rows) {
    counts[r.status] = r.n;
    total += r.n;
  }
  return { counts, total, open: counts['🚧'] + counts['🔲'] + counts['❓'] };
}

function getPageRow(db, id) {
  const row = db.prepare('SELECT * FROM pages WHERE id = ?').get(id);
  if (!row) throw new __ns_errors.HttpError(404, `页 #${id} 不存在`);
  return row;
}

function assertOpen(row) {
  if (row.status === 'archived') throw new __ns_errors.HttpError(409, '页已归档封存，拒绝写操作');
}

function register(router, db) {
  const shapePage = (row) => ({
    id: row.id,
    title: row.title,
    status: row.status,
    created_at: row.created_at,
    archived_at: row.archived_at,
    stats: statsFor(db, row.id),
  });

  router.add('GET', '/api/pages', ({ query }) => {
    const includeArchived = query.get('include') === 'archived';
    const where = includeArchived ? '' : "WHERE status = 'open'";
    const order =
      includeArchived
        ? "ORDER BY CASE WHEN status = 'archived' THEN 1 ELSE 0 END, archived_at DESC, id ASC"
        : 'ORDER BY id ASC';
    return db.prepare(`SELECT * FROM pages ${where} ${order}`).all().map(shapePage);
  });

  router.add(
    'POST',
    '/api/pages',
    ({ body }) => {
      const title = String(body.title ?? '').trim();
      if (!title) throw new __ns_errors.HttpError(400, 'title 不能为空');
      const r = db
        .prepare('INSERT INTO pages (title, status, created_at) VALUES (?, ?, ?)')
        .run(title, 'open', now());
      return shapePage(db.prepare('SELECT * FROM pages WHERE id = ?').get(r.lastInsertRowid));
    },
    201,
  );

  router.add('GET', '/api/pages/:id', ({ params }) => shapePage(getPageRow(db, params.id)));

  router.add('PATCH', '/api/pages/:id', ({ params, body }) => {
    const page = getPageRow(db, params.id);
    assertOpen(page);
    const title = String(body.title ?? '').trim();
    if (!title) throw new __ns_errors.HttpError(400, 'title 不能为空');
    db.prepare('UPDATE pages SET title = ? WHERE id = ?').run(title, page.id);
    return shapePage(db.prepare('SELECT * FROM pages WHERE id = ?').get(page.id));
  });

  router.add('POST', '/api/pages/:id/archive', ({ params }) => {
    const page = getPageRow(db, params.id);
    assertOpen(page);
    db.prepare("UPDATE pages SET status = 'archived', archived_at = ? WHERE id = ?").run(
      now(),
      page.id,
    );
    return shapePage(db.prepare('SELECT * FROM pages WHERE id = ?').get(page.id));
  });

  // 恢复归档页（#22：防误触归档/重新拾起旧页）
  router.add('POST', '/api/pages/:id/unarchive', ({ params }) => {
    const page = getPageRow(db, params.id);
    if (page.status !== 'archived') throw new __ns_errors.HttpError(409, '页未归档，无需恢复');
    db.prepare("UPDATE pages SET status = 'open', archived_at = NULL WHERE id = ?").run(page.id);
    return shapePage(db.prepare('SELECT * FROM pages WHERE id = ?').get(page.id));
  });

  // 删除页（连带任务，不可恢复）
  router.add('DELETE', '/api/pages/:id', ({ params }) => {
    const page = getPageRow(db, params.id);
    db.prepare('DELETE FROM tasks WHERE page_id = ?').run(page.id);
    db.prepare('DELETE FROM pages WHERE id = ?').run(page.id);
    return { ok: true, id: page.id, title: page.title };
  });
}
return { statsFor, getPageRow, assertOpen, register };
})();

// ── tasks.js ──
const __ns_tasks = (() => {
const STATUSES = ['✅', '🚧', '🔲', '❓', '❌'];
const OPEN_STATUSES = ['🚧', '🔲', '❓'];
const now = () => new Date().toISOString();

function toLine(r) {
  return `#${r.seq} ${r.status} ${r.desc}${r.note ? ` —— ${r.note}` : ''}`;
}

function shapeTask(r) {
  const { page_status, page_title, ...t } = r;
  return { ...t, line: toLine(t) };
}

const shapeRow = (r) => ({ ...r, line: toLine(r) });

function getTaskRow(db, id) {
  const row = db
    .prepare(
      `SELECT t.*, p.status AS page_status, p.title AS page_title
       FROM tasks t JOIN pages p ON p.id = t.page_id WHERE t.id = ?`,
    )
    .get(id);
  if (!row) throw new __ns_errors.HttpError(404, `任务 #${id} 不存在`);
  return row;
}

function register(router, db) {
  // 页内任务列表（默认 open 切片，输出带可直接打印的 line 字段）
  router.add('GET', '/api/pages/:id/tasks', ({ params, query }) => {
    const page = __ns_pages.getPageRow(db, params.id);
    let where = 'page_id = ?';
    const args = [page.id];
    const f = query.get('filter') || 'open';
    if (f === 'open') {
      where += ` AND status IN (${OPEN_STATUSES.map(() => '?').join(',')})`;
      args.push(...OPEN_STATUSES);
    } else if (f !== 'all') {
      if (!STATUSES.includes(f))
        throw new __ns_errors.HttpError(400, `非法过滤器 '${f}'（open|all|${STATUSES.join('')}）`);
      where += ' AND status = ?';
      args.push(f);
    }
    return db
      .prepare(`SELECT * FROM tasks WHERE ${where} ORDER BY seq`)
      .all(...args)
      .map(shapeRow);
  });

  // 单任务
  router.add('GET', '/api/tasks/:id', ({ params }) => shapeTask(getTaskRow(db, params.id)));

  // 新增任务
  router.add(
    'POST',
    '/api/pages/:id/tasks',
    ({ params, body }) => {
      const page = __ns_pages.getPageRow(db, params.id);
      __ns_pages.assertOpen(page);
      const desc = String(body.desc ?? '').trim();
      if (!desc) throw new __ns_errors.HttpError(400, 'desc 不能为空');
      const section = String(body.section ?? '').trim() || null;
      const seq =
        db
          .prepare('SELECT COALESCE(MAX(seq), 0) + 1 AS next FROM tasks WHERE page_id = ?')
          .get(page.id).next;
      const ts = now();
      const r = db
        .prepare(
          `INSERT INTO tasks (page_id, seq, status, section, desc, created_at, updated_at)
           VALUES (?, ?, '🔲', ?, ?, ?, ?)`,
        )
        .run(page.id, seq, section, desc, ts, ts);
      return shapeTask(getTaskRow(db, r.lastInsertRowid));
    },
    201,
  );

  // 通用更新：status / desc / section / note（note 追加式）
  router.add('PATCH', '/api/tasks/:id', ({ params, body }) => {
    const row = getTaskRow(db, params.id);
    __ns_pages.assertOpen({ status: row.page_status });
    const set = [];
    const args = [];
    if (body.status !== undefined) {
      if (!STATUSES.includes(body.status))
        throw new __ns_errors.HttpError(400, `非法状态 '${body.status}'（${STATUSES.join('')}）`);
      set.push('status = ?');
      args.push(body.status);
    }
    if (body.desc !== undefined) {
      const d = String(body.desc).trim();
      if (!d) throw new __ns_errors.HttpError(400, 'desc 不能为空');
      set.push('desc = ?');
      args.push(d);
    }
    if (body.section !== undefined) {
      const s = String(body.section).trim();
      set.push('section = ?');
      args.push(s || null);
    }
    if (body.note !== undefined) {
      const n = String(body.note).trim();
      if (n) {
        set.push('note = ?');
        args.push(row.note ? `${row.note} —— ${n}` : n);
      }
    }
    if (!set.length) throw new __ns_errors.HttpError(400, '无可更新字段');
    set.push('updated_at = ?');
    args.push(now(), row.id);
    db.prepare(`UPDATE tasks SET ${set.join(', ')} WHERE id = ?`).run(...args);
    return shapeTask(getTaskRow(db, row.id));
  });

  // 删除单任务
  router.add('DELETE', '/api/tasks/:id', ({ params }) => {
    const row = getTaskRow(db, params.id);
    __ns_pages.assertOpen({ status: row.page_status });
    db.prepare('DELETE FROM tasks WHERE id = ?').run(row.id);
    return { ok: true, id: row.id };
  });
}
return { STATUSES, OPEN_STATUSES, toLine, register };
})();

// ── index.js ──
const __ns_index = (() => {
const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');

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
        reject(new __ns_errors.HttpError(413, '请求体过大'));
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
        reject(new __ns_errors.HttpError(400, '无效 JSON'));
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
          `SELECT * FROM tasks WHERE page_id = ? AND status IN (${__ns_tasks.OPEN_STATUSES.map(() => '?').join(',')}) ORDER BY seq`,
        )
        .all(p.id, ...__ns_tasks.OPEN_STATUSES)
        .map((r) => ({ ...r, line: __ns_tasks.toLine(r) })),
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
      ...__ns_pages.statsFor(db, p.id),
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

function createApp({ dataDir } = {}) {
  const db = __ns_db.openDb(dataDir);
  const router = new __ns_router.Router();
  __ns_pages.register(router, db);
  __ns_tasks.register(router, db);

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
    if (!q) throw new __ns_errors.HttpError(400, '缺少 q 参数');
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
        if (!m) throw new __ns_errors.HttpError(404, '未知接口');
        const body = ['POST', 'PATCH', 'PUT'].includes(req.method)
          ? await readBody(req)
          : {};
        return send(res, m.status, m.handler({ db, params: m.params, query: url.searchParams, body }), cors);
      }
      // 纯 API 服务：Web 界面由 todo-web/serve.js 单独托管
      return send(res, 404, {
        error: '这是 API 服务（无 Web 界面）。Web 入口见 todo-web/serve.js 端口（默认 7424）',
      });
    } catch (err) {
      const cors = corsHeaders(req);
      if (err instanceof __ns_errors.HttpError) return send(res, err.statusCode, { error: err.message }, cors);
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
return { createApp };
})();

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).toString();
if (isMain) {
  const port = Number(process.env.PORT) || 7423;
  __ns_index.createApp().listen(port, () => {
    console.log(`todo-server listening on http://localhost:${port}`);
  });
}
