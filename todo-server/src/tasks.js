// tasks.js — 任务路由（存储：store.js 行格式文件；任务 id = 「页id-seq」）
import { HttpError } from './errors.js';
import {
  STATUSES,
  OPEN,
  blockedBy,
  shapeTask,
  getPage,
  assertOpen,
  createTask,
  updateTask,
  deleteTask,
  addComment,
  deleteComment,
} from './store.js';

function parseTaskId(id) {
  const m = String(id).match(/^(\d+)-(\d+)$/);
  if (!m) throw new HttpError(404, `任务 '${id}' 不存在`);
  return { pageId: Number(m[1]), seq: Number(m[2]) };
}

const findTask = (page, seq) => {
  const t = page.tasks.find((x) => x.seq === seq);
  if (!t) throw new HttpError(404, `任务 #${seq} 不存在`);
  return t;
};

function parseParent(value) {
  if (value === null || value === undefined || value === '') return null;
  const parent = Number(value);
  if (!Number.isInteger(parent) || parent <= 0) throw new HttpError(400, 'parent 必须是正整数或 null');
  return parent;
}

function parseDeps(value) {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) throw new HttpError(400, 'deps 必须是数组');
  return value;
}

const trimOrNull = (value) => (value == null ? null : String(value).trim() || null);

export function register(router) {
  router.add('GET', '/api/pages/:id/tasks', ({ params, query }) => {
    const page = getPage(Number(params.id));
    let tasks = [...page.tasks].sort((a, b) => a.seq - b.seq);
    const f = query.get('filter') || 'open';
    if (f === 'open') tasks = tasks.filter((t) => OPEN.includes(t.status));
    else if (f === 'all') {
      // 全部
    } else if (f === 'blocked') {
      tasks = tasks.filter((t) => OPEN.includes(t.status) && blockedBy(page.tasks, t).length > 0);
    } else if (STATUSES.includes(f)) {
      tasks = tasks.filter((t) => t.status === f);
    } else {
      throw new HttpError(400, `非法过滤器 '${f}'（open|all|blocked|${STATUSES.join('')}）`);
    }
    return tasks.map((t) => shapeTask(page, t));
  });

  router.add('GET', '/api/tasks/:id', ({ params }) => {
    const { pageId, seq } = parseTaskId(params.id);
    const page = getPage(pageId);
    return shapeTask(page, findTask(page, seq));
  });

  router.add('POST', '/api/pages/:id/tasks', ({ params, body }) => {
    const page = getPage(Number(params.id));
    assertOpen(page);
    const desc = String(body.desc ?? '').trim();
    if (!desc) throw new HttpError(400, 'desc 不能为空');
    const parent = parseParent(body.parent);
    // 子任务未显式给分区时继承父任务分区，保证建完就在同一分组里
    const section =
      body.section !== undefined
        ? trimOrNull(body.section)
        : parent == null
          ? null
          : (page.tasks.find((t) => t.seq === parent)?.section ?? null);
    const deps = body.deps === undefined ? [] : parseDeps(body.deps);
    return createTask(page, { desc, section, parent, deps });
  }, 201);

  router.add('PATCH', '/api/tasks/:id', ({ params, body }) => {
    const { pageId, seq } = parseTaskId(params.id);
    const page = getPage(pageId);
    assertOpen(page);
    const fields = {};
    if (body.status !== undefined) {
      if (!STATUSES.includes(body.status)) {
        throw new HttpError(400, `非法状态 '${body.status}'（${STATUSES.join('')}）`);
      }
      fields.status = body.status;
    }
    if (body.desc !== undefined) {
      const d = body.desc == null ? '' : String(body.desc).trim();
      if (!d) throw new HttpError(400, 'desc 不能为空');
      fields.desc = d;
    }
    if (body.section !== undefined) fields.section = trimOrNull(body.section);
    if (body.note !== undefined) {
      const note = body.note == null ? '' : String(body.note).trim();
      if (note) fields.note = note;
    }
    if (body.noteSet !== undefined) fields.noteSet = body.noteSet == null ? '' : String(body.noteSet).trim();
    if (body.parent !== undefined) fields.parent = parseParent(body.parent);
    if (body.deps !== undefined) fields.deps = parseDeps(body.deps);
    if (!Object.keys(fields).length) throw new HttpError(400, '无可更新字段');
    return updateTask(page, seq, fields);
  });

  router.add('DELETE', '/api/tasks/:id', ({ params }) => {
    const { pageId, seq } = parseTaskId(params.id);
    const page = getPage(pageId);
    assertOpen(page);
    const t = findTask(page, seq);
    deleteTask(page, seq);
    return { ok: true, id: `${pageId}-${seq}`, desc: t?.desc };
  });

  // ── 留言（@comment JSON 行）──
  router.add('GET', '/api/tasks/:id/comments', ({ params }) => {
    const { pageId, seq } = parseTaskId(params.id);
    const page = getPage(pageId);
    return shapeTask(page, findTask(page, seq)).comments;
  });

  router.add('POST', '/api/tasks/:id/comments', ({ params, body }) => {
    const { pageId, seq } = parseTaskId(params.id);
    const page = getPage(pageId);
    assertOpen(page);
    findTask(page, seq);
    return addComment(page, seq, { author: body.author, body: body.body });
  }, 201);

  router.add('DELETE', '/api/tasks/:id/comments/:commentId', ({ params }) => {
    const { pageId, seq } = parseTaskId(params.id);
    const page = getPage(pageId);
    assertOpen(page);
    const { comment_count } = deleteComment(page, seq, params.commentId);
    return { ok: true, id: params.commentId, comment_count };
  });
}
