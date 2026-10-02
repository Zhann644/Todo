'use strict';
// app.js — ToDo 工作台前端（零依赖 vanilla JS，对接 /api）

const $ = (s, el = document) => el.querySelector(s);

const STATUS = {
  '✅': { label: '已完成', cls: 'done' },
  '🚧': { label: '进行中', cls: 'doing' },
  '🔲': { label: '待办', cls: 'todo' },
  '❓': { label: '待澄清', cls: 'ask' },
  '❌': { label: '已取消', cls: 'cancel' },
};
const TABS = [
  { key: 'all', label: '全部' },
  ...Object.entries(STATUS).map(([key, m]) => ({ key, label: m.label })),
];

const state = {
  pages: [],
  pageId: null,
  tasks: [],
  filter: localStorage.getItem('todo.filter') || 'all',
};

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (m) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));

async function api(path, opts = {}) {
  const res = await fetch('/api' + path, {
    method: opts.method || 'GET',
    headers: opts.body ? { 'Content-Type': 'application/json' } : {},
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || res.statusText);
  return data;
}

const currentPage = () => state.pages.find((p) => p.id === state.pageId);
const isReadOnly = () => currentPage()?.status === 'archived';

async function refresh() {
  await loadPages();
  await loadTasks();
}

// ── 数据加载 ──
async function loadPages() {
  state.pages = await api('/pages?include=archived');
  if (!state.pages.find((p) => p.id === state.pageId)) {
    const first = state.pages.find((p) => p.status === 'open') || state.pages[0];
    setPage(first ? first.id : null, { save: false });
  }
  renderSidebar();
}

async function loadTasks() {
  state.tasks = state.pageId
    ? await api(`/pages/${state.pageId}/tasks?filter=all`)
    : [];
  renderHeader();
  renderTabs();
  renderTasks();
}

function setPage(id, { save = true } = {}) {
  state.pageId = id;
  if (save) {
    localStorage.setItem('todo.pageId', id ?? '');
    history.replaceState(null, '', id ? `#p${id}` : '#');
  }
}

// ── 侧栏 ──
function pageItemHTML(p) {
  const active = p.id === state.pageId ? ' active' : '';
  const archived = p.status === 'archived' ? ' archived' : '';
  const pct = p.stats.total ? Math.round((p.stats.counts['✅'] / p.stats.total) * 100) : 0;
  return `<div class="page-item${active}${archived}" data-id="${p.id}">
    <div class="pi-title"><span class="t">${esc(p.title)}</span>${archived ? '<span class="badge">封存</span>' : ''}</div>
    <div class="mini"><div class="mini-fill" style="width:${pct}%"></div></div>
    <div class="pi-meta">总 ${p.stats.total} · 待办 ${p.stats.open}</div>
  </div>`;
}

function renderSidebar() {
  const open = state.pages.filter((p) => p.status === 'open');
  const archived = state.pages.filter((p) => p.status === 'archived');
  $('#page-list').innerHTML = open.map(pageItemHTML).join('') || '<div class="pi-meta" style="padding:4px 9px">（无页）</div>';
  $('#archive-list').innerHTML = archived.map(pageItemHTML).join('');
  $('#archive-label').style.display = archived.length ? '' : 'none';
}

// ── 页头 ──
function renderHeader() {
  const p = currentPage();
  if (!p) { $('#page-header').classList.add('hidden'); return; }
  $('#page-header').classList.remove('hidden');
  $('#page-title').textContent = p.title;
  const archived = p.status === 'archived';
  $('#page-badge').textContent = archived ? '已封存 · 只读' : '打开';
  $('#page-badge').className = 'badge ' + (archived ? 'badge-archived' : 'badge-open');
  $('#btn-archive-page').style.display = archived ? 'none' : '';
  $('#add-bar').style.display = archived ? 'none' : '';
  const c = p.stats.counts;
  const total = p.stats.total;
  $('#page-progress').innerHTML = total
    ? Object.keys(STATUS).map((st) => c[st]
        ? `<div class="seg ${STATUS[st].cls}" style="width:${(c[st] / total) * 100}%" title="${STATUS[st].label} ${c[st]}"></div>`
        : '').join('')
    : '';
  $('#progress-legend').innerHTML = Object.entries(STATUS)
    .map(([st, m]) => `<span class="legend-item"><i class="dot ${m.cls}"></i>${m.label} ${c[st] || 0}</span>`)
    .join('');
}

function renderTabs() {
  const counts = { all: state.tasks.length };
  for (const st of Object.keys(STATUS)) counts[st] = state.tasks.filter((t) => t.status === st).length;
  $('#filter-tabs').innerHTML = TABS.map((tb) =>
    `<button class="tab${tb.key === state.filter ? ' active' : ''}" data-f="${tb.key}">${tb.label}<span class="count">${counts[tb.key] ?? 0}</span></button>`
  ).join('');
}

// ── 任务列表 ──
function taskHTML(t) {
  const st = STATUS[t.status];
  const ro = isReadOnly();
  return `<div class="task ${st.cls}" data-id="${t.id}">
    <button class="status-chip ${st.cls}" data-act="menu" title="更改状态">${t.status}</button>
    <div class="task-body">
      <div class="desc" title="双击编辑">${esc(t.desc)}</div>
      ${t.note ? `<div class="note">—— ${esc(t.note)}</div>` : ''}
      <div class="meta">#${t.seq}${t.section ? ' · ' + esc(t.section) : ''}</div>
    </div>
    ${ro ? '' : `<div class="task-actions">
      <button class="btn mini-btn" data-act="note">备注</button>
      <button class="btn mini-btn" data-act="rm">✕</button>
    </div>`}
  </div>`;
}

function renderTasks() {
  const list = $('#task-list');
  if (!state.pageId) {
    list.innerHTML = '<div class="empty">← 从左侧选择一张页，或新建一张</div>';
    return;
  }
  const filtered = state.filter === 'all' ? state.tasks : state.tasks.filter((t) => t.status === state.filter);
  if (!filtered.length) {
    list.innerHTML = '<div class="empty">（无任务）</div>';
    return;
  }
  // 按分区分组，保持首次出现顺序
  const groups = new Map();
  for (const t of filtered) {
    const k = t.section || '';
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(t);
  }
  let html = '';
  for (const [sec, items] of groups) {
    html += `<div class="section-header">${esc(sec || '未分区')}<span class="sec-count">${items.length}</span></div>`;
    for (const t of items) html += taskHTML(t);
  }
  list.innerHTML = html;
  // 分区输入联想
  $('#section-options').innerHTML = [...new Set(state.tasks.map((t) => t.section).filter(Boolean))]
    .map((s) => `<option value="${esc(s)}">`).join('');
}

// ── 状态菜单 ──
let menuEl = null;
function closeMenu() { menuEl?.remove(); menuEl = null; }

function openStatusMenu(t, anchor) {
  closeMenu();
  menuEl = document.createElement('div');
  menuEl.className = 'menu';
  menuEl.innerHTML = Object.entries(STATUS).map(([st, m]) =>
    `<button data-st="${st}"><span class="chip-sym ${m.cls}">${st}</span>${m.label}</button>`).join('');
  document.body.appendChild(menuEl);
  const r = anchor.getBoundingClientRect();
  menuEl.style.left = Math.min(r.left, innerWidth - 170) + 'px';
  menuEl.style.top = Math.min(r.bottom + 4, innerHeight - 200) + 'px';
  menuEl.addEventListener('click', async (e) => {
    const st = e.target.closest('button')?.dataset.st;
    closeMenu();
    if (st && st !== t.status) await act(api(`/tasks/${t.id}`, { method: 'PATCH', body: { status: st } }));
  });
  setTimeout(() => document.addEventListener('click', closeMenu, { once: true }));
}

// ── 弹窗 ──
function modal({ title, text = '', withInput = false, value = '', okLabel = '确定', danger = false }) {
  return new Promise((resolve) => {
    const d = $('#modal');
    $('#modal-title').textContent = title;
    $('#modal-text').textContent = text;
    $('#modal-text').style.display = text ? '' : 'none';
    const inp = $('#modal-input');
    inp.style.display = withInput ? '' : 'none';
    inp.value = value;
    $('#modal-ok').textContent = okLabel;
    $('#modal-ok').classList.toggle('btn-danger', danger);
    d.showModal();
    if (withInput) { inp.focus(); inp.select(); }
    const done = (val) => { d.close(); resolve(val); };
    $('#modal-cancel').onclick = () => done(null);
    $('#modal-form').onsubmit = (e) => {
      e.preventDefault();
      if (withInput && !inp.value.trim()) return;
      done(withInput ? inp.value.trim() : true);
    };
    d.onclick = (e) => { if (e.target === d) done(null); };
  });
}

// ── Toast / 动作包装 ──
let toastTimer = null;
function toast(msg, isErr = false) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.toggle('err', isErr);
  el.style.display = 'block';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.style.display = 'none'; }, isErr ? 4000 : 2200);
}

async function act(promise) {
  try {
    await promise;
    await refresh();
  } catch (e) {
    toast(e.message, true);
  }
}

// ── 行内编辑描述 ──
function inlineEditDesc(el, t) {
  if (el.querySelector('input')) return;
  const input = document.createElement('input');
  input.className = 'input inline';
  input.value = t.desc;
  el.textContent = '';
  el.appendChild(input);
  input.focus();
  input.select();
  let done = false;
  const commit = async () => {
    if (done) return;
    done = true;
    const v = input.value.trim();
    if (v && v !== t.desc) await act(api(`/tasks/${t.id}`, { method: 'PATCH', body: { desc: v } }));
    else renderTasks();
  };
  input.onkeydown = (e) => {
    if (e.key === 'Enter') input.blur();
    if (e.key === 'Escape') { done = true; renderTasks(); }
  };
  input.onblur = commit;
}

// ── 事件绑定 ──
function bind() {
  // 侧栏选页
  for (const sel of ['#page-list', '#archive-list']) {
    $(sel).addEventListener('click', (e) => {
      const item = e.target.closest('.page-item');
      if (item) { setPage(Number(item.dataset.id)); refresh(); }
    });
  }

  // 新建页
  $('#btn-new-page').onclick = async () => {
    const title = await modal({ title: '新建页', withInput: true, okLabel: '创建' });
    if (!title) return;
    try {
      const p = await api('/pages', { method: 'POST', body: { title } });
      setPage(p.id);
      await refresh();
      toast(`已创建并切换到「${p.title}」`);
    } catch (e) { toast(e.message, true); }
  };

  // 归档页
  $('#btn-archive-page').onclick = async () => {
    const p = currentPage();
    const ok = await modal({
      title: '归档此页', danger: true, okLabel: '归档',
      text: `将「${p.title}」封存为只读。归档后该页不可再修改（v1 不可恢复）。`,
    });
    if (ok) await act(api(`/pages/${p.id}/archive`, { method: 'POST' }));
  };

  // 重命名页
  $('#page-title').ondblclick = async () => {
    const p = currentPage();
    if (!p || isReadOnly()) return;
    const title = await modal({ title: '重命名页', withInput: true, value: p.title });
    if (title && title !== p.title) await act(api(`/pages/${p.id}`, { method: 'PATCH', body: { title } }));
  };

  // 筛选 Tab
  $('#filter-tabs').addEventListener('click', (e) => {
    const tab = e.target.closest('.tab');
    if (!tab) return;
    state.filter = tab.dataset.f;
    localStorage.setItem('todo.filter', state.filter);
    renderTabs();
    renderTasks();
  });

  // 任务操作（事件委托）
  const list = $('#task-list');
  list.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    const id = Number(btn.closest('.task').dataset.id);
    const t = state.tasks.find((x) => x.id === id);
    if (!t) return;
    if (btn.dataset.act === 'menu') return openStatusMenu(t, btn);
    if (btn.dataset.act === 'rm') {
      const ok = await modal({
        title: '删除任务', danger: true, okLabel: '删除',
        text: `删除 #${t.seq} ${t.desc}？此操作不可撤销。`,
      });
      if (ok) await act(api(`/tasks/${t.id}`, { method: 'DELETE' }));
    }
    if (btn.dataset.act === 'note') {
      const note = await modal({ title: `备注 — #${t.seq}`, withInput: true, okLabel: '追加备注' });
      if (note) await act(api(`/tasks/${t.id}`, { method: 'PATCH', body: { note } }));
    }
  });
  list.addEventListener('dblclick', (e) => {
    const el = e.target.closest('.desc');
    if (!el || isReadOnly()) return;
    const id = Number(el.closest('.task').dataset.id);
    const t = state.tasks.find((x) => x.id === id);
    if (t) inlineEditDesc(el, t);
  });

  // 添加任务
  const addTask = async () => {
    const desc = $('#input-desc').value.trim();
    const section = $('#input-section').value.trim();
    if (!desc) return $('#input-desc').focus();
    $('#input-desc').value = '';
    await act(api(`/pages/${state.pageId}/tasks`, { method: 'POST', body: { desc, section } }));
    $('#input-desc').focus();
  };
  $('#btn-add').onclick = addTask;
  $('#input-desc').addEventListener('keydown', (e) => { if (e.key === 'Enter') addTask(); });
}

// ── 连接状态与轮询 ──
async function poll() {
  try {
    await refresh();
    $('#conn').innerHTML = '<span class="ok">● 已连接 server</span>';
  } catch {
    $('#conn').innerHTML = '<span class="bad">● 无法连接 server</span>';
  }
}

async function init() {
  bind();
  const saved = Number(localStorage.getItem('todo.pageId'));
  if (saved) setPage(saved, { save: false });
  const hash = Number(location.hash.slice(2));
  if (hash) setPage(hash, { save: false });
  await poll();
  setInterval(poll, 10000);
}

init();
