import { HttpError } from './errors.js';

const now = () => new Date().toISOString();

export function statsFor(db, pageId) {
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

export function getPageRow(db, id) {
  const row = db.prepare('SELECT * FROM pages WHERE id = ?').get(id);
  if (!row) throw new HttpError(404, `页 #${id} 不存在`);
  return row;
}

export function assertOpen(row) {
  if (row.status === 'archived') throw new HttpError(409, '页已归档封存，拒绝写操作');
}

export function register(router, db) {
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
      if (!title) throw new HttpError(400, 'title 不能为空');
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
    if (!title) throw new HttpError(400, 'title 不能为空');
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
    if (page.status !== 'archived') throw new HttpError(409, '页未归档，无需恢复');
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
