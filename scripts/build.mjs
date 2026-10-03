#!/usr/bin/env node
// build.mjs — 打包三个单文件发行版到 dist/
//   dist/todo-server : API server（模块合并为单文件，零依赖）
//   dist/start.sh        : server 启停脚本（与 todo-server.mjs 一起拖入 .todo/runtime）
//   dist/todo-web        : Web 静态服务器 + 内联页面（单文件，装任意处）
//   dist/todo            : CLI（单文件，装任意处）
import { readFileSync, writeFileSync, mkdirSync, copyFileSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = join(ROOT, 'todo-server/src');
const DIST = join(ROOT, 'dist');
mkdirSync(DIST, { recursive: true });

const defs = [];
function defsPush(block) {
  defs.push(block);
}

// index 源码自带的 main 块需剥离（模板会追加统一入口，否则重复监听）
function stripMain(f, body) {
  if (f !== 'index') return body;
  return body
    .replace(/\nconst isMain =[\s\S]*$/, '')
    .replace(/^const __dirname = .*$/m, '')
    .replace(/^const ROOT = .*$/m, '');
}

// ── 1) server 单文件：按依赖顺序合并模块，跨模块引用改写为命名空间 ──
const ORDER = ['errors', 'db', 'router', 'pages', 'tasks', 'index'];
const ns = (f) => `__ns_${f}`;
const nodeImports = new Map(); // 'node:fs' -> Set(名称)

for (const f of ORDER) {
  let src = readFileSync(join(SRC, f + '.js'), 'utf8');
  const renames = [];

  // 相对导入 → 记录重写映射，从源码移除
  src = src.replace(/^import\s*\{([^}]+)\}\s*from\s*'\.\/(\w+)\.js';?\s*$/gm, (m, names, from) => {
    for (const part of names.split(',')) {
      const [orig, alias] = part.split(' as ').map((x) => x.trim());
      renames.push({ local: alias || orig, from, orig });
    }
    return '';
  });

  // node: 内置导入 → 提升到文件顶部
  src = src.replace(/^import\s*\{([^}]+)\}\s*from\s*'(node:\w+)';?\s*$/gm, (m, names, mod) => {
    if (!nodeImports.has(mod)) nodeImports.set(mod, new Set());
    for (const n of names.split(',')) nodeImports.get(mod).add(n.trim());
    return '';
  });

  // 跨模块标识符重写：HttpError -> __ns_errors.HttpError
  for (const r of renames) {
    src = src.replace(new RegExp(`\\b${r.local}\\b`, 'g'), `${ns(r.from)}.${r.orig}`);
  }

  // 去掉 export 前缀并收集导出名
  const exports = [];
  src = src.replace(/^export\s+(function|class|const|let|var)\s+(\w+)/gm, (m, kw, n) => {
    exports.push(n);
    return `${kw} ${n}`;
  });

  defsPush(`// ── ${f}.js ──\nconst ${ns(f)} = (() => {\n${stripMain(f, src).trim()}\nreturn { ${exports.join(', ')} };\n})();`);
}

const importLines = [...nodeImports.entries()]
  .map(([mod, names]) => `const { ${[...names].sort().join(', ')} } = require('${mod}');`)
  .sort()
  .join('\n');

const serverOut = `#!/usr/bin/env node
// todo-server.mjs — 单文件发行版（由 scripts/build.mjs 生成，勿手改）
// 用法: PORT=7423 DATA_DIR=./data node todo-server.mjs
${importLines}

${defs.join('\n\n')}

if (require.main === module) {
  const port = Number(process.env.PORT) || 7423;
  __ns_index.createApp().listen(port, () => {
    console.log(\`todo-server listening on http://localhost:\${port}\`);
  });
}
`;
writeFileSync(join(DIST, 'todo-server'), serverOut);

// ── 2) server 启停脚本（仅 API；与 todo-server.mjs 一起拖入 .todo/runtime）──
const START_SH = `#!/usr/bin/env bash
# todo-server 启停（与 todo-server.mjs 同目录放置；数据在 ../data）
set -eu
cd "$(dirname "$0")"
PORT="\${PORT:-7423}"
DATA_DIR="\${DATA_DIR:-$PWD/../data}"
mkdir -p "$DATA_DIR"

stop() {
    [ -f "$DATA_DIR/server.pid" ] && kill "$(cat "$DATA_DIR/server.pid")" 2>/dev/null || true
    rm -f "$DATA_DIR/server.pid"
}

case "\${1:-start}" in
start)
    stop; sleep 0.3
    PORT="$PORT" DATA_DIR="$DATA_DIR" nohup node todo-server >>"$DATA_DIR/server.log" 2>&1 &
    echo $! >"$DATA_DIR/server.pid"
    echo "todo-server API http://localhost:$PORT（数据 $DATA_DIR）"
    ;;
stop)
    stop; echo "已停止"
    ;;
restart)
    stop; sleep 0.3; "$0" start
    ;;
*)
    echo "用法: $0 [start|stop|restart]"; exit 1
    ;;
esac
`;
writeFileSync(join(DIST, 'start.sh'), START_SH);

// ── 3) web 单文件：serve + 内联页面 ──
let html = readFileSync(join(ROOT, 'todo-web/index.html'), 'utf8');
const css = readFileSync(join(ROOT, 'todo-web/style.css'), 'utf8');
const appjs = readFileSync(join(ROOT, 'todo-web/app.js'), 'utf8');
const cfg = readFileSync(join(ROOT, 'todo-web/config.js'), 'utf8')
  .replace(/window\.TODO_API_BASE = '[^']*';/, "window.TODO_API_BASE = '__API_BASE__';"); // 运行时由环境变量替换
// 函数式替换，避免 $&/$$ 等替换模式歧义
html = html.replace('<link rel="stylesheet" href="style.css">', () => `<style>\n${css}\n</style>`);
html = html.replace('<script src="config.js"></script>', () => `<script>\n${cfg}\n</script>`);
html = html.replace('<script src="app.js"></script>', () => `<script>\n${appjs}\n</script>`);

const webOut = `#!/usr/bin/env node
// todo-web.mjs — 单文件发行版（页面已内联，由 scripts/build.mjs 生成，勿手改）
// 用法: WEB_PORT=7424 TODO_API_BASE=http://localhost:7423 node todo-web.mjs
const { createServer } = require('node:http');

const PORT = Number(process.env.WEB_PORT) || 7424;
const API_BASE = process.env.TODO_API_BASE || 'http://localhost:7423';
const HTML = ${JSON.stringify(html)};

createServer((req, res) => {
  const body = HTML.replaceAll('__API_BASE__', API_BASE);
  res.writeHead(200, {
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-cache',
  });
  res.end(body);
}).listen(PORT, () => {
  console.log(\`todo-web serving on http://localhost:\${PORT} (API: \${API_BASE})\`);
});
`;
writeFileSync(join(DIST, 'todo-web'), webOut);

// ── 4) CLI 复制 ──
copyFileSync(join(ROOT, 'todo-cli/todo'), join(DIST, 'todo'));

for (const f of ['todo-server', 'todo-web', 'todo', 'start.sh']) {
  const kb = (statSync(join(DIST, f)).size / 1024).toFixed(1);
  console.log(`dist/${f}  ${kb} KB`);
}
