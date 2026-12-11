'use strict';
// app.js — ToDo 工作台前端（零依赖 vanilla JS，对接 /api）
// API 地址来自 config.js（分机部署时指向 server 绝对地址）

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const API_BASE = (window.TODO_API_BASE || '').replace(/\/$/, '');

// ── SVG 图标（不用 emoji）──
const I = (d) => `<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true">${d}</svg>`;
const ICONS = {
  plus:   I('<path d="M8 2.5v11M2.5 8h11" stroke="currentColor" stroke-width="1.6" fill="none"/>'),
  check:  I('<path d="M3.5 8.5l3 3L12.5 5" fill="none" stroke="currentColor" stroke-width="2"/>'),
  half:   I('<circle cx="8" cy="8" r="5.5" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M8 2.5a5.5 5.5 0 010 11z" fill="currentColor"/>'),
  square: I('<rect x="3.5" y="3.5" width="9" height="9" fill="none" stroke="currentColor" stroke-width="1.5"/>'),
  ask:    I('<text x="8" y="12" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor">?</text>'),
  x:      I('<path d="M4.5 4.5l7 7M11.5 4.5l-7 7" stroke="currentColor" stroke-width="1.8" fill="none"/>'),
  chev:   I('<path d="M3.5 6l4.5 4.5L12.5 6" fill="none" stroke="currentColor" stroke-width="1.6"/>'),
  eye:    I('<path d="M1.5 8s2.4-4 6.5-4 6.5 4 6.5 4-2.4 4-6.5 4S1.5 8 1.5 8z" fill="none" stroke="currentColor" stroke-width="1.3"/><circle cx="8" cy="8" r="1.8" fill="currentColor"/>'),
  board:  I('<rect x="2.5" y="2.5" width="11" height="11" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M6 2.5v11" stroke="currentColor" stroke-width="1.4"/>'),
  stats:  I('<path d="M3 13V7M8 13V3M13 13v-4" stroke="currentColor" stroke-width="1.8" fill="none"/>'),
  arch:   I('<path d="M2.5 5.5h11v2h-11zM3.5 7.5v6h9v-6M6.5 10h3" fill="none" stroke="currentColor" stroke-width="1.4"/>'),
  dep:    I('<path d="M4 4.5h4.5a2 2 0 012 2v5M10.5 4.5a1.5 1.5 0 103 0 1.5 1.5 0 00-3 0zM7 12.5a1.5 1.5 0 103 0 1.5 1.5 0 00-3 0z" fill="none" stroke="currentColor" stroke-width="1.3"/>'),
  sub:    I('<path d="M3 4h4v3.5H3zM9 9h4v3.5H9zM5 7.5v2h4" fill="none" stroke="currentColor" stroke-width="1.3"/>'),
  comment:I('<path d="M2.5 3.5h11v7h-6l-3 2.5v-2.5h-2z" fill="none" stroke="currentColor" stroke-width="1.3"/>'),
};
const STATUS = {
  '✅': { label: '已完成', cls: 'done', icon: ICONS.check },
  '🚧': { label: '进行中', cls: 'doing', icon: ICONS.half },
  '🔲': { label: '待办', cls: 'todo', icon: ICONS.square },
  '❓': { label: '待澄清', cls: 'ask', icon: ICONS.ask },
  '❌': { label: '已取消', cls: 'cancel', icon: ICONS.x },
};
const TABS = [
  { key: 'all', label: '全部' },
  { key: 'blocked', label: '阻塞' },
  ...Object.entries(STATUS).map(([key, m]) => ({ key, label: m.label })),
];

const state = {
  view: localStorage.getItem('todo.view') || 'board',
  pages: [],
  pageId: null,
  tasks: [],
  filter: localStorage.getItem('todo.filter') || 'all',
  collapsedSections: new Set(),
};
// 变更检测：数据没变就不重渲染（避免轮询重放动画）
let pagesKey = '';
let tasksKey = '';
let commentsTask = null;

const OPEN_STATUSES = ['🚧', '🔲', '❓'];
const isOpenStatus = (st) => OPEN_STATUSES.includes(st);

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (m) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));

const currentPage = () => state.pages.find((p) => p.id === state.pageId);
const isReadOnly = () => currentPage()?.status === 'archived';

// 分组折叠状态按页持久化（不进入后端数据）
function collapsedKey(id = state.pageId) {
  return `todo.collapsed.${id ?? 'none'}`;
}
function loadCollapsed() {
  try {
    const v = JSON.parse(localStorage.getItem(collapsedKey()) || '[]');
    state.collapsedSections = new Set(Array.isArray(v) ? v : []);
  } catch {
    state.collapsedSections = new Set();
  }
}
function saveCollapsed() {
  localStorage.setItem(collapsedKey(), JSON.stringify([...state.collapsedSections]));
}

async function api(path, opts = {}) {
  const res = await fetch(API_BASE + '/api' + path, {
    method: opts.method || 'GET',
    headers: opts.body ? { 'Content-Type': 'application/json' } : {},
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || res.statusText);
  return data;
}

async function refresh() {
  await loadPages();
  await loadTasks();
}

// ── 数据加载（带变更检测）──
async function loadPages() {
  const pages = await api('/pages?include=archived');
  const key = JSON.stringify(pages);
  const changed = key !== pagesKey;
  if (changed) {
    pagesKey = key;
    state.pages = pages;
    if (!pages.find((p) => p.id === state.pageId)) {
      const first = pages.find((p) => p.status === 'open') || pages[0];
      if ((first?.id ?? null) !== state.pageId) setPage(first ? first.id : null, { save: false });
    }
    renderHeader();
    if (state.view === 'stats') renderStats();
    if (state.view === 'archive') renderArchive();
  }
  // 侧栏选中态跟随当前页变化，不参与变更门控
  renderSidebar();
}

async function loadTasks() {
  const tasks = state.pageId ? await api(`/pages/${state.pageId}/tasks?filter=all`) : [];
  const key = JSON.stringify(tasks);
  if (key === tasksKey) return;
  tasksKey = key;
  state.tasks = tasks;
  renderHeader();
  renderTabs();
  if (state.view === 'board') renderTasks();
}

function setPage(id, { save = true } = {}) {
  if (id !== state.pageId) {
    state.pageId = id;
    state.tasks = [];
    tasksKey = '';
    loadCollapsed();
  }
  if (save) {
    localStorage.setItem('todo.pageId', id ?? '');
    history.replaceState(null, '', id ? `#p${id}` : '#');
  }
}

// ── 视图切换 ──
function setView(v) {
  state.view = v;
  localStorage.setItem('todo.view', v);
  $$('.side-link').forEach((b) => b.classList.toggle('active', b.dataset.view === v));
  $('#view-board').classList.toggle('hidden', v !== 'board');
  $('#view-stats').classList.toggle('hidden', v !== 'stats');
  $('#view-archive').classList.toggle('hidden', v !== 'archive');
  $('#board-nav').style.display = v === 'board' ? '' : 'none';
  history.replaceState(null, '', v === 'board' ? (state.pageId ? `#p${state.pageId}` : '#') : `#${v}`);
  if (v === 'board') { renderHeader(); renderTabs(); renderTasks(); }
  if (v === 'stats') renderStats();
  if (v === 'archive') renderArchive();
}

// ── 侧栏 ──
function pageItemHTML(p) {
  const active = p.id === state.pageId ? ' active' : '';
  // 完成度不含已取消：✅ / (总数 - ❌)；总数仍含已取消
  const eff = p.stats.total - (p.stats.counts['❌'] || 0);
  const pct = eff > 0 ? Math.min(100, Math.round((p.stats.counts['✅'] / eff) * 100)) : 0;
  return `<div class="page-item${active}" data-id="${p.id}">
    <div class="pi-title"><span class="t">${esc(p.title)}</span></div>
    <div class="mini"><div class="mini-fill" style="width:${pct}%"></div></div>
    <div class="pi-meta">总 ${p.stats.total} · 待办 ${p.stats.open} · 阻塞 ${p.stats.blocked || 0}</div>
  </div>`;
}

function renderSidebar() {
  const open = state.pages.filter((p) => p.status === 'open');
  $('#page-list').innerHTML =
    open.map(pageItemHTML).join('') || '<div class="pi-meta" style="padding:4px 9px">（无页）</div>';
}

// ── 页头 ──
function segBarHTML(counts, total) {
  return total
    ? Object.keys(STATUS).map((st) => counts[st]
        ? `<div class="seg ${STATUS[st].cls}" style="width:${(counts[st] / total) * 100}%" title="${STATUS[st].label} ${counts[st]}"></div>`
        : '').join('')
    : '';
}
function legendHTML(counts) {
  return Object.entries(STATUS)
    .map(([st, m]) => `<span class="legend-item"><i class="dot ${m.cls}"></i>${m.label} ${counts[st] || 0}</span>`)
    .join('');
}

function renderHeader() {
  const p = currentPage();
  if (!p) { $('#page-header').classList.add('hidden'); return; }
  $('#page-header').classList.remove('hidden');
  $('#page-title').textContent = p.title;
  const archived = p.status === 'archived';
  $('#page-badge').textContent = archived ? '已封存 · 只读' : '打开';
  $('#page-badge').className = 'badge ' + (archived ? 'badge-archived' : 'badge-open');
  const blocked = p.stats.blocked || 0;
  $('#page-blocked').style.display = blocked ? '' : 'none';
  $('#page-blocked').textContent = blocked ? `阻塞 ${blocked}` : '';
  $('#btn-archive-page').style.display = archived ? 'none' : '';
  $('#btn-unarchive-page').style.display = archived ? '' : 'none';
  $('#add-bar').style.display = archived ? 'none' : '';
  $('#page-progress').innerHTML = segBarHTML(p.stats.counts, p.stats.total);
  $('#progress-legend').innerHTML = legendHTML(p.stats.counts);
}

function renderTabs() {
  const counts = {
    all: state.tasks.length,
    blocked: state.tasks.filter((t) => t.blocked && isOpenStatus(t.status)).length,
  };
  for (const st of Object.keys(STATUS)) counts[st] = state.tasks.filter((t) => t.status === st).length;
  $('#filter-tabs').innerHTML = TABS.map((tb) =>
    `<button class="tab${tb.key === state.filter ? ' active' : ''}" data-f="${tb.key}">${tb.label}<span class="count">${counts[tb.key] ?? 0}</span></button>`
  ).join('');
}

// ── 看板 ──
// 同组内按父子关系排成树；父不在本组时作为根（用「父 #n」标签标出）
function treeRows(items) {
  const seqs = new Set(items.map((t) => t.seq));
  const children = new Map();
  for (const t of items) {
    if (t.parent != null && t.parent !== t.seq && seqs.has(t.parent)) {
      if (!children.has(t.parent)) children.set(t.parent, []);
      children.get(t.parent).push(t);
    }
  }
  for (const arr of children.values()) arr.sort((a, b) => a.seq - b.seq);
  const roots = items
    .filter((t) => !(t.parent != null && t.parent !== t.seq && seqs.has(t.parent)))
    .sort((a, b) => a.seq - b.seq);
  const rows = [];
  const seen = new Set();
  const walk = (t, depth) => {
    if (seen.has(t.seq)) return;
    seen.add(t.seq);
    rows.push({ t, depth });
    for (const child of children.get(t.seq) || []) walk(child, depth + 1);
  };
  for (const root of roots) walk(root, 0);
  for (const t of items) if (!seen.has(t.seq)) walk(t, 0); // 容忍手工文件里的环
  return rows;
}

function parseDepsInput(value) {
  const out = [];
  for (const part of String(value).split(/[,\s]+/)) {
    const raw = part.trim();
    if (!raw) continue;
    const n = Number(raw);
    if (!Number.isInteger(n) || n <= 0) throw new Error(`无效任务编号 '${raw}'`);
    out.push(n);
  }
  return out;
}

// 点「父 #n」时定位到父任务；当前筛选看不到就切回全部
function gotoTask(seq) {
  let el = document.querySelector(`.task[data-seq="${seq}"]`);
  if (!el && state.filter !== 'all') {
    state.filter = 'all';
    localStorage.setItem('todo.filter', state.filter);
    renderTabs();
    renderTasks();
    el = document.querySelector(`.task[data-seq="${seq}"]`);
  }
  if (!el) return toast(`当前页找不到 #${seq}`, true);
  el.scrollIntoView({ block: 'center', behavior: 'smooth' });
  el.classList.add('flash');
  setTimeout(() => el.classList.remove('flash'), 1200);
}

function taskTags(t, ro) {
  const tags = [`<span class="tag">#${t.seq}</span>`];
  if (t.section) tags.push(`<span class="tag">${esc(t.section)}</span>`);
  if (t.parent != null) {
    tags.push(
      `<button class="tag tag-link" data-act="goto" data-seq="${t.parent}" title="定位父任务">父 #${t.parent}</button>`,
    );
  }
  if (t.children.length) tags.push(`<span class="tag">子任务 ${t.children.length}</span>`);
  if (t.deps.length) {
    const label = `依赖 ${t.deps.map((s) => `#${s}`).join(',')}`;
    tags.push(
      ro
        ? `<span class="tag">${label}</span>`
        : `<button class="tag" data-act="deps" title="编辑依赖">${label}</button>`,
    );
  }
  if (t.blocked && isOpenStatus(t.status)) {
    tags.push(
      `<span class="tag tag-blocked" title="等待依赖完成">阻塞 ← ${t.blocked_by.map((s) => `#${s}`).join(',')}</span>`,
    );
  }
  if (t.comment_count) {
    tags.push(
      `<button class="tag tag-comment" data-act="comments" title="查看/添加留言">留言 ${t.comment_count}</button>`,
    );
  }
  return tags.join('');
}

function taskHTML(t, depth = 0) {
  const st = STATUS[t.status];
  const ro = isReadOnly();
  const blocked = t.blocked && isOpenStatus(t.status);
  return `<div class="task ${st.cls}${blocked ? ' blocked' : ''}" data-id="${t.id}" data-seq="${t.seq}" style="--depth:${depth}">
    ${ro
      ? `<span class="status-chip ${st.cls}" title="${st.label}">${st.icon}</span>`
      : `<button class="status-chip ${st.cls}" data-act="menu" title="${st.label}，点击更改">${st.icon}</button>`}
    <div class="task-body">
      <div class="desc" title="双击编辑">${esc(t.desc)}</div>
      ${t.note ? `<div class="note"><span class="note-tag">备注</span>${esc(t.note)}</div>` : ''}
      <div class="badges">${taskTags(t, ro)}</div>
    </div>
    ${ro ? '' : `<div class="task-actions">
      <button class="btn mini-btn" data-act="sub" title="新建子任务">${ICONS.sub}子任务</button>
      <button class="btn mini-btn" data-act="deps" title="编辑依赖">${ICONS.dep}依赖</button>
      <button class="btn mini-btn" data-act="comments" title="留言">${ICONS.comment}留言${t.comment_count ? ` ${t.comment_count}` : ''}</button>
      <button class="btn mini-btn" data-act="note">备注</button>
      <button class="btn mini-btn" data-act="sec" title="修改分组">分组</button>
      <button class="btn mini-btn icon-btn" data-act="rm" title="删除">${ICONS.x}</button>
    </div>`}
  </div>`;
}

function renderTasks() {
  const list = $('#task-list');
  if (!state.pageId) {
    list.innerHTML = '<div class="empty">← 从左侧选择一张页，或新建一张</div>';
    return;
  }
  const filtered =
    state.filter === 'all'
      ? state.tasks
      : state.filter === 'blocked'
        ? state.tasks.filter((t) => t.blocked && isOpenStatus(t.status))
        : state.tasks.filter((t) => t.status === state.filter);
  if (!filtered.length) {
    list.innerHTML = `<div class="empty">${state.filter === 'blocked' ? '（无阻塞任务）' : '（无任务）'}</div>`;
    return;
  }
  const groups = new Map(); // 分区分组，保持首次出现顺序
  for (const t of filtered) {
    const k = t.section || '';
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(t);
  }
  const ro = isReadOnly();
  let html = '';
  for (const [sec, items] of groups) {
    const open = items.filter((t) => isOpenStatus(t.status)).length;
    const done = items.filter((t) => t.status === '✅').length;
    const blocked = items.filter((t) => t.blocked && isOpenStatus(t.status)).length;
    const collapsed = state.collapsedSections.has(sec);
    html += `<div class="section-header${collapsed ? ' collapsed' : ''}" data-sec="${esc(sec)}" data-act="toggle-sec">
      <button class="sec-toggle" data-act="toggle-sec" data-sec="${esc(sec)}" title="${collapsed ? '展开' : '折叠'}">${ICONS.chev}</button>
      <span class="sec-name">${esc(sec || '未分区')}</span>
      <span class="sec-count">${items.length} 项</span>
      <span class="sec-meta">待办 ${open} · 完成 ${done} · 阻塞 ${blocked}</span>
      ${ro ? '' : `<button class="btn mini-btn sec-add" data-act="add-sec" data-sec="${esc(sec)}" title="在此分组新建任务">${ICONS.plus}添加</button>`}
    </div>`;
    if (!collapsed) {
      for (const { t, depth } of treeRows(items)) html += taskHTML(t, depth);
    }
  }
  list.innerHTML = html;
}

// ── 统计视图 ──
function renderStats() {
  const open = state.pages.filter((p) => p.status === 'open');
  $('#stats-list').innerHTML = open.length
    ? open.map((p) => `<div class="card stat-card" data-id="${p.id}">
        <div class="stat-head">
          <span class="stat-title">${esc(p.title)}</span>
          <span class="stat-total">共 ${p.stats.total} 项 · 待办 ${p.stats.open} · 阻塞 ${p.stats.blocked || 0}</span>
        </div>
        <div class="progress big">${segBarHTML(p.stats.counts, p.stats.total)}</div>
        <div class="progress-legend">${legendHTML(p.stats.counts)}</div>
      </div>`).join('')
    : '<div class="empty">（无打开的页）</div>';
}

// ── 归档视图 ──
function renderArchive() {
  const archived = state.pages.filter((p) => p.status === 'archived');
  $('#archive-cards').innerHTML = archived.length
    ? archived.map((p) => `<div class="card archived-card">
        <div class="stat-head">
          <span class="stat-title">${esc(p.title)}</span>
          <span class="stat-total">归档于 ${(p.archived || '').slice(0, 10)}</span>
        </div>
        <div class="progress big">${segBarHTML(p.stats.counts, p.stats.total)}</div>
        <div class="progress-legend">${legendHTML(p.stats.counts)}</div>
        <div class="card-actions">
          <button class="btn mini-btn shown" data-open="${p.id}">${ICONS.eye}查看内容</button>
          <button class="btn mini-btn shown" data-unarchive="${p.id}">恢复此页</button>
        </div>
      </div>`).join('')
    : '<div class="empty">（暂无归档页）</div>';
}

// ── 状态菜单 ──
let menuEl = null;
let menuOpener = null;
function closeMenu() { menuEl?.remove(); menuEl = null; menuOpener = null; }

function openStatusMenu(t, anchor) {
  closeMenu();
  menuEl = document.createElement('div');
  menuEl.className = 'menu';
  menuEl.innerHTML = Object.entries(STATUS).map(([st, m]) =>
    `<button data-st="${st}"><span class="chip-sym ${m.cls}">${m.icon}</span>${m.label}</button>`).join('');
  document.body.appendChild(menuEl);
  menuOpener = anchor;
  const r = anchor.getBoundingClientRect();
  menuEl.style.left = Math.min(r.left, innerWidth - 170) + 'px';
  menuEl.style.top = Math.min(r.bottom + 4, innerHeight - 200) + 'px';
  menuEl.addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const st = b.dataset.st;
    closeMenu();
    if (st && st !== t.status) await act(api(`/tasks/${t.id}`, { method: 'PATCH', body: { status: st } }));
  });
}

// ── 分区下拉框（自绘）──
function toggleSectionDD(force) {
  const panel = $('#section-dd-panel');
  const open = force ?? !panel.classList.contains('open');
  if (open) {
    const secs = [...new Set(state.tasks.map((t) => t.section).filter(Boolean))];
    panel.innerHTML = secs.length
      ? secs.map((s) => `<button type="button" class="dd-item" data-v="${esc(s)}">${esc(s)}</button>`).join('')
      : '<div class="dd-empty">暂无分区，直接输入即新建</div>';
  }
  panel.classList.toggle('open', open);
}

// ── 弹窗 ──
function modal({ title, text = '', withInput = false, value = '', okLabel = '确定', danger = false, allowEmpty = false }) {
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
      if (withInput && !inp.value.trim() && !allowEmpty) return;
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
  el.style.animation = 'none';
  void el.offsetWidth; // 重启动画
  el.style.animation = 'toastIn .2s ease';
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

// ── 留言弹窗 ──
function fmtTime(iso) {
  return String(iso || '').replace('T', ' ').slice(0, 16);
}

async function loadComments() {
  if (!commentsTask) return;
  const list = $('#comments-list');
  let comments;
  try {
    comments = await api(`/tasks/${commentsTask.id}/comments`);
  } catch (e) {
    list.innerHTML = `<div class="empty small">${esc(e.message)}</div>`;
    return;
  }
  if (!comments.length) {
    list.innerHTML = '<div class="empty small">（暂无留言）</div>';
    return;
  }
  const ro = isReadOnly();
  list.innerHTML = comments.map((c) => `<div class="comment">
    <div class="comment-head">
      <span class="comment-author">${esc(c.author)}</span>
      <span class="comment-time">${esc(fmtTime(c.created_at))}</span>
      ${ro ? '' : `<button class="btn mini-btn shown" data-act="del-comment" data-cid="${esc(c.id)}">删除</button>`}
    </div>
    <div class="comment-body">${esc(c.body)}</div>
  </div>`).join('');
}

async function openComments(t) {
  commentsTask = t;
  $('#comments-title').textContent = `留言 — #${t.seq} ${t.desc}`;
  $('#comment-form').style.display = isReadOnly() ? 'none' : '';
  $('#comments-list').innerHTML = '<div class="empty small">加载中…</div>';
  $('#comment-author').value = localStorage.getItem('todo.author') || 'user';
  $('#comment-body').value = '';
  const dlg = $('#comments-modal');
  if (!dlg.open) dlg.showModal();
  await loadComments();
  if (!isReadOnly()) $('#comment-body').focus();
}

// ── 事件绑定 ──
function bind() {
  $$('.ic[data-icon]').forEach((el) => { el.innerHTML = ICONS[el.dataset.icon] || ''; });

  // 全局：点击菜单/打开按钮之外的区域关闭菜单
  document.addEventListener('click', (e) => {
    if (!menuEl) return;
    if (menuEl.contains(e.target)) return;
    if (menuOpener && (menuOpener === e.target || menuOpener.contains(e.target))) return;
    closeMenu();
  });

  $('#side-nav').addEventListener('click', (e) => {
    const b = e.target.closest('.side-link');
    if (b) setView(b.dataset.view);
  });

  $('#page-list').addEventListener('click', (e) => {
    const item = e.target.closest('.page-item');
    if (item) { setPage(Number(item.dataset.id)); setView('board'); refresh(); }
  });

  $('#stats-list').addEventListener('click', (e) => {
    const card = e.target.closest('.stat-card');
    if (card) { setPage(Number(card.dataset.id)); setView('board'); refresh(); }
  });

  $('#archive-cards').addEventListener('click', async (e) => {
    const openBtn = e.target.closest('[data-open]');
    if (openBtn) { setPage(Number(openBtn.dataset.open)); setView('board'); refresh(); return; }
    const resBtn = e.target.closest('[data-unarchive]');
    if (resBtn) {
      const id = Number(resBtn.dataset.unarchive);
      const p = state.pages.find((x) => x.id === id);
      const ok = await modal({
        title: '恢复此页', okLabel: '恢复',
        text: `将「${p.title}」恢复为可编辑的打开页。`,
      });
      if (ok) await act(api(`/pages/${id}/unarchive`, { method: 'POST' }));
    }
  });

  $('#btn-new-page').onclick = async () => {
    const title = await modal({ title: '新建页', withInput: true, okLabel: '创建' });
    if (!title) return;
    try {
      const p = await api('/pages', { method: 'POST', body: { title } });
      setPage(p.id);
      setView('board');
      await refresh();
      toast(`已创建并切换到「${p.title}」`);
    } catch (e) { toast(e.message, true); }
  };

  $('#btn-archive-page').onclick = async () => {
    const p = currentPage();
    const ok = await modal({
      title: '归档此页', danger: true, okLabel: '归档',
      text: `将「${p.title}」封存为只读。误归档可随时在归档区恢复。`,
    });
    if (ok) await act(api(`/pages/${p.id}/archive`, { method: 'POST' }));
  };

  // 恢复页（看板只读态）
  $('#btn-unarchive-page').onclick = async () => {
    const p = currentPage();
    const ok = await modal({
      title: '恢复此页', okLabel: '恢复',
      text: `将「${p.title}」恢复为可编辑的打开页。`,
    });
    if (ok) await act(api(`/pages/${p.id}/unarchive`, { method: 'POST' }));
  };

  // 删除页（连带任务，不可恢复）
  $('#btn-del-page').onclick = async () => {
    const p = currentPage();
    const ok = await modal({
      title: '删除此页', danger: true, okLabel: '删除',
      text: `删除「${p.title}」及其全部 ${p.stats.total} 项任务？此操作不可撤销。`,
    });
    if (!ok) return;
    try {
      await api(`/pages/${p.id}`, { method: 'DELETE' });
      localStorage.removeItem('todo.pageId');
      setPage(null, { save: false });
      pagesKey = '';
      await refresh();
      toast(`已删除「${p.title}」`);
    } catch (e) {
      toast(e.message, true);
    }
  };

  $('#page-title').ondblclick = async () => {
    const p = currentPage();
    if (!p || isReadOnly()) return;
    const title = await modal({ title: '重命名页', withInput: true, value: p.title });
    if (title && title !== p.title) await act(api(`/pages/${p.id}`, { method: 'PATCH', body: { title } }));
  };

  $('#filter-tabs').addEventListener('click', (e) => {
    const tab = e.target.closest('.tab');
    if (!tab) return;
    state.filter = tab.dataset.f;
    localStorage.setItem('todo.filter', state.filter);
    renderTabs();
    renderTasks();
  });

  const list = $('#task-list');
  list.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    const action = btn.dataset.act;

    // 分组头：折叠 / 在该组新建
    if (action === 'toggle-sec') {
      const sec = btn.dataset.sec || '';
      if (state.collapsedSections.has(sec)) state.collapsedSections.delete(sec);
      else state.collapsedSections.add(sec);
      saveCollapsed();
      renderTasks();
      return;
    }
    if (action === 'add-sec') {
      const sec = btn.dataset.sec || '';
      if (state.collapsedSections.has(sec)) {
        state.collapsedSections.delete(sec);
        saveCollapsed();
        renderTasks();
      }
      $('#input-section').value = sec;
      const input = $('#input-desc');
      input.focus();
      input.scrollIntoView({ block: 'nearest' });
      return;
    }

    const card = btn.closest('.task');
    if (!card) return;
    const id = card.dataset.id;
    const t = state.tasks.find((x) => x.id === id);
    if (!t) return;

    if (action === 'goto') return gotoTask(Number(btn.dataset.seq));
    if (action === 'menu') return openStatusMenu(t, btn);
    if (action === 'comments') return openComments(t);
    if (action === 'sub') {
      const desc = await modal({ title: `新建子任务 — #${t.seq}`, withInput: true, okLabel: '创建' });
      if (desc) await act(api(`/pages/${t.page_id}/tasks`, { method: 'POST', body: { desc, parent: t.seq } }));
      return;
    }
    if (action === 'deps') {
      const value = await modal({
        title: `编辑依赖 — #${t.seq}`,
        text: '输入被依赖的任务编号，逗号或空格分隔；留空表示无依赖。',
        withInput: true,
        value: t.deps.join(','),
        okLabel: '保存',
        allowEmpty: true,
      });
      if (value === null) return;
      let deps;
      try {
        deps = parseDepsInput(value);
      } catch (err) {
        return toast(err.message, true);
      }
      await act(api(`/tasks/${t.id}`, { method: 'PATCH', body: { deps } }));
      return;
    }
    if (action === 'rm') {
      const ok = await modal({
        title: '删除任务', danger: true, okLabel: '删除',
        text: `删除 #${t.seq} ${t.desc}？此操作不可撤销。`,
      });
      if (ok) await act(api(`/tasks/${t.id}`, { method: 'DELETE' }));
      return;
    }
    if (action === 'note') {
      const note = await modal({ title: `编辑备注 — #${t.seq}`, withInput: true, value: t.note || '', okLabel: '保存', allowEmpty: true });
      if (note !== null && note !== (t.note || '')) {
        await act(api(`/tasks/${t.id}`, { method: 'PATCH', body: { noteSet: note } }));
      }
      return;
    }
    if (action === 'sec') {
      const section = await modal({ title: `修改分组 — #${t.seq}`, withInput: true, value: t.section || '', okLabel: '保存', allowEmpty: true });
      if (section !== null && section !== (t.section || '')) {
        await act(api(`/tasks/${t.id}`, { method: 'PATCH', body: { section } }));
      }
    }
  });
  list.addEventListener('dblclick', (e) => {
    const el = e.target.closest('.desc');
    if (!el || isReadOnly()) return;
    const id = el.closest('.task').dataset.id;
    const t = state.tasks.find((x) => x.id === id);
    if (t) inlineEditDesc(el, t);
  });

  // ── 留言弹窗 ──
  const commentsModal = $('#comments-modal');
  $('#comments-close').onclick = () => commentsModal.close();
  commentsModal.addEventListener('close', () => { commentsTask = null; });
  commentsModal.addEventListener('click', (e) => {
    if (e.target === commentsModal) commentsModal.close();
  });
  $('#comments-list').addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-act="del-comment"]');
    if (!btn || !commentsTask || isReadOnly()) return;
    if (!confirm('删除这条留言？')) return;
    try {
      await api(`/tasks/${commentsTask.id}/comments/${encodeURIComponent(btn.dataset.cid)}`, { method: 'DELETE' });
      await loadComments();
      await refresh();
      toast('已删除留言');
    } catch (err) {
      toast(err.message, true);
    }
  });
  $('#comment-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!commentsTask || isReadOnly()) return;
    const body = $('#comment-body').value.trim();
    if (!body) return $('#comment-body').focus();
    const author = $('#comment-author').value.trim() || 'user';
    localStorage.setItem('todo.author', author);
    try {
      await api(`/tasks/${commentsTask.id}/comments`, { method: 'POST', body: { author, body } });
      $('#comment-body').value = '';
      await loadComments();
      await refresh();
      toast('已添加留言');
      $('#comment-body').focus();
    } catch (err) {
      toast(err.message, true);
    }
  });

  // 分区下拉框
  $('#section-dd-toggle').addEventListener('click', (e) => {
    e.stopPropagation();
    toggleSectionDD();
  });
  $('#section-dd-panel').addEventListener('click', (e) => {
    const item = e.target.closest('.dd-item');
    if (item) {
      $('#input-section').value = item.dataset.v;
      toggleSectionDD(false);
    }
  });
  document.addEventListener('click', (e) => {
    if (!e.target.closest('#section-dd')) toggleSectionDD(false);
  });

  // 添加任务
  const addTask = async () => {
    if (!state.pageId) return toast('先选择一张页', true);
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
    if ($('#comments-modal').open) await loadComments();
    $('#conn').innerHTML = '<span class="ok">● 已连接 server</span>';
  } catch {
    $('#conn').innerHTML = '<span class="bad">● 无法连接 server</span>';
  }
}

async function init() {
  bind();
  const hash = location.hash;
  if (hash === '#stats' || hash === '#archive') setView(hash.slice(1));
  const savedPage = Number(localStorage.getItem('todo.pageId'));
  const hashPage = Number((hash.match(/^#p(\d+)$/) || [])[1]);
  if (hashPage) setPage(hashPage, { save: false });
  else if (savedPage) setPage(savedPage, { save: false });
  await poll();
  setInterval(poll, 5000);
  // 多人协同及时性：切回标签页/获得焦点立即刷新
  document.addEventListener('visibilitychange', () => { if (!document.hidden) poll(); });
  window.addEventListener('focus', poll);
}

init();

