// Drives the shared player in desktop Chrome: `node scripts/test-player.mjs` (CHROME=path, SHOTS=dir for pictures).
// TV part: a mock AVPlay that enforces Samsung's documented states and rejects any call during a seek. Web part: a real <video>.
import { execFileSync } from 'node:child_process'; import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'; import http from 'node:http'; import { tmpdir } from 'node:os'; import { join } from 'node:path';
import { chromium } from 'playwright-core'; import { root, run } from './lib.mjs';

const dir = mkdtempSync(join(tmpdir(), 'hb-player-')); let bad = 0;
const ok = (name, v, info) => { console.log((v ? 'ok   ' : 'FAIL ') + name + (v ? '' : '  ' + JSON.stringify(info))); if (!v) bad++; };
run('npx', ['vite', 'build', 'shells/common/testpage', '--config', 'vite.config.ts', '--outDir', join(dir, 'www'), '--emptyOutDir', '--logLevel', 'error']);
execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=s=320x180:r=10:d=400', '-c:v', 'libvpx', '-g', '20', '-deadline', 'realtime', '-cpu-used', '8', join(dir, 'www/a.webm')]);
const srv = http.createServer((q, r) => {
  const f = join(dir, 'www', q.url === '/' ? 'index.html' : q.url.split('?')[0]); if (!existsSync(f)) { r.statusCode = 404; return r.end(); }
  const b = readFileSync(f), m = /bytes=(\d+)-(\d*)/.exec(q.headers.range || ''); r.setHeader('Content-Type', f.endsWith('.js') ? 'text/javascript' : f.endsWith('.webm') ? 'video/webm' : 'text/html; charset=utf-8');
  if (!m) return r.end(b); const a = +m[1], z = m[2] ? +m[2] : b.length - 1; r.writeHead(206, { 'Content-Range': `bytes ${a}-${z}/${b.length}` }); r.end(b.subarray(a, z + 1));
}).listen(0, '127.0.0.1'); await new Promise((r) => srv.once('listening', r));
const url = `http://127.0.0.1:${srv.address().port}/`, browser = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', args: ['--autoplay-policy=no-user-gesture-required'] });
const page = async (w, h, init) => { const c = await browser.newContext({ viewport: { width: w, height: h }, locale: 'ru-RU' }), p = await c.newPage(); p.on('pageerror', (e) => ok('no page errors', false, e.message)); if (init) await p.addInitScript(init); await p.goto(url); await p.waitForFunction(() => window.hb); return p; };
const shot = (p, n) => (process.env.SHOTS ? p.screenshot({ path: join(process.env.SHOTS, n + '.png') }) : null);
const near = (a, b, t) => Math.abs(a - b) <= t;

// ---- TV ----
{
  const p = await page(1920, 1080, () => {
    const s = document.createElement('style'); s.textContent = 'object{display:none!important}'; document.addEventListener('DOMContentLoaded', () => document.head.appendChild(s)); // Chrome paints a "plugin" box there
    let st = 'NONE', L = {}, pos = 0, last = 0, seeking = 0; const bad = window.bad = [], log = window.avlog = [], dur = 3600000;
    const need = (n, ...on) => { log.push(n); if (seeking) bad.push(n + ' during seek'); if (on.indexOf(st) < 0) { bad.push(n + ' in ' + st); throw Object.assign(new Error(n), { name: 'InvalidStateError' }); } };
    const now = () => { if (st === 'PLAYING' && !seeking) { const t = performance.now(); pos += t - last; last = t; } return pos; }, any = ['IDLE', 'READY', 'PLAYING', 'PAUSED'];
    setInterval(() => { if (st === 'PLAYING' && !seeking) L.oncurrentplaytime(now()); }, 200);
    window.breakNow = () => { st = 'NONE'; L.onerror('PLAYER_ERROR_CONNECTION_FAILED'); };
    window.webapis = { avplay: {
      getState: () => st, open() { need('open', 'NONE', 'IDLE'); st = 'IDLE'; pos = 0; }, setListener(l) { need('setListener', 'IDLE'); L = l; },
      setDisplayRect(x, y, w, h) { need('rect', ...any); if (x < 0 || y < 0 || w > 1920 || h > 1080) { bad.push('rect outside the screen'); throw new Error('InvalidValuesError'); } }, setDisplayMethod(m) { need('method ' + m, ...any); },
      setStreamingProperty(k) { need('prop ' + k, 'IDLE'); }, setBufferingParam() { need('buffer', 'IDLE'); }, setTimeoutForBuffering() { need('timeout', 'IDLE'); },
      prepareAsync(done) { need('prepare', 'IDLE'); setTimeout(() => { st = 'READY'; done(); }, 80); }, play() { need('play', 'READY', 'PLAYING', 'PAUSED'); st = 'PLAYING'; last = performance.now(); }, pause() { need('pause', 'PLAYING', 'PAUSED'); now(); st = 'PAUSED'; },
      stop() { st = 'IDLE'; seeking = 0; }, close() { st = 'NONE'; seeking = 0; },
      seekTo(ms, done) { need('seek ' + Math.round(ms / 1000), ...any); const id = seeking = Math.random(); setTimeout(() => { if (seeking !== id) return; seeking = 0; pos = Math.max(0, ms - 4000); /* key frame */ last = performance.now(); done(); }, 300); },
      getCurrentTime() { if (seeking) bad.push('getCurrentTime during seek'); return now(); }, getDuration: () => dur, setSilentSubtitle() { need('silent', ...any); }, setSelectTrack(t) { need('track ' + t, 'PLAYING', 'PAUSED'); },
      getTotalTrackInfo() { need('info', 'READY', 'PLAYING', 'PAUSED'); return [{ index: 1, type: 'AUDIO', extra_info: '{"language":"rus"}' }, { index: 2, type: 'AUDIO', extra_info: '{"language":"eng"}' }]; }, getCurrentStreamInfo: () => [],
      suspend() { log.push('suspend'); now(); seeking = 0; st = 'PAUSED'; }, restore(u, t) { log.push('restore ' + Math.round(t / 1000)); pos = t; st = 'PLAYING'; last = performance.now(); },
    }, productinfo: { isUdPanelSupported: () => true }, appcommon: { AppCommonScreenSaverState: {}, setScreenSaver() {} } };
    window.keys = {}; window.tizen = { tvinputdevice: { registerKey(k) { keys[k] = 1; }, unregisterKey(k) { delete keys[k]; } } };
  });
  const w = (ms) => p.waitForTimeout(ms), pos = () => p.evaluate(() => webapis.avplay.getCurrentTime() / 1000), txt = (s) => p.innerText('.hbp ' + s);
  const ev = (type, k, repeat) => p.evaluate(([type, k, repeat]) => { const e = new KeyboardEvent(type, { bubbles: true, cancelable: true, repeat }); Object.defineProperty(e, 'keyCode', { get: () => k }); document.body.dispatchEvent(e); }, [type, k, !!repeat]);
  const press = async (k) => { await ev('keydown', k); await ev('keyup', k); }, seeks = () => p.evaluate(() => avlog.filter((x) => /^seek/.test(x)).length);
  await p.evaluate(() => { document.body.style.background = '#345'; window.prog = []; hb.play([{ url: 'x/2160p', title: 'Дюна: Часть вторая', subtitle: '2160p HDR', startAt: 600, chapters: () => new Promise((r) => setTimeout(() => r([{ start: 0, title: 'Пролог' }, { start: 900, title: 'Погоня' }, { start: 1500, title: 'Город' }, { start: 2700, title: 'Финал' }]), 700)) }, { url: 'x/2', title: 'Вторая' }], 0, { player: 'internal', onProgress: (r) => prog.push(r) }).then((r) => { window.res = r; }); });
  await w(600); ok('starts before chapters arrive', near(await pos(), 596, 1.5), await pos()); ok('digits registered', await p.evaluate(() => !!keys['7'])); await w(500);
  ok('remaining and end time', /^Осталось 5\d мин · закончится в \d\d:\d\d$/.test(await txt('.times span:last-child')), await txt('.times')); ok('chapter ticks', (await p.locator('.hbp .tks u').count()) === 3); ok('chapter title', (await txt('.pn')) === 'Пролог', await txt('.pn'));
  await shot(p, 'tv-player');
  const a = await pos(), n0 = await seeks(); for (let i = 0; i < 3; i++) await press(39); await w(300); ok('presses add up in one preview', /\+0:30/.test(await txt('.mid')), await txt('.mid')); await w(1000); ok('one seek for three presses', (await seeks()) === n0 + 1 && near(await pos(), a + 27, 3), [a, await pos()]);
  const b = await pos(), n1 = await seeks(); await ev('keydown', 417); await w(500); for (let i = 0; i < 30; i++) { await ev('keydown', 417, true); await w(60); } ok('no seek while the key is held', (await seeks()) === n1); await ev('keyup', 417); await w(1100); const moved = (await pos()) - b; ok('holding accelerates', moved > 150 && (await seeks()) === n1 + 1, moved);
  await press(49); await w(1100); ok('digit 1 = 10 %', near(await pos(), 356, 2), await pos());
  await press(38); ok('Up enters parts', await p.evaluate(() => !!document.querySelector('.hbp .tks.f'))); await press(39); await w(200); ok('part preview', /Погоня/.test(await txt('.mid')), await txt('.mid')); await shot(p, 'tv-player-parts'); await w(1000);
  ok('next part', near(await pos(), 896, 2), await pos()); await press(39); await w(1200); ok('next part is not trapped by key frames', near(await pos(), 1496, 2), await pos()); await press(37); await w(1200); ok('previous part', near(await pos(), 896, 2), await pos());
  await press(40); await press(40); for (let i = 0; i < 9 && !(await p.evaluate(() => /Части/.test((document.querySelector('.hbp .btns .f') || {}).title))); i++) await press(39); await press(13); await w(300); ok('parts menu', /Главы/.test(await txt('.menu')) && /25:00 +Город/.test(await txt('.menu')), await txt('.menu')); await shot(p, 'tv-player-menu'); await press(10009); await w(100);
  await press(55); await w(650); await press(10252); await w(50); await press(10252); await w(700); ok('pause and play during a seek wait for it', (await p.evaluate(() => webapis.avplay.getState())) === 'PLAYING');
  const t0 = await pos(); await press(50); await w(600); await p.evaluate(() => { Object.defineProperty(document, 'hidden', { value: true, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); }); await w(400); await p.evaluate(() => { Object.defineProperty(document, 'hidden', { value: false, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); }); await w(300); ok('background during a seek keeps the target', near(await pos(), 720, 2), [t0, await pos()]);
  await press(53); await w(1500); const at = await pos(); await p.evaluate(() => breakNow()); await w(100); ok('error screen', /Нет связи/.test(await txt('.err'))); await press(13); await w(900); ok('retry continues where it broke', near(await pos(), at - 4, 3), [at, await pos()]);
  await p.evaluate(() => breakNow()); await press(10009); await w(100); const r = await p.evaluate(() => [res, prog[prog.length - 1], Object.keys(keys).filter((k) => /^\d$/.test(k)).length]); ok('position kept after an error', near(r[0].position, at - 3, 5) && near(r[1].position, at - 3, 5), r); ok('digits given back', r[2] === 0);
  const rules = await p.evaluate(() => bad); ok('AVPlay rules respected', !rules.length, rules);
}
// ---- Mac / web ----
{
  const p = await page(1280, 720), w = (ms) => p.waitForTimeout(ms), v = () => p.evaluate(() => document.querySelector('.hbp video').currentTime), end = () => p.innerText('.hbp .times span:last-child');
  await p.evaluate(() => { window.prog = []; hb.play([{ url: '/a.webm', title: 'Фильм', chapters: () => Promise.resolve([{ start: 0, title: 'Начало' }, { start: 120, title: 'Середина' }, { start: 300, title: 'Конец' }]) }], 0, { player: 'internal', onProgress: (r) => prog.push(r) }); });
  await w(1200); ok('web: end time', /^Осталось 7 мин · закончится в \d\d:\d\d$/.test(await end()), await end());
  await p.keyboard.press('5'); await w(1000); ok('web: digit 5', near(await v(), 200, 2), await v());
  await p.keyboard.press('Shift+ArrowRight'); await w(1000); ok('web: next chapter', near(await v(), 300, 2), await v()); await p.keyboard.press('Shift+ArrowLeft'); await w(1000); ok('web: previous chapter', near(await v(), 120, 2), await v());
  const bar = await p.locator('.hbp .bar').boundingBox(), x = bar.x + bar.width * 0.75, y = bar.y + bar.height / 2; await p.mouse.move(x + 4, y); await w(100); ok('web: hover shows the time', (await p.innerText('.hbp .tip')) === '5:00 · Конец', await p.innerText('.hbp .tip')); await shot(p, 'web-player');
  await p.mouse.down(); await p.mouse.up(); await w(1000); ok('web: click on a mark', near(await v(), 300, 1.5), await v()); await p.mouse.click(bar.x + bar.width * 0.5, y); await w(1000); ok('web: click elsewhere', near(await v(), 200, 2), await v());
  await p.keyboard.press('Space'); for (let i = 0; i < 4; i++) await p.keyboard.press('Shift+Period'); await w(600); ok('web: speed shortens the rest', /^Осталось 2 мин/.test(await end()), await end());
}
await browser.close(); srv.close(); rmSync(dir, { recursive: true, force: true }); console.log(bad ? bad + ' failed' : 'all passed'); process.exit(bad ? 1 : 0);
