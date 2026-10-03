// store.js — v2 文件存储：.todo/pages/*.md 行格式为唯一事实（git 直接跟踪）
// server 无状态：每请求读文件；写操作原地改行 + 原子写回（tmp+rename）
import { readFileSync, writeFileSync, readdirSync, mkdirSync, unlinkSync, existsSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { HttpError } from './errors.js';

export const STATUSES = ['✅', '🚧', '🔲', '❓', '❌'];
const OPEN = ['🚧', '🔲', '❓'];
const today = () => new Date().toISOString().slice(0, 10);

export function pagesDir() {
  return process.env.PAGES_DIR || join(process.cwd(), '.todo', 'pages');
}
const fileOf = (id) => join(pagesDir(), `page-${String(id).padStart(4, '0')}.md`);

// ── 解析/渲染（确定性：同数据必产出同字节）──
export function parsePage(text, file) {
  const lines = text.split('\n');
  const title = (lines.find((l) => l.startsWith('# ')) || '# 无标题').slice(2).trim();
  const metaLine = lines.find((l) => l.startsWith('<!-- todo: ')) || '';
  const meta = {};
  for (const m of metaLine.matchAll(/(\w+)=([^\s>]*)/g)) meta[m[1]] = m[2];
  const tasks = [];
  let section = null;
  for (const l of lines) {
    const sm = l.match(/^## ?(.*)$/);
    if (sm) { section = sm[1].trim() || null; continue; }
    const tm = l.match(/^#(\d+) (✅|🚧|🔲|❓|❌) (.*)$/);
    if (tm) {
      const i = tm[3].indexOf(' —— ');
      tasks.push({
        seq: Number(tm[1]),
        status: tm[2],
        section,
        desc: (i >= 0 ? tm[3].slice(0, i) : tm[3]).trim(),
        note: i >= 0 ? tm[3].slice(i + 4).trim() : null,
      });
    }
  }
  const idMatch = file.match(/page-(\d+)\.md$/);
  return {
    id: Number(meta.id) || Number(idMatch?.[1]) || 0,
    title,
    status: meta.status || 'open',
    created: meta.created || '',
    archived: meta.archived || '',
    tasks,
  };
}

export function renderPage(p) {
  const out = [
    `# ${p.title}`,
    `<!-- todo: id=${p.id} status=${p.status} created=${p.created} archived=${p.archived || ''} -->`,
    '',
  ];
  // 按分区聚合（分区按首次出现序），保证追加任务=纯增行，git diff 最小
  const groups = new Map();
  for (const t of [...p.tasks].sort((a, b) => a.seq - b.seq)) {
    const k = t.section || '';
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(t);
  }
  for (const [k, items] of groups) {
    out.push(k ? `## ${k}` : '##');
    for (const t of items) out.push(`#${t.seq} ${t.status} ${t.desc}${t.note ? ` —— ${t.note}` : ''}`);
  }
  return out.join('\n') + '\n';
}

function savePage(p) {
  mkdirSync(pagesDir(), { recursive: true });
  const file = fileOf(p.id);
  const tmp = file + '.tmp';
  writeFileSync(tmp, renderPage(p));
  renameSync(tmp, file); // 原子替换
}

export function allPages() {
  const dir = pagesDir();
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => /^page-\d+\.md$/.test(f))
    .sort()
    .map((f) => parsePage(readFileSync(join(dir, f), 'utf8'), f));
}

export function statsFor(tasks) {
  const counts = { '✅': 0, '🚧': 0, '🔲': 0, '❓': 0, '❌': 0 };
  for (const t of tasks) counts[t.status]++;
  return { counts, total: tasks.length, open: counts['🚧'] + counts['🔲'] + counts['❓'] };
}
export const toLine = (t) => `#${t.seq} ${t.status} ${t.desc}${t.note ? ` —— ${t.note}` : ''}`;
export const shapeTask = (pageId, t) => ({ ...t, id: `${pageId}-${t.seq}`, page_id: pageId, line: toLine(t) });

// ── 页 CRUD ──
export function getPage(id) {
  const p = allPages().find((p) => p.id === id);
  if (!p) throw new HttpError(404, `页 #${id} 不存在`);
  return p;
}
export function assertOpen(p) {
  if (p.status === 'archived') throw new HttpError(409, '页已归档封存，拒绝写操作');
}
export function createPage(title) {
  const ids = allPages().map((p) => p.id);
  const page = { id: ids.length ? Math.max(...ids) + 1 : 1, title, status: 'open', created: today(), archived: '', tasks: [] };
  savePage(page);
  return page;
}
export function deletePage(id) {
  const p = getPage(id);
  unlinkSync(fileOf(id));
  return p;
}
export function setPageStatus(id, status) {
  const p = getPage(id);
  p.status = status;
  p.archived = status === 'archived' ? today() : '';
  savePage(p);
  return p;
}
export function renamePage(id, title) {
  const p = getPage(id);
  p.title = title;
  savePage(p);
  return p;
}

// ── 任务 CRUD（页内 seq 定位）──
export function createTask(page, { desc, section }) {
  const seq = page.tasks.length ? Math.max(...page.tasks.map((t) => t.seq)) + 1 : 1;
  page.tasks.push({ seq, status: '🔲', section: section || null, desc, note: null });
  savePage(page);
  return { ...page.tasks[page.tasks.length - 1], id: `${page.id}-${seq}`, page_id: page.id };
}
export function updateTask(page, seq, fields) {
  const t = page.tasks.find((t) => t.seq === seq);
  if (!t) throw new HttpError(404, `任务 #${seq} 不存在`);
  if (fields.status !== undefined) t.status = fields.status;
  if (fields.desc !== undefined) t.desc = fields.desc;
  if (fields.section !== undefined) t.section = fields.section || null;
  if (fields.note !== undefined && fields.note) t.note = t.note ? `${t.note} —— ${fields.note}` : fields.note;
  if (fields.noteSet !== undefined) t.note = fields.noteSet || null; // 替换/清除语义
  savePage(page);
  return { ...t, id: `${page.id}-${seq}`, page_id: page.id };
}
export function deleteTask(page, seq) {
  const before = page.tasks.length;
  page.tasks = page.tasks.filter((t) => t.seq !== seq);
  if (page.tasks.length === before) throw new HttpError(404, `任务 #${seq} 不存在`);
  savePage(page);
}
export { OPEN, today };
