import { HttpError } from './errors.js';
import { getPageRow, assertOpen } from './pages.js';

export const STATUSES = ['✅', '🚧', '🔲', '❓', '❌'];
export const OPEN_STATUSES = ['🚧', '🔲', '❓'];
const now = () => new Date().toISOString();

export function toLine(r) {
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
  if (!row) throw new HttpError(404, `任务 #${id} 不存在`);
  return row;
}

export function register(router, db) {
  // 页内任务列表（默认 open 切片，输出带可直接打印的 line 字段）
  router.add('GET', '/api/pages/:id/tasks', ({ params, query }) => {
    const page = getPageRow(db, params.id);
    let where = 'page_id = ?';
    const args = [page.id];
    const f = query.get('filter') || 'open';
    if (f === 'open') {
      where += ` AND status IN (${OPEN_STATUSES.map(() => '?').join(',')})`;
      args.push(...OPEN_STATUSES);
    } else if (f !== 'all') {
      if (!STATUSES.includes(f))
        throw new HttpError(400, `非法过滤器 '${f}'（open|all|${STATUSES.join('')}）`);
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
      const page = getPageRow(db, params.id);
      assertOpen(page);
      const desc = String(body.desc ?? '').trim();
      if (!desc) throw new HttpError(400, 'desc 不能为空');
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
    assertOpen({ status: row.page_status });
    const set = [];
    const args = [];
    if (body.status !== undefined) {
      if (!STATUSES.includes(body.status))
        throw new HttpError(400, `非法状态 '${body.status}'（${STATUSES.join('')}）`);
      set.push('status = ?');
      args.push(body.status);
    }
    if (body.desc !== undefined) {
      const d = String(body.desc).trim();
      if (!d) throw new HttpError(400, 'desc 不能为空');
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
    if (!set.length) throw new HttpError(400, '无可更新字段');
    set.push('updated_at = ?');
    args.push(now(), row.id);
    db.prepare(`UPDATE tasks SET ${set.join(', ')} WHERE id = ?`).run(...args);
    return shapeTask(getTaskRow(db, row.id));
  });

  // 删除单任务
  router.add('DELETE', '/api/tasks/:id', ({ params }) => {
    const row = getTaskRow(db, params.id);
    assertOpen({ status: row.page_status });
    db.prepare('DELETE FROM tasks WHERE id = ?').run(row.id);
    return { ok: true, id: row.id };
  });
}
