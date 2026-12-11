// store.js — v3 文件存储：.todo/pages/*.md 行格式为唯一事实（git 直接跟踪）
// server 无状态：每请求读文件；写操作原地改行 + 原子写回（tmp+rename）
//
// v3 在 v2 行格式上增加任务级元数据行（均为可选，旧页字节不变）：
//   #3 🔲 任务 —— 备注
//     @parent 1
//     @deps 1,2
//     @comment {"id":"c-...","author":"alice","body":"...","created_at":"..."}
//
// 约定：
// - 任务 id = `${pageId}-${seq}`；父/依赖均用同页内的 seq 表示。
// - 只有 API 写入口会做关系校验；手工编辑的文件按原样读取（缺依赖视为阻塞）。
// - 没有元数据的旧页 parse → render 必须字节一致（v2 兼容）。
import { readFileSync, writeFileSync, readdirSync, mkdirSync, unlinkSync, existsSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { HttpError } from './errors.js';

export const STATUSES = ['✅', '🚧', '🔲', '❓', '❌'];
const OPEN = ['🚧', '🔲', '❓'];
const DONE = ['✅', '❌'];
const today = () => new Date().toISOString().slice(0, 10);

export function pagesDir() {
  return process.env.PAGES_DIR || join(process.cwd(), '.todo', 'pages');
}
const fileOf = (id) => join(pagesDir(), `page-${String(id).padStart(4, '0')}.md`);
const taskId = (pageId, seq) => `${pageId}-${seq}`;

const emptyTask = (seq, status, section, desc, note) => ({
  seq,
  status,
  section,
  desc,
  note,
  parent: null,
  deps: [],
  comments: [],
});

// ── 解析/渲染（确定性：同数据必产出同字节）──
export function parsePage(text, file) {
  const lines = text.split('\n');
  const title = (lines.find((l) => l.startsWith('# ')) || '# 无标题').slice(2).trim();
  const metaLine = lines.find((l) => l.startsWith('<!-- todo: ')) || '';
  const meta = {};
  for (const m of metaLine.matchAll(/(\w+)=([^\s>]*)/g)) meta[m[1]] = m[2];
  const tasks = [];
  // 无法解析/未知的元数据行按原样保留，避免一次写回就丢掉手工数据
  // 以任务对象为 key（而非 seq），即使文件里有重复 seq 也不会串行/复制
  const rawMeta = new Map();
  const keepRaw = (task, line) => {
    if (!rawMeta.has(task)) rawMeta.set(task, []);
    rawMeta.get(task).push(line);
  };
  let section = null;
  let last = null;
  let bareSectionHeader = false;
  for (const l of lines) {
    const sm = l.match(/^## ?(.*)$/);
    if (sm) {
      section = sm[1].trim() || null;
      if (section === null) bareSectionHeader = true;
      last = null;
      continue;
    }
    const tm = l.match(/^#(\d+) (✅|🚧|🔲|❓|❌) (.*)$/);
    if (tm) {
      const i = tm[3].indexOf(' —— ');
      const task = emptyTask(
        Number(tm[1]),
        tm[2],
        section,
        (i >= 0 ? tm[3].slice(0, i) : tm[3]).trim(),
        i >= 0 ? tm[3].slice(i + 4).trim() : null,
      );
      tasks.push(task);
      last = task;
      continue;
    }
    const mm = l.match(/^  @(\w+) (.*)$/);
    if (mm && last) {
      const value = mm[2].trim();
      if (mm[1] === 'parent') {
        if (/^\d+$/.test(value) && Number(value) > 0) last.parent = Number(value);
        else keepRaw(last, l);
      } else if (mm[1] === 'deps') {
        const parts = value.split(',').map((s) => s.trim());
        if (parts.every((p) => /^\d+$/.test(p) && Number(p) > 0)) {
          last.deps = parts.map(Number);
        } else {
          keepRaw(last, l);
        }
      } else if (mm[1] === 'comment') {
        try {
          const c = JSON.parse(value);
          if (c && typeof c.body === 'string') {
            last.comments.push({
              // 缺失 id 时用稳定占位（不引入随机值，保证重复读取一致）
              id: String(c.id || `c-${last.seq}-${last.comments.length + 1}`),
              author: String(c.author || 'user'),
              body: c.body,
              created_at: String(c.created_at || ''),
            });
          } else {
            keepRaw(last, l);
          }
        } catch {
          // 损坏的留言行原样保留，旧数据仍可读、写回也不丢
          keepRaw(last, l);
        }
      } else {
        keepRaw(last, l);
      }
    }
  }
  const idMatch = file.match(/page-(\d+)\.md$/);
  return {
    id: Number(meta.id) || Number(idMatch?.[1]) || 0,
    title,
    status: meta.status || 'open',
    created: meta.created || '',
    archived: meta.archived || '',
    bareSectionHeader,
    file, // 记住实际文件名，meta.id 与文件名不一致时也不会写/删错文件
    rawMeta, // 任务对象 → 原样保留的元数据行（仅损坏/未知行）
    tasks,
  };
}

export function renderPage(p) {
  const out = [
    `# ${p.title}`,
    `<!-- todo: id=${p.id} status=${p.status} created=${p.created} archived=${p.archived || ''} -->`,
    '',
  ];
  // 按分区聚合（分区按首次出现序），保证追加任务=纯增行，git diff 最小。
  // 没有分区名的任务：仅当原文件/新页使用过裸 `##` 时才补这一行，避免改写手写旧页。
  const groups = new Map();
  for (const t of [...p.tasks].sort((a, b) => a.seq - b.seq)) {
    const k = t.section || '';
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(t);
  }
  for (const [k, items] of groups) {
    if (k) out.push(`## ${k}`);
    else if (p.bareSectionHeader !== false) out.push('##');
    for (const t of items) {
      out.push(`#${t.seq} ${t.status} ${t.desc}${t.note ? ` —— ${t.note}` : ''}`);
      if (t.parent != null) out.push(`  @parent ${t.parent}`);
      if (Array.isArray(t.deps) && t.deps.length > 0) {
        out.push(`  @deps ${[...new Set(t.deps)].sort((a, b) => a - b).join(',')}`);
      }
      for (const c of t.comments || []) {
        out.push(
          `  @comment ${JSON.stringify({
            id: c.id,
            author: c.author,
            body: c.body,
            created_at: c.created_at,
          })}`,
        );
      }
      // 损坏/未知元数据行原样保留在合法元数据之后
      for (const raw of p.rawMeta?.get(t) || []) out.push(raw);
    }
  }
  return out.join('\n') + '\n';
}

function savePage(p) {
  mkdirSync(pagesDir(), { recursive: true });
  const file = p.file ? join(pagesDir(), p.file) : fileOf(p.id);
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

// 阻塞 = 依赖尚未 ✅/❌。手工改文件导致依赖缺失时也视为阻塞，避免静默放行。
export function blockedBy(tasks, task) {
  const bySeq = new Map(tasks.map((t) => [t.seq, t]));
  return [...new Set(task.deps || [])]
    .filter((seq) => {
      const dep = bySeq.get(seq);
      return dep === undefined || !DONE.includes(dep.status);
    })
    .sort((a, b) => a - b);
}

export function statsFor(tasks) {
  const counts = { '✅': 0, '🚧': 0, '🔲': 0, '❓': 0, '❌': 0 };
  for (const t of tasks) counts[t.status]++;
  const blocked = tasks.filter(
    (t) => OPEN.includes(t.status) && blockedBy(tasks, t).length > 0,
  ).length;
  return { counts, total: tasks.length, open: counts['🚧'] + counts['🔲'] + counts['❓'], blocked };
}

export const toLine = (t) =>
  `#${t.seq} ${t.status} ${t.desc}${t.note ? ` —— ${t.note}` : ''}`;

export const shapeTask = (page, t) => {
  const tasks = page.tasks;
  const deps = [...new Set((t.deps || []).map(Number))].sort((a, b) => a - b);
  const comments = (t.comments || []).map((c) => ({ ...c }));
  const children = tasks
    .filter((x) => x.parent === t.seq)
    .map((x) => x.seq)
    .sort((a, b) => a - b);
  const dependents = tasks
    .filter((x) => (x.deps || []).includes(t.seq))
    .map((x) => x.seq)
    .sort((a, b) => a - b);
  const blocked = blockedBy(tasks, t);
  return {
    ...t,
    seq: t.seq,
    status: t.status,
    section: t.section ?? null,
    desc: t.desc,
    note: t.note ?? null,
    parent: t.parent ?? null,
    deps,
    comments,
    id: taskId(page.id, t.seq),
    page_id: page.id,
    line: toLine(t),
    blocked_by: blocked,
    blocked: blocked.length > 0,
    children,
    dependents,
    comment_count: comments.length,
  };
};

const findTask = (page, seq) => {
  const t = page.tasks.find((x) => x.seq === seq);
  if (!t) throw new HttpError(404, `任务 #${seq} 不存在`);
  return t;
};

const normalizeDeps = (value) => {
  if (!Array.isArray(value)) throw new HttpError(400, 'deps 必须是数组');
  const deps = value.map((v) => {
    if (typeof v === 'number') return v;
    if (typeof v === 'string' && /^\d+$/.test(v.trim())) return Number(v);
    return NaN;
  });
  if (deps.some((v) => !Number.isInteger(v) || v <= 0)) {
    throw new HttpError(400, 'deps 必须是正整数任务编号');
  }
  if (new Set(deps).size !== deps.length) throw new HttpError(400, '依赖不能重复');
  return deps.sort((a, b) => a - b);
};

function assertRelations(page, task) {
  const bySeq = new Map(page.tasks.map((t) => [t.seq, t]));

  // 父任务：存在、非自身、沿 parent 链不能回到自己
  if (task.parent != null) {
    const parent = Number(task.parent);
    if (!Number.isInteger(parent) || parent <= 0) {
      throw new HttpError(400, 'parent 必须是正整数或 null');
    }
    if (parent === task.seq) throw new HttpError(400, '任务不能以自己为父任务');
    if (!bySeq.has(parent)) throw new HttpError(400, `父任务 #${parent} 不存在`);
    const seen = new Set([task.seq]);
    let cursor = parent;
    while (cursor != null) {
      if (cursor === task.seq) throw new HttpError(400, '父子关系形成环');
      if (seen.has(cursor)) break;
      seen.add(cursor);
      cursor = bySeq.get(cursor)?.parent ?? null;
    }
  }

  // 依赖：正整数、存在、非自身、不重复、沿 deps 图不能回到自己
  const deps = task.deps || [];
  if (new Set(deps).size !== deps.length) throw new HttpError(400, '依赖不能重复');
  for (const dep of deps) {
    if (dep === task.seq) throw new HttpError(400, '任务不能依赖自己');
    if (!bySeq.has(dep)) throw new HttpError(400, `依赖任务 #${dep} 不存在`);
  }
  const hasPathTo = (from, target, seen = new Set()) => {
    if (from === target) return true;
    if (seen.has(from)) return false;
    seen.add(from);
    for (const next of bySeq.get(from)?.deps || []) {
      if (hasPathTo(next, target, seen)) return true;
    }
    return false;
  };
  for (const dep of deps) {
    if (hasPathTo(dep, task.seq)) throw new HttpError(400, '任务依赖形成环');
  }
}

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
  const id = ids.length ? Math.max(...ids) + 1 : 1;
  const page = {
    id,
    title,
    status: 'open',
    created: today(),
    archived: '',
    bareSectionHeader: true, // 新页沿用 v2 渲染（首个分组写裸 `##`）
    file: `page-${String(id).padStart(4, '0')}.md`,
    tasks: [],
  };
  savePage(page);
  return page;
}
export function deletePage(id) {
  const p = getPage(id);
  unlinkSync(p.file ? join(pagesDir(), p.file) : fileOf(id));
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
export function createTask(page, { desc, section, parent = null, deps = [] }) {
  const seq = page.tasks.length ? Math.max(...page.tasks.map((t) => t.seq)) + 1 : 1;
  const task = {
    ...emptyTask(seq, '🔲', section || null, desc, null),
    parent: parent == null || parent === '' ? null : Number(parent),
    deps: normalizeDeps(deps),
  };
  page.tasks.push(task);
  try {
    assertRelations(page, task);
  } catch (error) {
    page.tasks.pop();
    throw error;
  }
  savePage(page);
  return shapeTask(page, task);
}

export function updateTask(page, seq, fields) {
  const t = findTask(page, seq);
  const before = {
    ...t,
    deps: [...(t.deps || [])],
    comments: (t.comments || []).map((c) => ({ ...c })),
  };
  if (fields.status !== undefined) {
    if (!STATUSES.includes(fields.status)) {
      throw new HttpError(400, `非法状态 '${fields.status}'（${STATUSES.join('')}）`);
    }
    t.status = fields.status;
  }
  if (fields.desc !== undefined) t.desc = fields.desc;
  if (fields.section !== undefined) t.section = fields.section || null;
  if (fields.note !== undefined && fields.note) {
    t.note = t.note ? `${t.note} —— ${fields.note}` : fields.note;
  }
  if (fields.noteSet !== undefined) t.note = fields.noteSet || null; // 替换/清除语义
  if (fields.parent !== undefined) {
    t.parent = fields.parent === null || fields.parent === '' ? null : Number(fields.parent);
  }
  if (fields.deps !== undefined) t.deps = normalizeDeps(fields.deps);
  try {
    assertRelations(page, t);
  } catch (error) {
    Object.assign(t, before);
    throw error;
  }
  savePage(page);
  return shapeTask(page, t);
}

export function deleteTask(page, seq) {
  const t = findTask(page, seq);
  const children = page.tasks.filter((x) => x.parent === seq).map((x) => x.seq);
  const dependents = page.tasks
    .filter((x) => (x.deps || []).includes(seq))
    .map((x) => x.seq);
  if (children.length || dependents.length) {
    const parts = [];
    if (children.length) parts.push(`子任务 #${children.join('、#')}`);
    if (dependents.length) parts.push(`依赖它的任务 #${dependents.join('、#')}`);
    throw new HttpError(
      409,
      `任务 #${seq} 不能删除：仍有${parts.join('，')}。请先删除子任务或解除依赖`,
    );
  }
  page.tasks = page.tasks.filter((x) => x.seq !== seq);
  savePage(page);
  return t;
}

// ── 留言（任务级，存为 @comment JSON 行）──
export function addComment(page, seq, { author, body }) {
  const t = findTask(page, seq);
  const text = typeof body === 'string' ? body.trim() : '';
  if (!text) throw new HttpError(400, '留言内容不能为空');
  const comment = {
    id: `c-${randomUUID()}`,
    author: String(author ?? 'user').trim() || 'user',
    body: text,
    created_at: new Date().toISOString(),
  };
  t.comments = t.comments || [];
  t.comments.push(comment);
  savePage(page);
  return comment;
}

export function deleteComment(page, seq, commentId) {
  const t = findTask(page, seq);
  const before = (t.comments || []).length;
  const removed = (t.comments || []).find((c) => c.id === String(commentId));
  t.comments = (t.comments || []).filter((c) => c.id !== String(commentId));
  if (t.comments.length === before) throw new HttpError(404, `留言 '${commentId}' 不存在`);
  savePage(page);
  return { removed, comment_count: t.comments.length };
}

export { OPEN, DONE, today };
