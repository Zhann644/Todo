import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../src/index.js';

async function withServer(fn) {
  const pagesDir = mkdtempSync(join(tmpdir(), 'todo-pages-'));
  process.env.PAGES_DIR = pagesDir;
  const server = createApp();
  await new Promise((r) => server.listen(0, r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try { await fn(base, pagesDir); } finally { await new Promise((r) => server.close(r)); }
}
const hdr = { 'Content-Type': 'application/json' };

test('页生命周期：新建 → 改名 → 归档 → 拒写 → 恢复 → 再归档', async () => {
  await withServer(async (base) => {
    let r = await fetch(`${base}/api/pages`, { method: 'POST', headers: hdr, body: JSON.stringify({ title: '开发页' }) });
    assert.equal(r.status, 201);
    const page = await r.json();
    assert.equal(page.status, 'open');
    assert.match(page.created, /^\d{4}-\d{2}-\d{2}$/);
    assert.deepEqual(page.stats.counts, { '✅': 0, '🚧': 0, '🔲': 0, '❓': 0, '❌': 0 });

    r = await fetch(`${base}/api/pages/${page.id}`, { method: 'PATCH', headers: hdr, body: JSON.stringify({ title: '改名页' }) });
    assert.equal((await r.json()).title, '改名页');

    await fetch(`${base}/api/pages/${page.id}/tasks`, { method: 'POST', headers: hdr, body: JSON.stringify({ desc: '任务' }) });
    r = await fetch(`${base}/api/pages/${page.id}/archive`, { method: 'POST' });
    const ap = await r.json();
    assert.equal(ap.status, 'archived');
    assert.match(ap.archived, /^\d{4}-\d{2}-\d{2}$/);

    r = await fetch(`${base}/api/pages/${page.id}/tasks`, { method: 'POST', headers: hdr, body: JSON.stringify({ desc: '不该成功' }) });
    assert.equal(r.status, 409);

    r = await fetch(`${base}/api/pages/${page.id}/unarchive`, { method: 'POST' });
    const up = await r.json();
    assert.equal(up.status, 'open');
    assert.equal(up.archived, '');
    r = await fetch(`${base}/api/pages/${page.id}/tasks`, { method: 'POST', headers: hdr, body: JSON.stringify({ desc: '恢复后可写' }) });
    assert.equal(r.status, 201);
    r = await fetch(`${base}/api/pages/${page.id}/unarchive`, { method: 'POST' });
    assert.equal(r.status, 409);

    await fetch(`${base}/api/pages/${page.id}/archive`, { method: 'POST' });
    assert.equal((await (await fetch(`${base}/api/pages`)).json()).length, 0);
    assert.equal((await (await fetch(`${base}/api/pages?include=archived`)).json()).length, 1);
  });
});

test('任务 CRUD 与状态流转', async () => {
  await withServer(async (base) => {
    const page = await (await fetch(`${base}/api/pages`, { method: 'POST', headers: hdr, body: JSON.stringify({ title: 'P' }) })).json();
    const taskUrl = `${base}/api/pages/${page.id}/tasks`;

    const t1 = await (await fetch(taskUrl, { method: 'POST', headers: hdr, body: JSON.stringify({ desc: '任务一', section: '核心' }) })).json();
    const t2 = await (await fetch(taskUrl, { method: 'POST', headers: hdr, body: JSON.stringify({ desc: '任务二' }) })).json();
    assert.equal(t1.seq, 1);
    assert.equal(t1.id, `${page.id}-1`);
    assert.equal(t1.line, '#1 🔲 任务一');

    let r = await fetch(`${base}/api/tasks/${t1.id}`, { method: 'PATCH', headers: hdr, body: JSON.stringify({ status: '🚧' }) });
    assert.equal((await r.json()).status, '🚧');

    r = await fetch(`${base}/api/tasks/${t1.id}`, { method: 'PATCH', headers: hdr, body: JSON.stringify({ status: '✅', note: '落地完成' }) });
    assert.equal((await r.json()).line, '#1 ✅ 任务一 —— 落地完成');

    r = await fetch(`${base}/api/tasks/${t1.id}`, { method: 'PATCH', headers: hdr, body: JSON.stringify({ note: '补充' }) });
    assert.equal((await r.json()).note, '落地完成 —— 补充');

    r = await fetch(`${base}/api/tasks/${t2.id}`, { method: 'PATCH', headers: hdr, body: JSON.stringify({ desc: '任务二改', status: '❌' }) });
    assert.equal((await r.json()).status, '❌');

    r = await fetch(`${base}/api/tasks/${t2.id}`, { method: 'PATCH', headers: hdr, body: JSON.stringify({ status: 'X' }) });
    assert.equal(r.status, 400);
  });
});

test('list 过滤', async () => {
  await withServer(async (base) => {
    const page = await (await fetch(`${base}/api/pages`, { method: 'POST', headers: hdr, body: JSON.stringify({ title: 'P' }) })).json();
    const taskUrl = `${base}/api/pages/${page.id}/tasks`;
    const add = (desc, section) => fetch(taskUrl, { method: 'POST', headers: hdr, body: JSON.stringify({ desc, section }) }).then((r) => r.json());
    const t1 = await add('甲', '核心');
    const t2 = await add('乙');
    const t3 = await add('丙', '核心');
    await fetch(`${base}/api/tasks/${t1.id}`, { method: 'PATCH', headers: hdr, body: JSON.stringify({ status: '🚧' }) });
    await fetch(`${base}/api/tasks/${t2.id}`, { method: 'PATCH', headers: hdr, body: JSON.stringify({ status: '✅' }) });

    const lines = async (f) => (await (await fetch(`${taskUrl}?filter=${f}`)).json()).map((t) => t.line.split(' ')[0]);
    assert.deepEqual(await lines('open'), ['#1', '#3']);
    assert.deepEqual(await lines('all'), ['#1', '#2', '#3']);
    assert.deepEqual(await lines(encodeURIComponent('🚧')), ['#1']);
    assert.equal((await fetch(`${taskUrl}?filter=X`)).status, 400);
  });
});

test('跨页：open 切片、stats、search、归档隔离', async () => {
  await withServer(async (base) => {
    const mk = (title) => fetch(`${base}/api/pages`, { method: 'POST', headers: hdr, body: JSON.stringify({ title }) }).then((r) => r.json());
    const p1 = await mk('工作台');
    const p2 = await mk('生活');
    await fetch(`${base}/api/pages/${p1.id}/tasks`, { method: 'POST', headers: hdr, body: JSON.stringify({ desc: '写后端' }) });
    await fetch(`${base}/api/pages/${p2.id}/tasks`, { method: 'POST', headers: hdr, body: JSON.stringify({ desc: '买菜' }) });

    const groups = await (await fetch(`${base}/api/open`)).json();
    assert.equal(groups.length, 2);
    assert.deepEqual(groups[0].tasks.map((t) => t.line), ['#1 🔲 写后端']);

    const stats = await (await fetch(`${base}/api/stats`)).json();
    assert.equal(stats[0].total, 1);

    const hits = await (await fetch(`${base}/api/search?q=买`)).json();
    assert.equal(hits.length, 1);
    assert.equal(hits[0].page_title, '生活');

    await fetch(`${base}/api/pages/${p2.id}/archive`, { method: 'POST' });
    assert.equal((await (await fetch(`${base}/api/open`)).json()).length, 1);
    assert.equal((await (await fetch(`${base}/api/stats`)).json()).length, 1);
  });
});

test('删除页连带任务、删除任务、seq 复用', async () => {
  await withServer(async (base) => {
    const page = await (await fetch(`${base}/api/pages`, { method: 'POST', headers: hdr, body: JSON.stringify({ title: 'P' }) })).json();
    const taskUrl = `${base}/api/pages/${page.id}/tasks`;
    const t = await (await fetch(taskUrl, { method: 'POST', headers: hdr, body: JSON.stringify({ desc: 'A' }) })).json();

    const r = await fetch(`${base}/api/pages/${page.id}`, { method: 'DELETE' });
    assert.equal((await r.json()).ok, true);
    assert.equal((await fetch(`${base}/api/tasks/${t.id}`)).status, 404);

    const p2 = await (await fetch(`${base}/api/pages`, { method: 'POST', headers: hdr, body: JSON.stringify({ title: 'P2' }) })).json();
    const t2 = await (await fetch(`${base}/api/pages/${p2.id}/tasks`, { method: 'POST', headers: hdr, body: JSON.stringify({ desc: 'B' }) })).json();
    await fetch(`${base}/api/tasks/${t2.id}`, { method: 'DELETE' });
    const t3 = await (await fetch(`${base}/api/pages/${p2.id}/tasks`, { method: 'POST', headers: hdr, body: JSON.stringify({ desc: 'C' }) })).json();
    assert.equal(t3.seq, 1); // 删尾复用
  });
});

test('持久化：重启 server 后数据仍在（文件即存储）', async () => {
  const pagesDir = mkdtempSync(join(tmpdir(), 'todo-pages-'));
  process.env.PAGES_DIR = pagesDir;
  let server = createApp();
  await new Promise((r) => server.listen(0, r));
  let base = `http://127.0.0.1:${server.address().port}`;
  const page = await (await fetch(`${base}/api/pages`, { method: 'POST', headers: hdr, body: JSON.stringify({ title: '持久页' }) })).json();
  await fetch(`${base}/api/pages/${page.id}/tasks`, { method: 'POST', headers: hdr, body: JSON.stringify({ desc: '活下来的任务' }) });
  await new Promise((r) => server.close(r));

  server = createApp();
  await new Promise((r) => server.listen(0, r));
  base = `http://127.0.0.1:${server.address().port}`;
  const stats = await (await fetch(`${base}/api/stats`)).json();
  assert.equal(stats[0].page.title, '持久页');
  assert.equal(stats[0].total, 1);
  await new Promise((r) => server.close(r));
});

test('快照字节级确定性：改回后文件与原快照一致', async () => {
  await withServer(async (base, pagesDir) => {
    const page = await (await fetch(`${base}/api/pages`, { method: 'POST', headers: hdr, body: JSON.stringify({ title: 'P' }) })).json();
    await fetch(`${base}/api/pages/${page.id}/tasks`, { method: 'POST', headers: hdr, body: JSON.stringify({ desc: 'A', section: 'S' }) });
    const f = join(pagesDir, `page-${String(page.id).padStart(4, '0')}.md`);
    const snap1 = readFileSync(f, 'utf8');
    await fetch(`${base}/api/tasks/${page.id}-1`, { method: 'PATCH', headers: hdr, body: JSON.stringify({ status: '🚧' }) });
    await fetch(`${base}/api/tasks/${page.id}-1`, { method: 'PATCH', headers: hdr, body: JSON.stringify({ status: '🔲' }) });
    assert.equal(readFileSync(f, 'utf8'), snap1);
  });
});
