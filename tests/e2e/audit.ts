// Static checks of what goes to the TV and the phone, and that the finished packages hold the current bundle.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { compat, root, tmp } from './env.ts';
import { assert, check, eq, journey } from './runner.ts';

const list = (d: string, ext: string) => readdirSync(d).filter((f) => f.endsWith(ext)).map((f) => join(d, f));
const sha = (f: string) => createHash('sha256').update(readFileSync(f)).digest('hex');
const JS: [RegExp, string][] = [[/\(\?<[A-Za-z]/, 'named groups (64)'], [/\\p\{/, 'unicode properties (64)'], [/\bcatch\s*\{/, 'catch without a name (66)'], [/[\w)\]]\?\.[A-Za-z_[(]/, 'optional chaining (80)'], [/\bimport\s*\(/, 'dynamic import from file://'], [/import\.meta/, 'import.meta (64)'],
  [/\.(replaceAll|at|findLast|toSorted|toReversed|replaceChildren|getAnimations|toggleAttribute|animate)\(/, 'newer methods'], [/Promise\.(allSettled|any)|structuredClone|AbortSignal\.(timeout|any)|ResizeObserver|randomUUID|WeakRef|Intl\.(RelativeTimeFormat|ListFormat)/, 'newer globals'], [/https?:\/\/(cdn|unpkg|fonts\.g)/, 'remote scripts or fonts']];
const CSS: [RegExp, string][] = [[/aspect-ratio:/, 'aspect-ratio'], [/[;{]inset:/, 'inset'], [/:(is|where|focus-visible|has)\b/, 'new selectors'], [/\b(min|max|clamp)\([^)]*,/, 'min/max/clamp'], [/rgba?\(\d+ /, 'space separated rgb'], [/backdrop-filter|content-visibility|overflow:clip|scrollbar-gutter/, 'newer properties'], [/#[0-9a-f]{8}\b(?!.*url)/i, 'eight digit colours are fine from 62']];
export async function audit() {
  await journey('17. What Chromium 63 cannot do; contents of the packages', async () => {
    const wgt = join(tmp, 'wgt'), apk = join(tmp, 'apk/assets/www');
    await check('JS of the TV and phone bundles: no newer syntax or functions', () => { for (const d of [wgt, apk]) for (const f of list(join(d, 'assets'), '.js')) { const s = readFileSync(f, 'utf8'); for (const [re, n] of JS) { const m = re.exec(s); assert(!m, `${n}: ${m && s.slice(Math.max(0, m.index - 40), m.index + 40)}`); } } eq(compat, []); });
    await check('no raw HTML in our own code', () => { const all = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? all(join(d, e.name)) : [join(d, e.name)])); for (const f of all(join(root, 'src'))) { const m = /dangerouslySetInnerHTML|\.(inner|outer)HTML\s*=|insertAdjacentHTML|document\.write|\beval\(/.exec(readFileSync(f, 'utf8')); assert(!m, `${f}: ${m && m[0]}`); } });
    await check('CSS: nothing that Chromium 63 ignores', () => { for (const f of list(join(wgt, 'assets'), '.css')) { const s = readFileSync(f, 'utf8'); for (const [re, n] of CSS.slice(0, 6)) { const m = re.exec(s); assert(!m, `${n}: ${m && s.slice(Math.max(0, m.index - 60), m.index + 40)}`); }
      // a gap without the grid- prefix would do nothing in a flex box
      (s.match(/\{[^{}]*\}/g) || []).forEach((r) => { if (/[;{](?:row-|column-)?gap:/.test(r)) throw new Error('gap: ' + r); }); } });
    await check('order: webapis.js, compat.js, then the bundle, whose first lines are the polyfills', () => { const h = readFileSync(join(wgt, 'index.html'), 'utf8'); const a = ['$WEBAPIS/webapis/webapis.js', './compat.js', './assets/index'].map((x) => h.indexOf(`src="${x}`)); assert(a[0] > 0 && a[0] < a[1] && a[1] < a[2], String(a)); assert(!/type="module"/.test(h), 'module script'); const j = readFileSync(list(join(wgt, 'assets'), '.js')[0], 'utf8'), q = j.indexOf('queueMicrotask'), c = j.indexOf('AbortController'); assert(q > 0 && q < 200 && c > 0 && c < 400, `polyfills at ${q}, ${c}`); });
    await check('no keys or tokens in the bundle', () => { for (const f of list(join(wgt, 'assets'), '.js')) assert(!/AIza[\w-]{30}|GOCSPX-|eyJhbGciOi|\d{10,}-\w{20,}\.apps\.googleusercontent/.test(readFileSync(f, 'utf8')), 'something that looks like a key'); });
    if (process.env.HB_E2E_PACKAGED !== '1') return;
    const cur = list(join(root, 'dist/assets'), '.js')[0], name = cur.split('/').pop()!, out = join(root, 'dist-out'), body = readFileSync(cur, 'utf8').trim();
    await check('.wgt and .apk hold the current bundle', () => { for (const d of [wgt, apk]) { const f = join(d, 'assets', name); assert(existsSync(f), d + ' has another bundle'); assert(readFileSync(f, 'utf8').includes(body), d + ' differs'); } });
    await check('.wgt: config, icon, no player library, no test files', () => { const l = execFileSync('unzip', ['-Z1', join(out, 'HomeBoxLampa-TV.wgt')]).toString(); assert(/^config\.xml$/m.test(l) && /^icon\.png$/m.test(l) && !/vendor|mock|\$WEBAPIS/.test(l), l); const c = execFileSync('unzip', ['-p', join(out, 'HomeBoxLampa-TV.wgt'), 'config.xml']).toString(); assert(/required_version="5\.0"/.test(c) && !/@VERSION@/.test(c), c); });
    await check('.apk: signed with v2, right id and minimum Android, no x86', () => { const bt = '/opt/android-sdk/build-tools/36.0.0/', f = join(out, 'HomeBoxLampa-Android.apk'); assert(/Verified using v2 scheme[^\n]*true/.test(execFileSync(bt + 'apksigner', ['verify', '--verbose', f]).toString()), 'signature'); const b = execFileSync(bt + 'aapt2', ['dump', 'badging', f]).toString(); assert(/package: name='local\.homebox\.lampa'/.test(b) && /(sdkVersion|minSdkVersion):'24'/.test(b) && /native-code: 'arm64-v8a' 'armeabi-v7a'/.test(b), b.slice(0, 600)); });
    await check('Mac app: both processors, signed, holds the current bundle', () => { const d = join(tmp, 'macapp'); rmSync(d, { recursive: true, force: true }); mkdirSync(d); execFileSync('unzip', ['-q', join(out, 'HomeBoxLampa-Mac.zip'), '-d', d]); const bin = join(d, 'Home Box Lampa.app/Contents/MacOS/homebox'), b = readFileSync(bin); eq(b.readUInt32BE(0).toString(16), 'cafebabe'); eq(b.readUInt32BE(4), 2); assert(b.includes(body.slice(0, 4000)), 'another bundle'); assert(existsSync(join(d, 'Home Box Lampa.app/Contents/_CodeSignature/CodeResources')), 'signature'); eq(sha(bin), sha(join(out, 'Home Box Lampa.app/Contents/MacOS/homebox'))); });
  });
}
