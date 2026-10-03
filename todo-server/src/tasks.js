// tasks.js — 任务路由（存储：store.js 行格式文件；任务 id = 「页id-seq」）
import { HttpError } from './errors.js';
import { STATUSES, OPEN, toLine, shapeTask, getPage, assertOpen, createTask, updateTask, deleteTask } from './store.js';

function parseTaskId(id) {
  const m = String(id).match(/^(\d+)-(\d+)$/);
  if (!m) throw new HttpError(404, `任务 '${id}' 不存在`);
  return { pageId: Number(m[1]), seq: Number(m[2]) };
}

export function register(router) {
  router.add('GET', '/api/pages/:id/tasks', ({ params, query }) => {
    const page = getPage(Number(params.id));
    let tasks = [...page.tasks].sort((a, b) => a.seq - b.seq);
    const f = query.get('filter') || 'open';
    if (f === 'open') tasks = tasks.filter((t) => OPEN.includes(t.status));
    else if (f !== 'all') {
      if (!STATUSES.includes(f)) throw new HttpError(400, `非法过滤器 '${f}'（open|all|${STATUSES.join('')}）`);
      tasks = tasks.filter((t) => t.status === f);
    }
    return tasks.map((t) => ({ ...t, id: `${page.id}-${t.seq}`, page_id: page.id, line: toLine(t) }));
  });

  router.add('GET', '/api/tasks/:id', ({ params }) => {
    const { pageId, seq } = parseTaskId(params.id);
    const t = getPage(pageId).tasks.find((t) => t.seq === seq);
    if (!t) throw new HttpError(404, `任务 '${params.id}' 不存在`);
    return { ...t, id: `${pageId}-${seq}`, page_id: pageId, line: toLine(t) };
  });

  router.add('POST', '/api/pages/:id/tasks', ({ params, body }, ctx) => {
    const page = getPage(Number(params.id));
    assertOpen(page);
    const desc = String(body.desc ?? '').trim();
    if (!desc) throw new HttpError(400, 'desc 不能为空');
    const section = String(body.section ?? '').trim() || null;
    const t = createTask(page, { desc, section });
    return { ...t, line: toLine(t) };
  }, 201);

  router.add('PATCH', '/api/tasks/:id', ({ params, body }) => {
    const { pageId, seq } = parseTaskId(params.id);
    const page = getPage(pageId);
    assertOpen(page);
    const fields = {};
    if (body.status !== undefined) {
      if (!STATUSES.includes(body.status)) throw new HttpError(400, `非法状态 '${body.status}'（${STATUSES.join('')}）`);
      fields.status = body.status;
    }
    if (body.desc !== undefined) {
      const d = String(body.desc).trim();
      if (!d) throw new HttpError(400, 'desc 不能为空');
      fields.desc = d;
    }
    if (body.section !== undefined) fields.section = String(body.section).trim();
    if (body.note !== undefined) fields.note = String(body.note).trim();
    if (body.noteSet !== undefined) fields.noteSet = String(body.noteSet).trim();
    if (!Object.keys(fields).length) throw new HttpError(400, '无可更新字段');
    const t = updateTask(page, seq, fields);
    return { ...t, line: toLine(t) };
  });

  router.add('DELETE', '/api/tasks/:id', ({ params }) => {
    const { pageId, seq } = parseTaskId(params.id);
    const page = getPage(pageId);
    assertOpen(page);
    const t = page.tasks.find((t) => t.seq === seq);
    deleteTask(page, seq);
    return { ok: true, id: `${pageId}-${seq}`, desc: t?.desc };
  });
}
