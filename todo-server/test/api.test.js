import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../src/index.js';

async function withServer(fn) {
  const dataDir = mkdtempSync(join(tmpdir(), 'todo-test-'));
  const server = createApp({ dataDir });
  await new Promise((r) => server.listen(0, r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    await fn(base);
  } finally {
    await new Promise((r) => server.close(r));
  }
}

test('页生命周期：新建 → 改标题 → 归档 → 归档页拒绝写', async () => {
  await withServer(async (base) => {
    let r = await fetch(`${base}/api/pages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: '开发页' }),
    });
    assert.equal(r.status, 201);
    const page = await r.json();
    assert.equal(page.status, 'open');
    assert.deepEqual(page.stats.counts, { '✅': 0, '🚧': 0, '🔲': 0, '❓': 0, '❌': 0 });

    r = await fetch(`${base}/api/pages/${page.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: '改名页' }),
    });
    assert.equal((await r.json()).title, '改名页');

    // 归档
    r = await fetch(`${base}/api/pages/${page.id}/archive`, { method: 'POST' });
    assert.equal((await r.json()).status, 'archived');

    // 归档后写操作 → 409
    r = await fetch(`${base}/api/pages/${page.id}/tasks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ desc: '不该成功' }),
    });
    assert.equal(r.status, 409);

    // 恢复（unarchive，#22 防误触）：回到 open、时间戳清空、可再次写入
    r = await fetch(`${base}/api/pages/${page.id}/unarchive`, { method: 'POST' });
    const up = await r.json();
    assert.equal(up.status, 'open');
    assert.equal(up.archived_at, null);
    r = await fetch(`${base}/api/pages/${page.id}/tasks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ desc: '恢复后可写' }),
    });
    assert.equal(r.status, 201);
    // 未归档页恢复 → 409
    r = await fetch(`${base}/api/pages/${page.id}/unarchive`, { method: 'POST' });
    assert.equal(r.status, 409);

    // 再归档：默认列表不含归档页，include=archived 才有
    await fetch(`${base}/api/pages/${page.id}/archive`, { method: 'POST' });
    r = await fetch(`${base}/api/pages`);
    assert.equal((await r.json()).length, 0);
    r = await fetch(`${base}/api/pages?include=archived`);
    assert.equal((await r.json()).length, 1);
  });
});

test('任务 CRUD 与状态流转（对应 start/done/cancel/set/edit）', async () => {
  await withServer(async (base) => {
    const page = await (
      await fetch(`${base}/api/pages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: 'P' }),
      })
    ).json();
    const taskUrl = `${base}/api/pages/${page.id}/tasks`;
    const hdr = { 'Content-Type': 'application/json' };

    // add ×3
    const t1 = await (
      await fetch(taskUrl, { method: 'POST', headers: hdr, body: JSON.stringify({ desc: '任务一', section: '核心' }) })
    ).json();
    const t2 = await (
      await fetch(taskUrl, { method: 'POST', headers: hdr, body: JSON.stringify({ desc: '任务二' }) })
    ).json();
    await fetch(taskUrl, { method: 'POST', headers: hdr, body: JSON.stringify({ desc: '任务三' }) });
    assert.equal(t1.seq, 1);
    assert.equal(t2.seq, 2);
    assert.equal(t1.status, '🔲');
    assert.equal(t1.line, '#1 🔲 任务一');

    // start（🚧）
    let r = await fetch(`${base}/api/tasks/${t1.id}`, {
      method: 'PATCH', headers: hdr, body: JSON.stringify({ status: '🚧' }),
    });
    assert.equal((await r.json()).status, '🚧');

    // done + 备注（追加为 " —— xx"）
    r = await fetch(`${base}/api/tasks/${t1.id}`, {
      method: 'PATCH', headers: hdr, body: JSON.stringify({ status: '✅', note: '落地完成' }),
    });
    const done = await r.json();
    assert.equal(done.status, '✅');
    assert.equal(done.note, '落地完成');
    assert.equal(done.line, '#1 ✅ 任务一 —— 落地完成');

    // 二次备注继续追加
    r = await fetch(`${base}/api/tasks/${t1.id}`, {
      method: 'PATCH', headers: hdr, body: JSON.stringify({ note: '补充' }),
    });
    assert.equal((await r.json()).note, '落地完成 —— 补充');

    // edit（改描述）
    r = await fetch(`${base}/api/tasks/${t2.id}`, {
      method: 'PATCH', headers: hdr, body: JSON.stringify({ desc: '任务二改' }),
    });
    assert.equal((await r.json()).desc, '任务二改');

    // cancel（❌）
    r = await fetch(`${base}/api/tasks/${t2.id}`, {
      method: 'PATCH', headers: hdr, body: JSON.stringify({ status: '❌' }),
    });
    assert.equal((await r.json()).status, '❌');

    // 非法状态 → 400
    r = await fetch(`${base}/api/tasks/${t2.id}`, {
      method: 'PATCH', headers: hdr, body: JSON.stringify({ status: 'X' }),
    });
    assert.equal(r.status, 400);
  });
});

test('list 过滤：open / all / 单状态', async () => {
  await withServer(async (base) => {
    const page = await (
      await fetch(`${base}/api/pages`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title: 'P' }),
      })
    ).json();
    const taskUrl = `${base}/api/pages/${page.id}/tasks`;
    const hdr = { 'Content-Type': 'application/json' };
    const ids = [];
    for (const d of ['甲', '乙', '丙']) {
      ids.push((await (await fetch(taskUrl, { method: 'POST', headers: hdr, body: JSON.stringify({ desc: d }) })).json()).id);
    }
    const patch = (id, status) =>
      fetch(`${base}/api/tasks/${id}`, { method: 'PATCH', headers: hdr, body: JSON.stringify({ status }) });

    await patch(ids[0], '🚧');
    await patch(ids[1], '✅');

    const list = async (f) => (await (await fetch(`${taskUrl}${f ? `?filter=${f}` : ''}`)).json()).map((t) => t.line.split(' ')[0]);
    // 默认 open = 🚧+🔲+❓，不含 ✅/❌
    assert.deepEqual(await list(), ['#1', '#3']);
    assert.deepEqual(await list('all'), ['#1', '#2', '#3']);
    assert.deepEqual(await list('🚧'), ['#1']);
    assert.deepEqual(await list('✅'), ['#2']);
    const bad = await fetch(`${taskUrl}?filter=X`);
    assert.equal(bad.status, 400);
  });
});

test('跨页：/api/open 切片、/api/stats、/api/search', async () => {
  await withServer(async (base) => {
    const hdr = { 'Content-Type': 'application/json' };
    const mk = async (title) =>
      await (
        await fetch(`${base}/api/pages`, { method: 'POST', headers: hdr, body: JSON.stringify({ title }) })
      ).json();
    const p1 = await mk('工作台');
    const p2 = await mk('生活');
    const add = (pid, desc) =>
      fetch(`${base}/api/pages/${pid}/tasks`, { method: 'POST', headers: hdr, body: JSON.stringify({ desc }) });
    await add(p1.id, '写后端');
    await add(p2.id, '买菜');
    // p1 补一个已完成任务，不应出现在 open 切片
    const doneTask = await (
      await add(p1.id, '已完成的事')
    ).json();
    await fetch(`${base}/api/tasks/${doneTask.id}`, {
      method: 'PATCH', headers: hdr, body: JSON.stringify({ status: '✅' }),
    });

    // open 切片：按页分组，只含 open 任务
    const groups = await (await fetch(`${base}/api/open`)).json();
    assert.equal(groups.length, 2);
    assert.deepEqual(groups[0].tasks.map((t) => t.line), ['#1 🔲 写后端']);
    assert.deepEqual(groups[1].tasks.map((t) => t.line), ['#1 🔲 买菜']);

    // stats：p1 total=2 open=1
    const stats = await (await fetch(`${base}/api/stats`)).json();
    assert.equal(stats[0].total, 2);
    assert.equal(stats[0].open, 1);

    // search：跨 open 页搜"买"
    const hits = await (await fetch(`${base}/api/search?q=买`)).json();
    assert.equal(hits.length, 1);
    assert.equal(hits[0].page_title, '生活');

    // 归档 p2 后：open 切片与默认 stats 不再包含
    await fetch(`${base}/api/pages/${p2.id}/archive`, { method: 'POST' });
    const g2 = await (await fetch(`${base}/api/open`)).json();
    assert.equal(g2.length, 1);
    assert.equal((await (await fetch(`${base}/api/stats`)).json()).length, 1);
  });
});

test('删除页：连带任务删除', async () => {
  await withServer(async (base) => {
    const hdr = { 'Content-Type': 'application/json' };
    const p = await (
      await fetch(`${base}/api/pages`, { method: 'POST', headers: hdr, body: JSON.stringify({ title: '待删页' }) })
    ).json();
    const t = await (
      await fetch(`${base}/api/pages/${p.id}/tasks`, { method: 'POST', headers: hdr, body: JSON.stringify({ desc: '里面的任务' }) })
    ).json();

    const r = await fetch(`${base}/api/pages/${p.id}`, { method: 'DELETE' });
    assert.equal((await r.json()).ok, true);
    assert.equal((await (await fetch(`${base}/api/pages?include=archived`)).json()).length, 0);
    assert.equal((await fetch(`${base}/api/tasks/${t.id}`)).status, 404);
    assert.equal((await fetch(`${base}/api/pages/${p.id}`)).status, 404);
  });
});

test('删除任务与页内序号自增、404/400 错误处理', async () => {
  await withServer(async (base) => {
    const hdr = { 'Content-Type': 'application/json' };
    const page = await (
      await fetch(`${base}/api/pages`, { method: 'POST', headers: hdr, body: JSON.stringify({ title: 'P' }) })
    ).json();
    const taskUrl = `${base}/api/pages/${page.id}/tasks`;
    const t = await (await fetch(taskUrl, { method: 'POST', headers: hdr, body: JSON.stringify({ desc: 'A' }) })).json();

    // 删除后重新 add：seq 取页内现有最大值 +1（与旧原型一致，删尾可复用）
    await fetch(`${base}/api/tasks/${t.id}`, { method: 'DELETE' });
    const t2 = await (await fetch(taskUrl, { method: 'POST', headers: hdr, body: JSON.stringify({ desc: 'B' }) })).json();
    assert.equal(t2.seq, 1);

    // 404
    assert.equal((await fetch(`${base}/api/tasks/999`)).status, 404);
    assert.equal((await fetch(`${base}/api/pages/999/tasks`)).status, 404);
    // 400：空描述
    assert.equal(
      (await fetch(taskUrl, { method: 'POST', headers: hdr, body: JSON.stringify({ desc: '  ' }) })).status,
      400,
    );
  });
});
