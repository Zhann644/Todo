// v3 API 测试：依赖、父子、留言、旧页字节级兼容
// 全部使用临时 PAGES_DIR，绝不触碰仓库里的 pages/ 用户数据。
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../src/index.js';
import { parsePage, renderPage, toLine } from '../src/store.js';

const hdr = { 'Content-Type': 'application/json' };

function tempPages() {
  const dir = mkdtempSync(join(tmpdir(), 'todo-pages-'));
  process.env.PAGES_DIR = dir;
  return dir;
}

async function startServer() {
  const server = createApp();
  await new Promise((r) => server.listen(0, r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const req = async (method, path, body) => {
    const r = await fetch(base + path, {
      method,
      headers: body === undefined ? {} : hdr,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = await r.json().catch(() => ({}));
    return { status: r.status, data };
  };
  return { server, base, req, close: () => new Promise((r) => server.close(r)) };
}

async function withServer(fn) {
  const pagesDir = tempPages();
  const s = await startServer();
  try {
    await fn(s, pagesDir);
  } finally {
    await s.close();
  }
}

async function newPage(req, title = 'P') {
  const r = await req('POST', '/api/pages', { title });
  assert.equal(r.status, 201);
  return r.data;
}

async function addTask(req, pageId, body) {
  const r = await req('POST', `/api/pages/${pageId}/tasks`, body);
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return r.data;
}

test('v3 依赖：blocked/blocked_by、自依赖/缺失/重复/环全部 400，且可持久化', async () => {
  const pagesDir = tempPages();
  let s = await startServer();
  try {
    const page = await newPage(s.req);
    const a = await addTask(s.req, page.id, { desc: 'A' });
    const b = await addTask(s.req, page.id, { desc: 'B' });
    const c = await addTask(s.req, page.id, { desc: 'C' });

    let r = await s.req('PATCH', `/api/tasks/${c.id}`, { deps: [a.seq, b.seq] });
    assert.equal(r.status, 200);
    assert.deepEqual(r.data.deps, [a.seq, b.seq]);
    assert.equal(r.data.blocked, true);
    assert.deepEqual(r.data.blocked_by, [a.seq, b.seq]);

    // 依赖未完成即阻塞；✅/❌ 才算解除
    await s.req('PATCH', `/api/tasks/${a.id}`, { status: '✅' });
    r = await s.req('GET', `/api/tasks/${c.id}`);
    assert.deepEqual(r.data.blocked_by, [b.seq]);
    assert.equal(r.data.blocked, true);
    await s.req('PATCH', `/api/tasks/${b.id}`, { status: '❌' });
    r = await s.req('GET', `/api/tasks/${c.id}`);
    assert.deepEqual(r.data.blocked_by, []);
    assert.equal(r.data.blocked, false);

    // 非法关系
    assert.equal((await s.req('PATCH', `/api/tasks/${c.id}`, { deps: [c.seq] })).status, 400);
    assert.equal((await s.req('PATCH', `/api/tasks/${c.id}`, { deps: [99] })).status, 400);
    assert.equal((await s.req('PATCH', `/api/tasks/${c.id}`, { deps: [a.seq, a.seq] })).status, 400);
    assert.equal((await s.req('PATCH', `/api/tasks/${c.id}`, { deps: '1,2' })).status, 400);

    // 环：d → e，再把 e 的依赖设成 d
    const d = await addTask(s.req, page.id, { desc: 'D' });
    const e = await addTask(s.req, page.id, { desc: 'E' });
    assert.equal((await s.req('PATCH', `/api/tasks/${d.id}`, { deps: [e.seq] })).status, 200);
    r = await s.req('PATCH', `/api/tasks/${e.id}`, { deps: [d.seq] });
    assert.equal(r.status, 400);
    assert.match(r.data.error, /环/);

    // 三方环：d → e → f，再 f → d
    const f = await addTask(s.req, page.id, { desc: 'F' });
    assert.equal((await s.req('PATCH', `/api/tasks/${e.id}`, { deps: [f.seq] })).status, 200);
    assert.equal((await s.req('PATCH', `/api/tasks/${f.id}`, { deps: [d.seq] })).status, 400);
    // 清掉 D/E 的合法依赖，下面只留 C 作为唯一阻塞任务
    await s.req('PATCH', `/api/tasks/${d.id}`, { deps: [] });
    await s.req('PATCH', `/api/tasks/${e.id}`, { deps: [] });

    // 过滤器与统计
    await s.req('PATCH', `/api/tasks/${a.id}`, { status: '🔲' });
    await s.req('PATCH', `/api/tasks/${b.id}`, { status: '🔲' });
    const blockedList = await s.req('GET', `/api/pages/${page.id}/tasks?filter=blocked`);
    assert.equal(blockedList.status, 200);
    assert.deepEqual(blockedList.data.map((t) => t.seq), [c.seq]);
    const stats = await s.req('GET', '/api/stats');
    assert.equal(stats.data[0].blocked, 1);

    // /api/open、/api/search 也带 v3 字段
    const open = await s.req('GET', '/api/open');
    const openC = open.data[0].tasks.find((t) => t.seq === c.seq);
    assert.equal(openC.blocked, true);
    assert.deepEqual(openC.blocked_by, [a.seq, b.seq]);
    const search = await s.req('GET', '/api/search?q=C');
    assert.equal(search.data[0].blocked, true);
    assert.deepEqual(search.data[0].blocked_by, [a.seq, b.seq]);
    assert.equal(search.data[0].page_title, page.title);

    // 文件里以 @deps 行持久化；重启后重算 blocked
    assert.match(readFileSync(join(pagesDir, 'page-0001.md'), 'utf8'), /^ {2}@deps 1,2$/m);
    await s.close();
    s = await startServer();
    r = await s.req('GET', `/api/tasks/${c.id}`);
    assert.equal(r.status, 200);
    assert.deepEqual(r.data.deps, [a.seq, b.seq]);
    assert.deepEqual(r.data.blocked_by, [a.seq, b.seq]);
    assert.equal(r.data.blocked, true);
  } finally {
    await s.close().catch(() => {});
  }
});

test('v3 父子任务：继承分区、嵌套字段、自环/缺失拒绝、删除被 409 阻止', async () => {
  await withServer(async (s) => {
    const page = await newPage(s.req);
    const parent = await addTask(s.req, page.id, { desc: '父', section: '核心' });
    const child = await addTask(s.req, page.id, { desc: '子', parent: parent.seq });
    const grandchild = await addTask(s.req, page.id, { desc: '孙', parent: child.seq });

    // 未显式给 section 的子任务继承父任务分区
    assert.equal(child.section, '核心');
    assert.equal(grandchild.section, '核心');

    let r = await s.req('GET', `/api/tasks/${parent.id}`);
    assert.deepEqual(r.data.children, [child.seq]);
    assert.equal(r.data.parent, null);
    r = await s.req('GET', `/api/tasks/${child.id}`);
    assert.equal(r.data.parent, parent.seq);
    assert.deepEqual(r.data.children, [grandchild.seq]);
    r = await s.req('GET', `/api/tasks/${grandchild.id}`);
    assert.equal(r.data.parent, child.seq);

    // 非法父子关系
    assert.equal((await s.req('PATCH', `/api/tasks/${parent.id}`, { parent: parent.seq })).status, 400);
    assert.equal((await s.req('PATCH', `/api/tasks/${parent.id}`, { parent: 99 })).status, 400);
    assert.equal((await s.req('PATCH', `/api/tasks/${child.id}`, { parent: child.seq })).status, 400);
    r = await s.req('PATCH', `/api/tasks/${parent.id}`, { parent: grandchild.seq });
    assert.equal(r.status, 400);
    assert.match(r.data.error, /环/);

    // 删除父任务：有子任务 → 409，信息里点名阻塞者
    r = await s.req('DELETE', `/api/tasks/${parent.id}`);
    assert.equal(r.status, 409);
    assert.match(r.data.error, /子任务/);
    assert.match(r.data.error, new RegExp(`#${child.seq}`));
    r = await s.req('DELETE', `/api/tasks/${child.id}`);
    assert.equal(r.status, 409);

    // 从叶子往上删
    assert.equal((await s.req('DELETE', `/api/tasks/${grandchild.id}`)).status, 200);
    assert.equal((await s.req('DELETE', `/api/tasks/${child.id}`)).status, 200);
    assert.equal((await s.req('DELETE', `/api/tasks/${parent.id}`)).status, 200);

    // 删除被依赖任务 → 409；解除依赖后可删
    const a = await addTask(s.req, page.id, { desc: 'A' });
    const b = await addTask(s.req, page.id, { desc: 'B', deps: [a.seq] });
    r = await s.req('DELETE', `/api/tasks/${a.id}`);
    assert.equal(r.status, 409);
    assert.match(r.data.error, /依赖/);
    await s.req('PATCH', `/api/tasks/${b.id}`, { deps: [] });
    assert.equal((await s.req('DELETE', `/api/tasks/${a.id}`)).status, 200);
  });
});

test('v3 留言：添加/列表/作者/删除/计数/重启持久化', async () => {
  const pagesDir = tempPages();
  let s = await startServer();
  try {
    const page = await newPage(s.req);
    const task = await addTask(s.req, page.id, { desc: '带留言的任务' });

    let r = await s.req('GET', `/api/tasks/${task.id}/comments`);
    assert.deepEqual(r.data, []);

    r = await s.req('POST', `/api/tasks/${task.id}/comments`, { body: '第一条留言' });
    assert.equal(r.status, 201);
    assert.equal(r.data.author, 'user');
    assert.match(r.data.id, /^c-/);
    assert.match(r.data.created_at, /^\d{4}-\d{2}-\d{2}T/);
    const first = r.data;

    r = await s.req('POST', `/api/tasks/${task.id}/comments`, {
      author: 'alice',
      body: '含引号 " 与换行\n第二行',
    });
    assert.equal(r.status, 201);
    assert.equal(r.data.author, 'alice');
    const second = r.data;

    r = await s.req('GET', `/api/tasks/${task.id}/comments`);
    assert.equal(r.data.length, 2);
    assert.equal(r.data[0].body, '第一条留言');
    assert.equal(r.data[1].author, 'alice');

    r = await s.req('GET', `/api/tasks/${task.id}`);
    assert.equal(r.data.comment_count, 2);
    assert.equal(r.data.comments.length, 2);

    // 空内容拒绝
    assert.equal((await s.req('POST', `/api/tasks/${task.id}/comments`, { body: '   ' })).status, 400);

    // 文件格式：每条留言一行合法 JSON
    const file = readFileSync(join(pagesDir, 'page-0001.md'), 'utf8');
    const commentLines = file.split('\n').filter((l) => l.startsWith('  @comment '));
    assert.equal(commentLines.length, 2);
    assert.equal(JSON.parse(commentLines[0].slice('  @comment '.length)).body, '第一条留言');
    assert.equal(JSON.parse(commentLines[1].slice('  @comment '.length)).author, 'alice');

    // 重启 server 后留言仍在
    await s.close();
    s = await startServer();
    r = await s.req('GET', `/api/tasks/${task.id}/comments`);
    assert.equal(r.data.length, 2);
    assert.equal(r.data[1].body, '含引号 " 与换行\n第二行');
    r = await s.req('GET', `/api/tasks/${task.id}`);
    assert.equal(r.data.comment_count, 2);

    // 删除一条，计数与列表同步
    r = await s.req('DELETE', `/api/tasks/${task.id}/comments/${first.id}`);
    assert.equal(r.status, 200);
    assert.equal(r.data.comment_count, 1);
    r = await s.req('GET', `/api/tasks/${task.id}/comments`);
    assert.equal(r.data.length, 1);
    assert.equal(r.data[0].id, second.id);
    assert.equal((await s.req('DELETE', `/api/tasks/${task.id}/comments/nope`)).status, 404);

    // 归档页拒写留言
    await s.req('POST', `/api/pages/${page.id}/archive`);
    assert.equal(
      (await s.req('POST', `/api/tasks/${task.id}/comments`, { body: 'x' })).status,
      409,
    );
    assert.equal((await s.req('GET', `/api/tasks/${task.id}/comments`)).status, 200);
  } finally {
    await s.close().catch(() => {});
  }
});

test('v3 损坏/未知元数据行原样保留（写回不丢手工数据）', () => {
  const text = [
    '# P',
    '<!-- todo: id=1 status=open created=2026-11-10 archived= -->',
    '',
    '## G',
    '#1 🔲 A',
    '  @comment {这不是合法 JSON',
    '  @future keep-me',
    '',
  ].join('\n');
  const parsed = parsePage(text, 'page-0001.md');
  assert.equal(parsed.tasks[0].comments.length, 0);
  assert.equal(renderPage(parsed), text);
});

test('v2 兼容：真实旧页 parse→render 字节一致，经 API 写回也不改变', async () => {
  const source = readFileSync(new URL('../../pages/page-0001.md', import.meta.url), 'utf8');
  assert.ok(source.length > 0);
  assert.doesNotMatch(source, /^ {2}@(parent|deps|comment) /m);

  // 纯函数层
  const parsed = parsePage(source, 'page-0001.md');
  assert.equal(renderPage(parsed), source);
  assert.ok(parsed.tasks.length > 0);
  for (const t of parsed.tasks) {
    assert.equal(t.parent, null);
    assert.deepEqual(t.deps, []);
    assert.deepEqual(t.comments, []);
  }

  const pagesDir = tempPages();
  writeFileSync(join(pagesDir, 'page-0001.md'), source);
  const s = await startServer();
  try {
    let r = await s.req('GET', '/api/pages/1');
    assert.equal(r.status, 200);
    assert.equal(r.data.title, parsed.title);

    r = await s.req('GET', '/api/pages/1/tasks?filter=all');
    assert.equal(r.data.length, parsed.tasks.length);
    assert.deepEqual(
      r.data.map((t) => t.line),
      [...parsed.tasks].sort((a, b) => a.seq - b.seq).map((t) => toLine(t)),
    );
    assert.ok(r.data.every((t) => t.parent === null && t.deps.length === 0 && t.comment_count === 0));

    // 触发一次真实写回（状态写成原值），文件必须一个字节都不变
    const first = r.data[0];
    r = await s.req('PATCH', `/api/tasks/${first.id}`, { status: first.status });
    assert.equal(r.status, 200);
    assert.equal(readFileSync(join(pagesDir, 'page-0001.md'), 'utf8'), source);
  } finally {
    await s.close();
  }
});
