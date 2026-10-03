// migrate-v2.mjs — 一次性：v1 SQLite 数据 → v2 行格式文件（.todo/pages/*.md）
// 用法: node scripts/migrate-v2.mjs [db路径] （默认 .todo/data/todo.db）
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const dbFile = process.argv[2] || join(ROOT, '.todo/data/todo.db');
const pagesDir = process.env.PAGES_DIR || join(ROOT, '.todo/pages');
if (!existsSync(dbFile)) { console.error(`无旧库: ${dbFile}`); process.exit(0); }
mkdirSync(pagesDir, { recursive: true });

const db = new DatabaseSync(dbFile);
const date = (s) => (s ? String(s).slice(0, 10) : '');

function renderPage(p) {
  const out = [`# ${p.title}`, `<!-- todo: id=${p.id} status=${p.status} created=${p.created} archived=${p.archived || ''} -->`, ''];
  let last;
  for (const t of [...p.tasks].sort((a, b) => a.seq - b.seq)) {
    if (t.section !== last) { out.push(t.section ? `## ${t.section}` : '##'); last = t.section; }
    out.push(`#${t.seq} ${t.status} ${t.desc}${t.note ? ` —— ${t.note}` : ''}`);
  }
  return out.join('\n') + '\n';
}

for (const p of db.prepare('SELECT * FROM pages ORDER BY id').all()) {
  const tasks = db.prepare('SELECT * FROM tasks WHERE page_id = ? ORDER BY seq').all(p.id);
  const page = {
    id: p.id,
    title: p.title,
    status: p.status,
    created: date(p.created_at),
    archived: date(p.archived_at),
    tasks: tasks.map((t) => ({ seq: t.seq, status: t.status, section: t.section, desc: t.desc, note: t.note })),
  };
  const file = join(pagesDir, `page-${String(p.id).padStart(4, '0')}.md`);
  writeFileSync(file, renderPage(page));
  console.log(`迁移: ${file}（${tasks.length} 项，${p.status}）`);
}
db.close();
console.log('迁移完成');
