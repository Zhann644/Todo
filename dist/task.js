#!/usr/bin/env node
// task — ToDo 工作台 CLI（Agent 与人共用；零 npm 依赖，Node ≥18 内置 fetch）
//
// 用法:
//   task page                      当前页信息
//   task page list [all]           页列表（默认 open 页；all 含归档页）
//   task page add <标题>           新建页并切换为当前页
//   task page use <id>            切换当前页
//   task page rename <id> <标题>   改页标题
//   task page archive <id>        归档页（封存，只读不可动）
//   task page unarchive <id>      恢复归档页
//   task page rm <id>             删除页（连带任务，不可恢复）
//
//   task export [页id] [文件]      导出 v2 行格式（缺省当前页；给文件名则写文件，否则打印）
//   task import <文件>            导入 v2 行格式为新页（状态/备注/分区原样保留）
//
//   task list [open|all|状态符|关键词]   列任务（默认 open = 🚧🔲❓；分区作标题行分组）
//   task add [-s 分区] <描述...>         立卡（🔲）
//   task show <n>                        单任务全文
//   task start <n>                       → 🚧
//   task done <n> [备注]                 → ✅，备注追加
//   task cancel <n> [原因]               → ❌
//   task set <n> <状态符> [备注]         通用状态设置
//   task edit <n> <新描述...>            改描述
//   task rm <n>                          删除任务
//
//   task open                      跨页待办切片（会话恢复入口）
//   task stats [all]               各页状态计数（all 含归档页）
//
// 环境: TASKS_SERVER（默认 http://localhost:7423）、TASKS_PAGE（覆盖当前页）
// 当前页持久化: ~/.tasks-page

import { readFileSync, writeFileSync, unlinkSync } from 'node:fs';

const BASE = (process.env.TASKS_SERVER || 'http://localhost:7423').replace(/\/$/, '');
const PAGE_FILE = `${process.env.HOME || process.env.USERPROFILE}/.tasks-page`;
const STATUSES = ['✅', '🚧', '🔲', '❓', '❌'];

const USAGE = (() => {
  const lines = [];
  for (const l of readFileSync(new URL(import.meta.url), 'utf8').split('\n')) {
    if (l.startsWith('//')) lines.push(l.slice(2).trimEnd());
    else break;
  }
  return lines.join('\n');
})();

async function api(method, path, body) {
  let res;
  try {
    res = await fetch(BASE + path, {
      method,
      headers: body !== undefined ? { 'Content-Type': 'application/json' } : {},
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    console.error(`错误: 无法连接 ${BASE}`);
    process.exit(1);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    console.error(`错误: ${data.error || res.statusText}`);
    process.exit(1);
  }
  return data;
}

function readPinnedPage() {
  try {
    return Number(readFileSync(PAGE_FILE, 'utf8').trim());
  } catch {
    return null;
  }
}

function pinPage(id) {
  writeFileSync(PAGE_FILE, String(id));
}

function activePageId() {
  if (process.env.TASKS_PAGE) return Number(process.env.TASKS_PAGE);
  return readPinnedPage();
}

async function currentPage() {
  const pinned = activePageId();
  if (pinned) return pinned;
  const pages = await api('GET', '/api/pages');
  if (!pages.length) {
    console.error('错误: 无打开的页，先执行 task page add <标题>');
    process.exit(1);
  }
  pinPage(pages[0].id);
  return pages[0].id;
}

// 页内 seq（#n）→ 任务对象
async function resolveTask(n) {
  if (!n || Number.isNaN(n)) usageExit('需要任务编号 <n>');
  const pid = await currentPage();
  const tasks = await api('GET', `/api/pages/${pid}/tasks?filter=all`);
  const t = tasks.find((t) => t.seq === n);
  if (!t) {
    console.error(`错误: 当前页无任务 #${n}`);
    process.exit(1);
  }
  return t;
}

// 列表渲染：按分区分组（保持首次出现顺序），分区作 ## 标题行
function renderTasks(tasks) {
  let lastSection;
  const out = [];
  for (const t of tasks) {
    if (t.section !== lastSection) {
      out.push(t.section ? `## ${t.section}` : '##（未分区）');
      lastSection = t.section;
    }
    out.push(t.line);
  }
  return out.join('\n');
}

function usageExit(msg) {
  if (msg) console.error(`错误: ${msg}`);
  console.error(USAGE);
  process.exit(1);
}

// 统一参数解构：argv = [node, script, cmd, ...rest]
const [, , cmd, ...rest] = process.argv;

if (!cmd || cmd === 'help' || cmd === '-h' || cmd === '--help') {
  console.log(USAGE);
  process.exit(0);
}

(async () => {
  try {
    switch (cmd) {
      // ── 页管理 ──
      case 'page': {
        const p0 = rest[0];
        if (p0 === undefined || p0 === 'list') {
          const include = rest.includes('all') ? '?include=archived' : '';
          const pages = await api('GET', `/api/pages${include}`);
          if (!pages.length) return console.log('（无页）');
          for (const p of pages) {
            const cur = p.id === activePageId();
            console.log(
              `#${p.id}${cur ? ' *' : '  '} [${p.status}] ${p.title} （总 ${p.stats.total}，待办 ${p.stats.open}）`,
            );
          }
          return;
        }
        if (p0 === 'current') {
          const id = await currentPage();
          const p = await api('GET', `/api/pages/${id}`);
          return console.log(`#${p.id} [${p.status}] ${p.title}（总 ${p.stats.total}，待办 ${p.stats.open}）`);
        }
        if (p0 === 'add') {
          const title = rest.slice(1).join(' ').trim();
          if (!title) usageExit('page add <标题>');
          const p = await api('POST', '/api/pages', { title });
          pinPage(p.id);
          return console.log(`#${p.id} [open] ${p.title}（已设为当前页）`);
        }
        if (p0 === 'use') {
          const id = Number(rest[1]);
          if (!id) usageExit('page use <id>');
          const p = await api('GET', `/api/pages/${id}`);
          pinPage(id);
          return console.log(`当前页 → #${p.id} [${p.status}] ${p.title}`);
        }
        if (p0 === 'rename') {
          const id = Number(rest[1]);
          const title = rest.slice(2).join(' ').trim();
          if (!id || !title) usageExit('page rename <id> <标题>');
          const p = await api('PATCH', `/api/pages/${id}`, { title });
          return console.log(`#${p.id} [${p.status}] ${p.title}`);
        }
        if (p0 === 'archive') {
          const id = Number(rest[1]);
          if (!id) usageExit('page archive <id>');
          const p = await api('POST', `/api/pages/${id}/archive`);
          return console.log(`#${p.id} [${p.status}] ${p.title}（封存，只读）`);
        }
        if (p0 === 'rm') {
        const id = Number(rest[1]);
        if (!id) usageExit('page rm <id>');
        const r = await api('DELETE', `/api/pages/${id}`);
        if (activePageId() === id) { try { unlinkSync(PAGE_FILE); } catch {} }
        return console.log(`已删除页 #${id} ${r.title}`);
      }
      if (p0 === 'unarchive') {
          const id = Number(rest[1]);
          if (!id) usageExit('page unarchive <id>');
          const p = await api('POST', `/api/pages/${id}/unarchive`);
          pinPage(id);
          return console.log(`#${p.id} [${p.status}] ${p.title}（已恢复为可编辑）`);
        }
        usageExit(`未知子命令 'page ${p0}'`);
        break;
      }

      // ── 任务 ──
      case 'list': {
        const pid = await currentPage();
        const f = rest[0] || 'open';
        let filter = 'open';
        if (f === 'open' || f === 'all') filter = f;
        else if (STATUSES.includes(f)) filter = encodeURIComponent(f);
        else {
          // 关键词：全量拉取后本地过滤（描述/备注/分区）
          const kw = f.toLowerCase();
          const tasks = await api('GET', `/api/pages/${pid}/tasks?filter=all`);
          const hits = tasks.filter((t) =>
            [t.desc, t.note, t.section].filter(Boolean).some((s) => s.toLowerCase().includes(kw)),
          );
          return console.log(hits.length ? renderTasks(hits) : '（无匹配）');
        }
        const tasks = await api('GET', `/api/pages/${pid}/tasks?filter=${filter}`);
        return console.log(tasks.length ? renderTasks(tasks) : '（无任务）');
      }

      case 'add': {
        let section = '';
        const descParts = [];
        for (let i = 0; i < rest.length; i++) {
          if (rest[i] === '-s') section = rest[++i] ?? '';
          else descParts.push(rest[i]);
        }
        const desc = descParts.join(' ').trim();
        if (!desc) usageExit('add [-s 分区] <描述...>');
        const pid = await currentPage();
        const t = await api('POST', `/api/pages/${pid}/tasks`, { desc, section });
        return console.log(t.line);
      }

      case 'show': {
        const t = await resolveTask(Number(rest[0]));
        console.log(`分区: ${t.section || '—'}`);
        console.log(`状态: ${t.status}`);
        console.log(`描述: ${t.desc}`);
        if (t.note) console.log(`备注: ${t.note}`);
        return;
      }

      case 'start': {
        const t = await resolveTask(Number(rest[0]));
        const r = await api('PATCH', `/api/tasks/${t.id}`, { status: '🚧' });
        return console.log(r.line);
      }

      case 'done': {
        const t = await resolveTask(Number(rest[0]));
        const note = rest.slice(1).join(' ').trim();
        const r = await api('PATCH', `/api/tasks/${t.id}`, { status: '✅', ...(note && { note }) });
        return console.log(r.line);
      }

      case 'cancel': {
        const t = await resolveTask(Number(rest[0]));
        const note = rest.slice(1).join(' ').trim();
        const r = await api('PATCH', `/api/tasks/${t.id}`, { status: '❌', ...(note && { note }) });
        return console.log(r.line);
      }

      case 'set': {
        const st = rest[1];
        if (!STATUSES.includes(st)) usageExit(`set <n> <${STATUSES.join('')}> [备注]`);
        const t = await resolveTask(Number(rest[0]));
        const note = rest.slice(2).join(' ').trim();
        const r = await api('PATCH', `/api/tasks/${t.id}`, { status: st, ...(note && { note }) });
        return console.log(r.line);
      }

      case 'edit': {
        const desc = rest.slice(1).join(' ').trim();
        if (!desc) usageExit('edit <n> <新描述...>');
        const t = await resolveTask(Number(rest[0]));
        const r = await api('PATCH', `/api/tasks/${t.id}`, { desc });
        return console.log(r.line);
      }

      case 'rm': {
        const t = await resolveTask(Number(rest[0]));
        await api('DELETE', `/api/tasks/${t.id}`);
        return console.log(`已删除 #${t.seq} ${t.desc}`);
      }

      // ── 跨页 ──
      case 'open': {
        const groups = await api('GET', '/api/open');
        if (!groups.length) return console.log('（无待办）');
        const out = [];
        for (const g of groups) {
          out.push(`── #${g.page.id} ${g.page.title} ──`);
          out.push(renderTasks(g.tasks));
        }
        return console.log(out.join('\n'));
      }

      case 'stats': {
        const all = rest[0] === 'all';
        const stats = await api('GET', `/api/stats${all ? '?include=archived' : ''}`);
        if (!stats.length) return console.log('（无页）');
        for (const s of stats) {
          const c = s.counts;
          console.log(
            `#${s.page.id} [${s.page.status}] ${s.page.title}: 总 ${s.total}，待办 ${s.open}` +
              ` （✅${c['✅']} 🚧${c['🚧']} 🔲${c['🔲']} ❓${c['❓']} ❌${c['❌']}）`,
          );
        }
        return;
      }

      // ── 数据货币：v2 行格式导入/导出 ──
      case 'export': {
        const pid = rest[0] && Number(rest[0]) ? Number(rest[0]) : await currentPage();
        const page = await api('GET', `/api/pages/${pid}`);
        const tasks = await api('GET', `/api/pages/${pid}/tasks?filter=all`);
        const lines = [`# ${page.title}`, ''];
        let last;
        for (const t of tasks) {
          if (t.section !== last) {
            lines.push(`## ${t.section ?? ''}`);
            last = t.section;
          }
          lines.push(t.line);
        }
        const out = lines.join('\n') + '\n';
        if (rest[1]) {
          writeFileSync(rest[1], out);
          return console.log(`已导出 ${tasks.length} 项 → ${rest[1]}`);
        }
        return process.stdout.write(out);
      }

      case 'import': {
        const file = rest[0];
        if (!file) usageExit('import <文件>');
        const text = readFileSync(file, 'utf8');
        const title =
          (text.match(/^# (.+)$/m) || [])[1]?.trim() ||
          file.split(/[\\/]/).pop().replace(/\.\w+$/, '');
        const page = await api('POST', '/api/pages', { title });
        let section = null;
        let n = 0;
        for (const raw of text.split('\n')) {
          const s = raw.trim();
          if (s.startsWith('## ')) {
            section = s.slice(3).trim() || null;
            continue;
          }
          const m = s.match(/^#(\d+) (✅|🚧|🔲|❓|❌) (.+)$/);
          if (!m) continue;
          const i = m[3].indexOf(' —— ');
          const desc = (i >= 0 ? m[3].slice(0, i) : m[3]).trim();
          const note = i >= 0 ? m[3].slice(i + 4).trim() : '';
          if (!desc) continue;
          const t = await api('POST', `/api/pages/${page.id}/tasks`, { desc, section });
          if (m[2] !== '🔲' || note) {
            await api('PATCH', `/api/tasks/${t.id}`, { status: m[2], ...(note && { note }) });
          }
          n++;
        }
        pinPage(page.id);
        return console.log(`已导入 ${n} 项 → #${page.id} ${page.title}（已设为当前页）`);
      }

      default:
        usageExit(`未知命令 '${cmd}'`);
    }
  } catch (e) {
    console.error(`错误: ${e.message}`);
    process.exit(1);
  }
})();
