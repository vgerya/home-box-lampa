// Builds and starts the real things: the Go Mac app (compiled for Linux, embedded production bundle), the unpacked .wgt and the unpacked APK.
import { execFileSync, spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import type { Browser, BrowserContext, Page } from 'playwright-core';

export const root = process.env.HB_E2E_ROOT || join(dirname(fileURLToPath(import.meta.url)), '../..');
export const tmp = process.env.HB_E2E_TMP || '/tmp/hb-e2e';
export const shots = process.env.HB_E2E_SHOTS || join(root, 'docs/screens/e2e');
export const PORT = 48620, MAC = `http://127.0.0.1:${PORT}/`;
export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const run = (c: string, a: string[], o: object = {}) => execFileSync(c, a, { cwd: root, stdio: ['ignore', 'inherit', 'inherit'], ...o });

export const compat: string[] = [];
export async function build() {
  mkdirSync(tmp, { recursive: true }); mkdirSync(shots, { recursive: true });
  if (process.env.HB_SKIP_BUILD !== '1') run('npm', ['run', '-s', 'build'], { env: { ...process.env, VITE_TORRSERVER_URL: '', VITE_QBIT_URL: '' } });
  process.env.HB_SKIP_BUILD = '1';
  const warn = console.warn; console.warn = (...a: unknown[]) => { compat.push(a.join(' ')); warn(...a); }; // lib.mjs warns about things that Chromium 63 lacks
  const { webCopy } = await import(join(root, 'scripts/lib.mjs'));
  // same steps as scripts/package.mjs, but in a copy and for Linux
  const src = join(tmp, 'mac-src'); rmSync(src, { recursive: true, force: true }); cpSync(join(root, 'shells/mac'), src, { recursive: true });
  webCopy(join(src, 'web'), { classic: false, hls: true });
  run('go', ['build', '-trimpath', '-o', join(tmp, 'homebox'), '.'], { cwd: src, env: { ...process.env, CGO_ENABLED: '0', GOFLAGS: '-p=2', GOPROXY: 'off' } });
  const wgt = join(tmp, 'wgt'); rmSync(wgt, { recursive: true, force: true });
  if (process.env.HB_E2E_PACKAGED === '1') { mkdirSync(wgt); run('unzip', ['-q', join(root, 'dist-out/HomeBoxLampa-TV.wgt'), '-d', wgt]); } else webCopy(wgt, { classic: true, hls: false, head: '<script src="$WEBAPIS/webapis/webapis.js"></script>' });
  mkdirSync(join(wgt, '$WEBAPIS/webapis'), { recursive: true }); cpSync(join(dirname(fileURLToPath(import.meta.url)), 'tizen-mock.js'), join(wgt, '$WEBAPIS/webapis/webapis.js'));
  const apk = join(tmp, 'apk'); rmSync(apk, { recursive: true, force: true }); mkdirSync(apk);
  if (process.env.HB_E2E_PACKAGED === '1') run('unzip', ['-q', join(root, 'dist-out/HomeBoxLampa-Android.apk'), 'assets/*', '-d', apk]);
  else { const csp = /const csp = "([^"]+)"/.exec(readFileSync(join(root, 'scripts/package.mjs'), 'utf8'))![1]; webCopy(join(apk, 'assets/www'), { classic: true, hls: false, csp }); }
}
/** A TV package that knows the home TorrServer and qBittorrent from its build. */
export function buildPreset(torr: string, qbit: string): string {
  const dist = join(tmp, 'dist-preset'), to = join(tmp, 'wgt-preset');
  run('npx', ['vite', 'build', '--logLevel', 'error', '--emptyOutDir', '--outDir', dist], { env: { ...process.env, VITE_TORRSERVER_URL: torr, VITE_QBIT_URL: qbit } });
  run('node', ['--input-type=module', '-e', `import { webCopy } from ${JSON.stringify(join(root, 'scripts/lib.mjs'))}; webCopy(${JSON.stringify(to)}, { classic: true, hls: false, head: '<script src="$WEBAPIS/webapis/webapis.js"></script>' });`], { env: { ...process.env, HB_DIST: dist } });
  mkdirSync(join(to, '$WEBAPIS/webapis'), { recursive: true }); cpSync(join(dirname(fileURLToPath(import.meta.url)), 'tizen-mock.js'), join(to, '$WEBAPIS/webapis/webapis.js'));
  return to;
}
export function certificates() {
  const d = join(tmp, 'tls'); mkdirSync(d, { recursive: true }); const f = (n: string) => join(d, n);
  if (!existsSync(f('leaf.pem'))) {
    const q = { stdio: 'ignore' as const };
    run('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '30', '-subj', '/CN=Home Box e2e', '-keyout', f('ca.key'), '-out', f('ca.pem')], q);
    run('openssl', ['req', '-newkey', 'rsa:2048', '-nodes', '-subj', '/CN=mocks', '-keyout', f('leaf.key'), '-out', f('leaf.csr')], q);
    const names = readFileSync('/etc/hosts', 'utf8').split('\n').map((l) => l.split(' ')[1]).filter((x) => x && x !== 'localhost');
    writeFileSync(f('ext'), 'subjectAltName=' + names.map((n) => 'DNS:' + n).join(','));
    run('openssl', ['x509', '-req', '-in', f('leaf.csr'), '-CA', f('ca.pem'), '-CAkey', f('ca.key'), '-CAcreateserial', '-days', '30', '-extfile', f('ext'), '-out', f('leaf.pem')], q);
  }
  return { key: f('leaf.key'), cert: f('leaf.pem'), ca: f('ca.pem') };
}

let mac: ChildProcess | null = null;
export async function startMac(ca: string) {
  const home = join(tmp, 'home'); mkdirSync(home, { recursive: true });
  const bin = join(tmp, 'bin'); mkdirSync(bin, { recursive: true });
  // mpv without a screen; the app finds it through PATH as it would on a Mac
  writeFileSync(join(bin, 'mpv'), '#!/bin/sh\nexec /usr/bin/mpv --no-config --vo=null --ao=null "$@"\n', { mode: 0o755 });
  mac = spawn(join(tmp, 'homebox'), ['-no-window'], { env: { PATH: bin + ':' + process.env.PATH, HOME: home, SSL_CERT_FILE: ca }, stdio: ['ignore', 'inherit', 'inherit'] });
  for (let i = 0; i < 50; i++) { try { if ((await fetch(MAC + 'homebox-mac')).ok) return; } catch { /* starting */ } await sleep(100); }
  throw new Error('the Mac app did not start');
}
export const macAlive = () => !!mac && mac.exitCode === null;
export async function stopMac() { if (!mac || mac.exitCode !== null) return; const p = mac; const gone = new Promise((r) => p.once('exit', r)); p.kill('SIGTERM'); await gone; }

let browser: Browser | null = null, kind = '';
/** One browser at a time. The TV one has no cross-site limits, like a packaged Tizen app. */
export async function launch(k: 'web' | 'tv'): Promise<Browser> {
  if (browser && kind === k) return browser;
  await closeBrowser(); kind = k;
  browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium_headless_shell', args: ['--no-proxy-server', '--disable-features=LocalNetworkAccessChecks', /* the mocked internet has private addresses */ '--autoplay-policy=no-user-gesture-required', ...(k === 'tv' ? ['--disable-web-security', '--allow-file-access-from-files', '--ignore-certificate-errors'] : [])] });
  return browser;
}
export async function closeBrowser() { if (browser) { await browser.close(); browser = null; } }

export interface Dev { ctx: BrowserContext; page: Page; errors: string[]; name: string }
function watch(name: string, ctx: BrowserContext, page: Page): Dev {
  const d: Dev = { ctx, page, errors: [], name };
  page.on('pageerror', (e) => d.errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR_|CORS policy/.test(m.text())) d.errors.push('console: ' + m.text()); });
  return d;
}
const guardXss = 'window.__xss=0;';
/** The real Mac app in a window of any size: desktop by default, or a touch phone. */
export async function openMac(name: string, o: { phone?: boolean; storage?: Record<string, string>; go?: boolean } = {}): Promise<Dev> {
  const b = await launch('web');
  const ctx = await b.newContext({ ignoreHTTPSErrors: true, locale: 'ru-RU', ...(o.phone ? { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 } : { viewport: { width: 1360, height: 860 } }) });
  await ctx.addInitScript(guardXss);
  if (o.storage) await ctx.addInitScript((s) => { if (location.protocol === 'http:' && top === self && !sessionStorage.getItem('seeded')) { sessionStorage.setItem('seeded', '1'); Object.keys(s).forEach((k) => localStorage.setItem(k, s[k])); } }, o.storage);
  const page = await ctx.newPage(); page.setDefaultTimeout(9000);
  const d = watch(name, ctx, page); if (o.go !== false) await page.goto(MAC); return d;
}
/** The unpacked .wgt from file://, with the TV mock in place of Samsung's webapis.js. */
export async function openTv(name: string, o: { storage?: Record<string, string>; dir?: string } = {}): Promise<Dev> {
  const b = await launch('tv');
  const ctx = await b.newContext({ ignoreHTTPSErrors: true, locale: 'ru-RU', viewport: { width: 1920, height: 1080 } });
  await ctx.addInitScript(guardXss);
  if (o.storage) await ctx.addInitScript((s) => { if (location.protocol === 'file:' && !sessionStorage.getItem('seeded')) { sessionStorage.setItem('seeded', '1'); Object.keys(s).forEach((k) => localStorage.setItem(k, s[k])); } }, o.storage);
  const page = await ctx.newPage(); page.setDefaultTimeout(9000);
  const d = watch(name, ctx, page); await page.goto('file://' + join(o.dir || join(tmp, 'wgt'), 'index.html')); return d;
}
/** The web part of the APK on its real origin. The Java bridge is replaced by one with the same messages. */
export async function openAndroid(name: string, o: { storage?: Record<string, string>; play?: (a: any) => any } = {}): Promise<Dev & { bridge: any[] }> {
  const b = await launch('web'), www = join(tmp, 'apk/assets/www'), origin = 'https://appassets.androidplatform.net';
  const ctx = await b.newContext({ ignoreHTTPSErrors: true, locale: 'ru-RU', viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2, userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 7 Build/UQ1A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/130.0.0.0 Mobile Safari/537.36' });
  const types: Record<string, string> = { js: 'text/javascript', css: 'text/css', html: 'text/html', woff2: 'font/woff2', png: 'image/png' };
  await ctx.route(origin + '/**', (r) => { const p = new URL(r.request().url()).pathname.slice(1) || 'index.html', f = join(www, p); return existsSync(f) ? r.fulfill({ body: readFileSync(f), contentType: types[p.split('.').pop()!] }) : r.fulfill({ status: 404, body: '' }); });
  const bridge: any[] = [], page = await ctx.newPage(); page.setDefaultTimeout(9000);
  const reply = (m: unknown) => page.evaluate((s) => { const h = (window as any).HBAndroid; if (h.onmessage) h.onmessage({ data: s }); }, JSON.stringify(m)).catch(() => {});
  await page.exposeFunction('__post', async (s: string) => {
    const m = JSON.parse(s); bridge.push(m); let result: unknown = null, error: string | undefined;
    if (m.method === 'http') { try { result = await nodeHttp(m.args, ca); } catch (e) { error = /timeout/.test(String(e)) ? 'timeout' : 'network'; } }
    if (m.method === 'ips') result = ['192.168.77.2'];
    if (m.method === 'players') result = [{ id: 'internal', name: 'Встроенный плеер' }, { id: 'vlc', name: 'VLC' }];
    if (m.method === 'play') { const r = o.play ? o.play(m.args) : { position: 120, duration: 400, ended: false, index: m.args.index }; await reply({ event: 'progress', data: r }); result = r; }
    if (m.method === 'open' || m.method === 'hello') result = true;
    if (m.id) await reply(error ? { id: m.id, error } : { id: m.id, result });
  });
  await ctx.addInitScript('window.__xss=0;window.HBAndroid={postMessage:function(s){window.__post(s)},onmessage:null};');
  if (o.storage) await ctx.addInitScript((s) => { if (top === self && !sessionStorage.getItem('seeded')) { sessionStorage.setItem('seeded', '1'); Object.keys(s).forEach((k) => localStorage.setItem(k, s[k])); } }, o.storage);
  const d = Object.assign(watch(name, ctx, page), { bridge }); await page.goto(origin + '/index.html'); return d;
}
export let ca = ''; export const setCa = (f: string) => { ca = f; };
async function nodeHttp(a: any, caFile: string): Promise<unknown> {
  const mod = a.url.startsWith('https') ? await import('node:https') : await import('node:http');
  return new Promise((ok, no) => {
    const u = new URL(a.url), h: Record<string, string> = { ...a.headers }; delete h.Host;
    if (a.body != null && a.method !== 'GET') h['Content-Length'] = String(Buffer.byteLength(a.body));
    const q = mod.request(u, { method: a.method, headers: h, ca: readFileSync(caFile) }, (r) => {
      const c: Buffer[] = []; r.on('data', (x) => c.push(x)); r.on('end', () => {
        clearTimeout(t); const l = r.headers.location; if (l && r.statusCode! >= 300 && r.statusCode! < 400 && !l.startsWith('magnet:')) { nodeHttp({ ...a, url: new URL(l, u).href }, caFile).then(ok, no); return; }
        const headers: Record<string, string> = {}; Object.keys(r.headers).forEach((k) => { const v = r.headers[k]; headers[k] = Array.isArray(v) ? v.join('\n') : String(v); }); ok({ status: r.statusCode, headers, text: Buffer.concat(c).toString('utf8'), finalUrl: a.url });
      });
    });
    const t = setTimeout(() => q.destroy(new Error('timeout')), a.timeoutMs || 15000);
    q.on('error', (e) => { clearTimeout(t); no(e); }); if (a.body != null && a.method !== 'GET') q.write(a.body); q.end();
  });
}
