// pages.js — 页管理路由（存储：store.js 行格式文件）
import { Router } from './router.js';
import { HttpError } from './errors.js';
import { allPages, statsFor, getPage, assertOpen, createPage, deletePage, setPageStatus, renamePage } from './store.js';

const shapePage = (p) => ({
  id: p.id,
  title: p.title,
  status: p.status,
  created: p.created,
  archived: p.archived,
  stats: statsFor(p.tasks),
});

export function register(router) {
  router.add('GET', '/api/pages', ({ query }) => {
    const include = query.get('include') === 'archived';
    const pages = allPages()
      .filter((p) => include || p.status === 'open')
      .map(shapePage);
    return include
      ? pages.sort((a, b) => (a.status === 'archived' ? 1 : 0) - (b.status === 'archived' ? 1 : 0) || (b.archived || '').localeCompare(a.archived || '') || a.id - b.id)
      : pages;
  });

  router.add('POST', '/api/pages', ({ body }) => {
    const title = String(body.title ?? '').trim();
    if (!title) throw new HttpError(400, 'title 不能为空');
    return shapePage(createPage(title));
  }, 201);

  router.add('GET', '/api/pages/:id', ({ params }) => shapePage(getPage(Number(params.id))));

  router.add('PATCH', '/api/pages/:id', ({ params, body }) => {
    const page = getPage(Number(params.id));
    assertOpen(page);
    const title = String(body.title ?? '').trim();
    if (!title) throw new HttpError(400, 'title 不能为空');
    return shapePage(renamePage(page.id, title));
  });

  router.add('POST', '/api/pages/:id/archive', ({ params }) => {
    const page = getPage(Number(params.id));
    assertOpen(page);
    return shapePage(setPageStatus(page.id, 'archived'));
  });

  router.add('POST', '/api/pages/:id/unarchive', ({ params }) => {
    const page = getPage(Number(params.id));
    if (page.status !== 'archived') throw new HttpError(409, '页未归档，无需恢复');
    return shapePage(setPageStatus(page.id, 'open'));
  });

  router.add('DELETE', '/api/pages/:id', ({ params }) => {
    const p = deletePage(Number(params.id));
    return { ok: true, id: p.id, title: p.title };
  });
}
