import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = join(dirname(fileURLToPath(import.meta.url)), '..');
export const out = join(root, 'dist-out');
const dist = process.env.HB_DIST || join(root, 'dist'); // tests package a tiny page instead
export const version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
export const run = (cmd, args, o = {}) => execFileSync(cmd, args, { stdio: 'inherit', cwd: root, ...o });
export const sha = (f) => createHash('sha256').update(readFileSync(f)).digest('hex');
export const walk = (d) => readdirSync(d).flatMap((n) => { const p = join(d, n); return statSync(p).isDirectory() ? walk(p) : [p]; });
export const mb = (f) => (statSync(f).size / 1048576).toFixed(2) + ' MB';

export function buildWeb() {
  if (process.env.HB_SKIP_BUILD === '1' && existsSync(join(dist, 'index.html'))) return;
  run('npm', ['run', '-s', 'build']);
}

/** Copies dist/ to `to` and adapts it: TV and Android open files without a server, where module scripts are refused. */
export function webCopy(to, { classic, hls, csp, head = '' }) {
  rmSync(to, { recursive: true, force: true }); mkdirSync(to, { recursive: true });
  cpSync(dist, to, { recursive: true });
  for (const f of walk(to)) if (f.endsWith('.map')) rmSync(f);
  if (!hls) rmSync(join(to, 'vendor'), { recursive: true, force: true });
  let html = readFileSync(join(to, 'index.html'), 'utf8');
  if (/(src|href)="(\/|https?:)/.test(html)) throw new Error('index.html has an absolute or remote URL');
  if (!/<head>/.test(html)) throw new Error('index.html needs a plain <head> tag');
  if (/rel="?icon/.test(html) === false) { cpSync(join(root, 'shells/common/icon-256.png'), join(to, 'icon.png')); head += '<link rel="icon" href="./icon.png">'; }
  if (classic) {
    cpSync(join(root, 'shells/common/compat.js'), join(to, 'compat.js'));
    head += '<script src="./compat.js"></script>';
    const scripts = [];
    html = html.replace(/<script\b([^>]*)\bsrc="([^"]+)"([^>]*)><\/script>/g, (m, a, src, b) => {
      if (!/type="module"/.test(a + b)) return m;
      scripts.push(src); return '';
    }).replace(/(<link\b[^>]*?)\s+crossorigin(="[^"]*")?/g, '$1');
    if (scripts.length !== 1) throw new Error('expected one module script, found ' + scripts.length);
    const f = join(to, scripts[0]); const js = readFileSync(f, 'utf8');
    if (/(^|[;}\n])\s*(import\s*[\w{*"']|export\s*[{*]|export\s+(default|const|function|class)\b)/.test(js) || /\bimport\.meta\b|\bimport\(/.test(js)) throw new Error('bundle still has import/export and cannot run as a classic script');
    writeFileSync(f, '(function(){"use strict";\n' + js + '\n})();\n');
    html = html.replace('</body>', () => `<script src="${scripts[0]}"></script></body>`);
  }
  if (csp) head = `<meta http-equiv="Content-Security-Policy" content="${csp}">` + head;
  html = html.replace('<head>', () => '<head>' + head);
  if (!/<meta charset/i.test(html.slice(0, 1024))) html = html.replace('<head>', '<head><meta charset="utf-8">');
  writeFileSync(join(to, 'index.html'), html);
  checkOld(to, classic);
  return to;
}

/** Syntax check for Chromium 63 plus a list of newer APIs that compile fine but crash there. */
function checkOld(dir, strict) {
  if (!strict) return;
  for (const f of walk(dir).filter((x) => x.endsWith('.js'))) {
    const s = readFileSync(f, 'utf8');
    const syntax = [[/[\w)\]]\?\.[a-zA-Z_[(]/, 'optional chaining'], [/[\w)\]]\s*\?\?=?\s*[\w("'`[]/, '??'], [/\bcatch\s*\{/, 'catch without binding'], [/(\|\||&&)=/, 'logical assignment'], [/[^\w$]\d+n\b(?!\w)/, 'BigInt'], [/#[a-z_]\w*\s*(=|\()/i, 'private field']];
    const api = [/\.replaceAll\(/, /\.at\(/, /Promise\.(allSettled|any)\(/, /structuredClone\(/, /AbortSignal\.(timeout|any)\(/, /ResizeObserver/, /\.(findLast|toSorted|toReversed)\(/, /crypto\.randomUUID/, /new Intl\.(RelativeTimeFormat|ListFormat|DisplayNames)/];
    for (const [re, name] of syntax) { const m = re.exec(s.replace(/"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'/g, '""')); if (m) console.warn(`  warning: ${relative(dir, f)} may use ${name}: …${m.input.slice(Math.max(0, m.index - 40), m.index + 40)}…`); }
    for (const re of api) { const m = re.exec(s); if (m) console.warn(`  warning: ${relative(dir, f)} uses ${m[0]}: …${s.slice(Math.max(0, m.index - 50), m.index + 40)}…`); }
  }
  for (const f of walk(dir).filter((x) => x.endsWith('.css'))) {
    const s = readFileSync(f, 'utf8');
    for (const re of [/aspect-ratio\s*:/, /[;{]inset\s*:/, /:(is|where)\(/, /\b(min|max|clamp)\([^)]*,/]) { const m = re.exec(s); if (m && !/@media[^{]*$/.test(s.slice(0, m.index))) console.warn(`  warning: ${relative(dir, f)} uses ${m[0]}: …${s.slice(Math.max(0, m.index - 40), m.index + 40)}…`); }
  }
}
