import type { Chapter, PlayItem, PlayResult } from '../../core/types';
import type { Engine } from './engine';
import { css } from './style';
import { digitTarget, holdStep, makeParts, partAt, remainText, settle, stepPart, wallClock } from './timeline';
import type { Parts } from './timeline';

const I: Record<string, string> = {
  play: 'M8 5v14l11-7z', pause: 'M6 5h4v14H6zm8 0h4v14h-4z', prev: 'M6 6h2v12H6zm3.5 6 8.5 6V6z', next: 'M6 18l8.5-6L6 6zM16 6v12h2V6z',
  back: 'M20 11H7.8l5.6-5.6L12 4l-8 8 8 8 1.4-1.4L7.8 13H20z', rew: 'M11 18V6l-8.5 6zm.5-6 8.500 6V6z', fwd: 'M4 18l8.500-6L4 6zm9-12v12l8.500-6z',
  audio: 'M3 9v6h4l5 5V4L7 9zm13.500 3A4.500 4.500 0 0 0 14 8v8a4.500 4.500 0 0 0 2.500-4zM14 3.200v2.100a7 7 0 0 1 0 13.400v2.100a9 9 0 0 0 0-17.600z',
  subs: 'M4 5h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2zm0 7v2h4v-2zm6 0v2h10v-2zm-6 3v2h10v-2zm12 0v2h4v-2z',
  aspect: 'M19 12h-2v3h-3v2h5zM7 9h3V7H5v5h2zm14-6H3a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h18a2 2 0 0 0 2-2V5a2 2 0 0 0-2-2zm0 16H3V5h18z',
  speed: 'M12 4a10 10 0 0 0-8.700 15h17.400A10 10 0 0 0 12 4zm1.400 11.400a2 2 0 0 1-2.800-2.800L17 8.300z',
  parts: 'M4 5h2v14H4zm5 0h11v3H9zm0 5.500h11v3H9zM9 16h11v3H9z',
  full: 'M5 14H3v7h7v-2H5zM3 10h2V5h5V3H3zm16 9h-5v2h7v-7h-2zM14 3v2h5v5h2V3z',
  ext: 'M19 19H5V5h7V3H3v18h18v-9h-2zM14 3v2h3.600l-9.800 9.800 1.400 1.400L19 6.400V10h2V3z',
};
const SVG = 'http://www.w3.org/2000/svg';
function el<K extends keyof HTMLElementTagNameMap>(t: K, c = '', text = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(t); if (c) e.className = c; if (text) e.textContent = text; return e;
}
function icon(n: string) {
  const s = document.createElementNS(SVG, 'svg'), p = document.createElementNS(SVG, 'path');
  s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true'); p.setAttribute('d', I[n]); s.appendChild(p); return s;
}
const two = (n: number) => (n < 10 ? '0' : '') + n;
export function clock(s: number): string {
  s = Math.max(0, Math.floor(s || 0));
  const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60;
  return (h ? h + ':' + two(m) : '' + m) + ':' + two(s % 60);
}
export interface OverlayOptions {
  tv: boolean; plane: boolean /* video lives under the page (AVPlay) */;
  onProgress(r: PlayResult): void;
  external?(): Promise<{ id: string; name: string }[]>; onExternal?(id: string, index: number, position: number): void;
}
export interface OverlayResult extends PlayResult { external?: string }
let open = false;

/** Full-screen player UI shared by AVPlay and HTML5. Resolves when the user leaves or the last item ends. */
export function runPlayer(mk: (host: HTMLElement) => Engine, items: PlayItem[], start: number, o: OverlayOptions): Promise<OverlayResult> {
  if (open) return Promise.reject(new Error('Плеер уже открыт'));
  open = true;
  if (!document.getElementById('hbp-css')) { const s = el('style'); s.id = 'hbp-css'; s.textContent = css; document.head.appendChild(s); }
  return new Promise((resolve) => {
    const root = el('div', 'hbp' + (o.tv ? ' tv' : '')), html = document.documentElement;
    const prevFocus = document.activeElement as HTMLElement | null;
    html.classList.add('hbp-on'); if (o.plane) html.classList.add('hbp-plane');
    document.body.appendChild(root);

    let index = start, ready = false, playing = false, wantPlay = true, closed = false, failed = false;
    let seekTo = -1, seekTimer = 0, seekDir = 0, holdFrom = 0, holdLast = 0, held = false, partMark = -1, hideTimer = 0, subTimer = 0, saveAt = 0, nextTimer = 0, nextLeft = 0, nextOff = false;
    let aspect = '', speed = 1, buffering: number | null = -1, subsOn = false, lastPos = 0, lastDur = 0;

    const engine = mk(root);
    const subs = el('div', 'subs'); root.appendChild(subs);
    const ui = el('div', 'ui'); root.appendChild(ui);
    const top = el('div', 'top'), ttl = el('div', 'ttl'), t1 = el('div', 't1'), t2 = el('div', 't2'), wall = el('div', 'clock');
    ttl.appendChild(t1); ttl.appendChild(t2);
    const bot = el('div', 'bot hit'), bar = el('div', 'bar'), track = el('i'), buf = el('i', 'buf'), fill = el('i', 'fill'), knob = el('b');
    const ticks = el('div', 'tks'), tip = el('div', 'tip');
    [track, buf, fill, ticks, knob, tip].forEach((x) => bar.appendChild(x));
    bar.setAttribute('role', 'slider'); bar.setAttribute('aria-label', 'Перемотка');
    const times = el('div', 'times'), cur = el('span'), total = el('span'); times.appendChild(cur); times.appendChild(total);
    const btns = el('div', 'btns');
    const partLine = el('div', 'part'), partName = el('span', 'pn'), partHint = el('span', 'ph'); partLine.appendChild(partName); partLine.appendChild(partHint);
    bot.appendChild(partLine); bot.appendChild(bar); bot.appendChild(times); bot.appendChild(btns);
    const mid = el('div', 'mid'), menu = el('div', 'menu'), err = el('div', 'err'), next = el('div', 'next hit');
    [mid, next, menu, err].forEach((x) => root.appendChild(x));

    const btn = (ic: string, label: string, fn: () => void, text = false) => {
      const b = el('button'); b.type = 'button'; b.tabIndex = -1; b.appendChild(icon(ic)); if (text) b.appendChild(el('span', '', label));
      b.title = label; b.setAttribute('aria-label', label); b.onclick = (e) => { e.stopPropagation(); fn(); poke(); }; return b;
    };
    const bBack = btn('back', 'Назад', () => finish(false)); bBack.classList.add('hit');
    if (!o.tv) top.appendChild(bBack);
    top.appendChild(ttl); top.appendChild(wall); ui.appendChild(top); ui.appendChild(bot);
    const bPrev = btn('prev', 'Предыдущая', () => go(-1)), bRew = btn('rew', '10 секунд назад', () => jump(-10)), bPlay = btn('pause', 'Пауза', () => toggle()),
      bFwd = btn('fwd', '10 секунд вперёд', () => jump(10)), bNext = btn('next', 'Следующая', () => go(1)),
      bAudio = btn('audio', 'Озвучка', () => openMenu('audio'), true), bSubs = btn('subs', 'Субтитры', () => openMenu('text'), true),
      bParts = btn('parts', 'Части', () => openMenu('parts'), true), bAspect = btn('aspect', 'Формат', () => openMenu('aspect'), true), bSpeed = btn('speed', 'Скорость', () => openMenu('speed'), true),
      bExt = btn('ext', 'Другой плеер', () => openMenu('ext'), true), bFull = btn('full', 'Во весь экран', () => engine.fullscreen && engine.fullscreen());
    [bPrev, bRew, bPlay, bFwd, bNext].forEach((b) => btns.appendChild(b)); btns.appendChild(el('div', 'sp'));
    [bParts, bAudio, bSubs, bAspect, bSpeed, bExt, bFull].forEach((b) => btns.appendChild(b));
    if (!engine.speeds) bSpeed.hidden = true;
    if (!engine.fullscreen) bFull.hidden = true;
    bExt.hidden = true;
    let exts: { id: string; name: string }[] = [];
    if (o.external) o.external().then((l) => { exts = l; bExt.hidden = !l.length; }, () => {});

    // ---- focus (remote control / keyboard) ----
    let focus: HTMLElement = bar;
    const setFocus = (e: HTMLElement) => { focus.classList.remove('f'); focus = e; e.classList.add('f'); if (menu.contains(e)) { const y = e.offsetTop - menu.clientHeight / 2; menu.scrollTop = y > 0 ? y : 0; } };
    const listIn = (p: HTMLElement) => (Array.prototype.slice.call(p.querySelectorAll('button')) as HTMLButtonElement[]).filter((b) => !b.hidden);
    const shown = () => root.classList.contains('show');
    const poke = () => {
      root.classList.add('show'); root.classList.remove('idle'); clearTimeout(hideTimer);
      hideTimer = window.setTimeout(() => { if (playing && seekTo < 0 && !menu.classList.contains('on') && !failed) hide(); }, o.tv ? 5000 : 3200);
    };
    const hide = () => { root.classList.remove('show'); root.classList.add('idle'); if (!menu.classList.contains('on')) setFocus(bar); };

    // ---- painting ----
    const it = () => items[index];
    const live = () => !!it().live;
    const pos = () => (seekTo >= 0 ? seekTo : ready ? engine.position() : it().startAt || 0);
    let parts: Parts = { real: false, list: [] }, chapters: Chapter[] | null = null, partsFor = -1;
    function paintParts(d: number) {
      partsFor = d; parts = makeParts(live() ? null : chapters, live() ? 0 : d); ticks.textContent = '';
      parts.list.forEach((x) => { if (x.start > 0) { const u = el('u'); u.style.left = (x.start / d) * 100 + '%'; ticks.appendChild(u); } });
      bar.classList.toggle('chap', parts.real); bParts.hidden = !parts.list.length;
    }
    const partTitle = (t: number) => (parts.list.length ? parts.list[partAt(parts.list, t)].title : '');
    function paint() {
      const p = pos(), d = ready ? engine.duration() : 0;
      if (Math.abs(d - partsFor) > 1) paintParts(d);
      const byPart = focus === ticks, f = d > 0 ? Math.min(1, p / d) * 100 : 0;
      fill.style.width = f + '%'; knob.style.left = f + '%';
      buf.style.width = d > 0 && engine.buffered ? Math.min(100, (engine.buffered() / d) * 100) + '%' : '0';
      bar.classList.toggle('live', live() || d <= 0);
      cur.textContent = live() ? 'Прямой эфир' : clock(p) + (d > 0 ? ' / ' + clock(d) : '');
      const now = Date.now();
      total.textContent = live() ? '' : remainText(now, p, d, speed);
      wall.textContent = wallClock(new Date(now));
      partName.textContent = parts.real || byPart ? partTitle(settle(p, seekTo >= 0 ? -1 : partMark)) : '';
      partHint.textContent = !o.tv || !parts.list.length ? '' : byPart ? '◀ ▶ другая часть · OK перейти · ▼ назад к ±10 с' : focus === bar ? '▲ по частям' : '';
    }
    function paintMid() {
      mid.textContent = '';
      if (seekTo >= 0) {
        mid.appendChild(el('div', 'big', clock(seekTo)));
        const delta = Math.round(seekTo - lastPos); mid.appendChild(el('div', '', (delta >= 0 ? '+' : '−') + clock(Math.abs(delta))));
        if (parts.real || focus === ticks) mid.appendChild(el('div', 'mp', partTitle(seekTo)));
      } else if (buffering !== null && !failed) {
        mid.appendChild(el('div', 'ring')); mid.appendChild(el('div', '', buffering >= 0 ? 'Загрузка ' + Math.round(buffering) + ' %' : 'Загрузка…'));
      }
      mid.classList.toggle('on', !!mid.firstChild);
    }
    function paintBtns() {
      const p = playing || (!ready && wantPlay);
      bPlay.replaceChild(icon(p ? 'pause' : 'play'), bPlay.firstChild!); bPlay.title = p ? 'Пауза' : 'Смотреть'; bPlay.setAttribute('aria-label', bPlay.title);
      bPrev.hidden = index === 0; bNext.hidden = index >= items.length - 1; bRew.hidden = bFwd.hidden = live();
      const t = ready ? engine.tracks() : { audio: [], text: [] };
      bAudio.hidden = t.audio.length < 2; bSubs.hidden = !t.text.length; bAspect.hidden = !engine.aspects().length;
      if (engine.speeds) bSpeed.hidden = live();
      if (focus instanceof HTMLButtonElement && focus.hidden) setFocus(bPlay);
    }

    // ---- actions ----
    const snap = (ended: boolean): PlayResult => {
      if (ready && !failed) { const p = engine.position(), d = engine.duration(); if (p > 0) lastPos = p; if (d > 0) lastDur = d; }
      return { position: ended && lastDur ? lastDur : lastPos, duration: lastDur, ended, index };
    };
    const report = (ended = false) => { if (!live() && lastDur + engine.duration() > 0) o.onProgress(snap(ended)); };
    const toggle = (v = !(playing || (!ready && wantPlay))) => { wantPlay = v; if (ready) { if (v) engine.play(); else { engine.pause(); report(); } } paintBtns(); poke(); };
    const canSeek = () => ready && !live() && engine.duration() > 0;
    /** One press moves by `by` seconds and presses add up; a held key speeds up with time. */
    function jump(by: number, repeat = false) {
      if (!canSeek()) return;
      const dir = by > 0 ? 1 : -1, now = Date.now(), d = engine.duration();
      if (seekTo < 0) { seekTo = lastPos = engine.position(); seekDir = 0; }
      const holding = seekDir === dir && repeat;
      if (!holding) holdFrom = now;
      seekTo = Math.max(0, Math.min(d - 3, seekTo + (holding ? dir * holdStep(now - holdFrom, now - holdLast, d) : by)));
      seekDir = dir; holdLast = now; partMark = -1;
      commitSoon();
    }
    function jumpPart(dir: number) {
      if (!canSeek() || !parts.list.length) return;
      const pending = seekTo >= 0, at = engine.position(), i = stepPart(parts.list, pending ? seekTo : settle(at, partMark), dir, pending ? 0.5 : 3);
      if (i < 0) { poke(); return; }
      if (!pending) lastPos = at;
      seekDir = 0; seekTo = partMark = parts.list[i].start; commitSoon();
    }
    /** Shows the target first, then seeks: several digits or a correction cost one request to TorrServer. */
    function aim(t: number) { if (!canSeek()) return; if (seekTo < 0) lastPos = engine.position(); seekDir = 0; partMark = -1; seekTo = t; commitSoon(); }
    function commit(t: number) { clearTimeout(seekTimer); held = false; seekTo = -1; seekDir = 0; lastPos = t; engine.seek(t); nextOff = false; paint(); paintMid(); }
    function commitSoon() {
      paint(); paintMid(); poke(); clearTimeout(seekTimer);
      // while the key is down wait for its release; the longer delay covers a release that never arrives
      seekTimer = window.setTimeout(() => { if (seekTo >= 0) commit(seekTo); }, held ? 1200 : 550);
    }
    function go(d: number) { const n = index + d; if (n < 0 || n >= items.length) return; report(); load(n, items[n].startAt); }
    function finish(ended: boolean, external?: string) {
      if (closed) return;
      const r = snap(ended) as OverlayResult; closed = true; open = false; if (failed && !external) r.failed = true;
      if (external) r.external = external;
      [hideTimer, seekTimer, subTimer, nextTimer].forEach((t) => clearTimeout(t)); clearInterval(tick);
      window.removeEventListener('keydown', onKey, true); window.removeEventListener('keyup', swallow, true);
      if (!live() && r.duration > 0) o.onProgress({ position: r.position, duration: r.duration, ended: r.ended, index: r.index });
      try { engine.close(); engine.destroy(); } catch { /* already gone */ }
      root.parentNode && root.parentNode.removeChild(root); html.classList.remove('hbp-on', 'hbp-plane');
      if (prevFocus && document.contains(prevFocus)) try { prevFocus.focus({ preventScroll: true }); } catch { /* not focusable */ }
      resolve(r);
    }
    function ended() {
      if (closed) return;
      if (live()) return fail('Трансляция прервалась');
      report(true);
      if (index < items.length - 1) load(index + 1, items[index + 1].startAt); else finish(true);
    }
    function fail(msg: string, unsupported = false) {
      if (closed) return;
      if (ready) snap(false);
      failed = true; playing = false; buffering = null; paintMid(); err.textContent = '';
      const box = el('div'); box.appendChild(el('h2', '', unsupported ? 'Этот формат здесь не воспроизводится' : 'Не получилось воспроизвести')); box.appendChild(el('p', '', msg));
      const b = (t: string, fn: () => void) => { const x = el('button', '', t); x.type = 'button'; x.tabIndex = -1; x.onclick = fn; box.appendChild(x); return x; };
      const list: HTMLButtonElement[] = exts.map((x) => b('Открыть в ' + x.name, () => finish(false, x.id)));
      if (!unsupported || !list.length) list.push(b('Повторить', () => load(index, lastPos || it().startAt)));
      if (index < items.length - 1) list.push(b('Следующая', () => load(index + 1, items[index + 1].startAt)));
      list.push(b('Закрыть', () => finish(false))); // the message was shown here, so the result carries no error
      err.appendChild(box); err.classList.add('on'); closeMenu(); setFocus(list[0]);
    }
    function askNext(left: number) {
      const n = items[index + 1];
      if (!next.classList.contains('on')) {
        next.textContent = ''; next.appendChild(el('span', '', 'Далее')); next.appendChild(el('div', '', n.subtitle || n.title));
        const a = el('button', '', 'Смотреть'), c = el('button', '', 'Скрыть');
        a.type = c.type = 'button'; a.tabIndex = c.tabIndex = -1; a.onclick = () => { report(true); load(index + 1, n.startAt); }; c.onclick = hideNext;
        next.appendChild(a); next.appendChild(c); next.classList.add('on'); if (!menu.classList.contains('on')) setFocus(a);
      }
      if (nextLeft !== left) { nextLeft = left; (next.querySelector('button') as HTMLElement).textContent = 'Смотреть (' + left + ')'; }
    }
    function hideNext() { nextOff = true; next.classList.remove('on'); if (next.contains(focus)) setFocus(bar); }

    function openMenu(kind: 'audio' | 'text' | 'parts' | 'aspect' | 'speed' | 'ext') {
      menu.textContent = ''; const T = { audio: 'Озвучка', text: 'Субтитры', parts: parts.real ? 'Главы' : 'Части', aspect: 'Формат кадра', speed: 'Скорость', ext: 'Открыть в другом плеере' };
      menu.appendChild(el('h3', '', T[kind])); let sel: HTMLElement | null = null;
      const add = (label: string, on: boolean, fn: () => void) => { const b = el('button', on ? 'sel' : '', label); b.type = 'button'; b.tabIndex = -1; b.onclick = (e) => { e.stopPropagation(); fn(); closeMenu(); poke(); }; menu.appendChild(b); if (on) sel = b; };
      if (kind === 'audio') engine.tracks().audio.forEach((t) => add(t.label, t.active, () => { engine.selectAudio(t.id); }));
      if (kind === 'text') { add('Выключены', !subsOn, () => { subsOn = false; engine.selectText(null); subs.textContent = ''; }); engine.tracks().text.forEach((t) => add(t.label, subsOn && t.active, () => { subsOn = true; engine.selectText(t.id); })); }
      if (kind === 'parts') { const now = partAt(parts.list, settle(pos(), partMark)); parts.list.forEach((x, i) => add(clock(x.start) + '  ' + x.title, i === now, () => { if (canSeek()) { commit(x.start); partMark = x.start; } })); }
      if (kind === 'aspect') engine.aspects().forEach((a, i) => add(a.label, aspect ? a.id === aspect : i === 0, () => { aspect = a.id; engine.setAspect(a.id); }));
      if (kind === 'speed' && engine.speeds) engine.speeds().forEach((v) => add(v === 1 ? 'Обычная' : v + '×', v === speed, () => { speed = v; engine.setSpeed!(v); paint(); }));
      if (kind === 'ext') exts.forEach((x) => add(x.name, false, () => finish(false, x.id)));
      menu.classList.add('on'); const l = listIn(menu); if (l.length) setFocus(sel || l[0]);
    }
    function closeMenu() { if (!menu.classList.contains('on')) return; menu.classList.remove('on'); setFocus(bPlay); }

    // ---- loading ----
    let gen = 0;
    function load(i: number, at?: number) {
      const g = ++gen;
      try { engine.close(); } catch { /* nothing open */ }
      clearTimeout(seekTimer); clearTimeout(subTimer);
      index = i; ready = false; playing = false; failed = false; wantPlay = true; seekTo = -1; held = false; partMark = -1; chapters = null; partsFor = -1; buffering = -1; subsOn = false; nextOff = false; lastPos = at || 0; lastDur = 0;
      subs.textContent = ''; err.classList.remove('on'); next.classList.remove('on'); setFocus(bar);
      const x = it(); t1.textContent = x.title; t2.textContent = x.subtitle || ''; t2.style.display = x.subtitle ? '' : 'none';
      paint(); paintMid(); paintBtns(); poke();
      const on = <A extends unknown[]>(fn: (...a: A) => void) => (...a: A) => { if (g === gen && !closed) fn(...a); };
      engine.open({ ...x, startAt: at }, {
        ready: on(() => { ready = true; if (aspect) engine.setAspect(aspect); if (speed !== 1 && engine.setSpeed) engine.setSpeed(speed); if (!wantPlay) engine.pause(); paint(); paintBtns();
          // asked for only now, so a slow answer never delays the picture
          if (x.chapters && !x.live) x.chapters().then(on((l: Chapter[]) => { chapters = l; partsFor = -1; paint(); }), () => { /* equal parts stay */ }); }),
        tracks: on(() => paintBtns()),
        playing: on((v: boolean) => { playing = v; paintBtns(); if (v) poke(); else root.classList.add('show'); }),
        buffering: on((p: number | null) => { buffering = p; paintMid(); }),
        ended: on(ended), error: on(fail),
        subtitle: on((text: string, ms: number) => { clearTimeout(subTimer); subs.textContent = subsOn ? text : ''; if (text && ms > 0) subTimer = window.setTimeout(() => { subs.textContent = ''; }, ms); }),
      });
    }
    const tick = window.setInterval(() => {
      if (closed || failed) return;
      if (shown()) paint();
      if (!ready || live()) return;
      const now = Date.now();
      if (playing && now - saveAt > 10000) { saveAt = now; report(); }
      const d = engine.duration(), left = Math.ceil(d - engine.position());
      if (playing && d > 300 && index < items.length - 1 && !nextOff && left <= 20 && left > 0) askNext(left); else if (next.classList.contains('on') && left > 20) next.classList.remove('on');
    }, 500);

    // ---- input ----
    const swallow = (e: Event) => { e.stopImmediatePropagation(); if (held) { held = false; if (seekTo >= 0) commitSoon(); } };
    // a second press without a release in between is a repeat too, even if the remote does not mark it
    const hold = (by: number, repeat: boolean) => { const again = held && Date.now() - holdLast < 400; held = true; jump(by, repeat || again); };
    function onKey(e: KeyboardEvent) {
      const k = e.keyCode;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      e.stopImmediatePropagation();
      const stop = () => e.preventDefault();
      if (k === 10009 || k === 27 || k === 8 || k === 461) {
        stop(); if (e.repeat) return;
        if (menu.classList.contains('on')) closeMenu(); else if (failed) finish(false); else if (seekTo >= 0) { clearTimeout(seekTimer); seekTo = -1; paintMid(); paint(); } else if (next.classList.contains('on')) hideNext(); else if (o.tv && shown() && playing) hide(); else finish(false);
        return;
      }
      if (k === 413 || k === 178) { stop(); finish(false); return; }
      const dx = k === 37 ? -1 : k === 39 ? 1 : 0, dy = k === 38 ? -1 : k === 40 ? 1 : 0;
      if (failed || menu.classList.contains('on')) {
        const l = listIn(failed ? err : menu), i = l.indexOf(focus as HTMLButtonElement);
        if (dx || dy) { stop(); if (!(menu.classList.contains('on') && dx)) setFocus(l[Math.max(0, Math.min(l.length - 1, i + (dx || dy)))] || focus); } else if (k === 13 || k === 32) { stop(); if (!e.repeat) focus.click(); }
        return;
      }
      const media: Record<number, () => void> = {
        415: () => toggle(true), 19: () => toggle(false), 10252: () => toggle(), 179: () => toggle(), 412: () => hold(-30, e.repeat), 417: () => hold(30, e.repeat),
        10232: () => go(-1), 10233: () => go(1), 427: () => go(1), 428: () => go(-1) /* channel up, down */, 177: () => go(-1), 176: () => go(1), 33: () => go(-1), 34: () => go(1),
      };
      if (media[k]) { stop(); media[k](); return; }
      const digit = k >= 48 && k <= 57 && !e.shiftKey ? k - 48 : k >= 96 && k <= 105 ? k - 96 : -1;
      if (digit >= 0) { stop(); if (!e.repeat) aim(digitTarget(digit, engine.duration())); return; }
      if (!o.tv) {
        const kb: Record<string, () => void> = {
          ' ': () => toggle(), k: () => toggle(), j: () => hold(-30, e.repeat), l: () => hold(30, e.repeat), n: () => go(1), p: () => go(-1),
          f: () => engine.fullscreen && engine.fullscreen(), m: () => { if (engine.mute) engine.mute(!engine.mute()); }, a: () => !bAudio.hidden && openMenu('audio'), c: () => !bSubs.hidden && openMenu('text'),
          '<': () => bumpSpeed(-1), '>': () => bumpSpeed(1),
        };
        const code: Record<string, string> = { KeyK: 'k', KeyJ: 'j', KeyL: 'l', KeyN: 'n', KeyP: 'p', KeyF: 'f', KeyM: 'm', KeyA: 'a', KeyC: 'c' }; // same keys on the Russian layout
        const f = kb[code[e.code] || e.key]; if (f) { stop(); f(); poke(); return; }
        if (dx) { stop(); if (e.shiftKey) jumpPart(dx); else hold(dx * 10, e.repeat); return; }
        if (dy && engine.volume) { stop(); const v = Math.max(0, Math.min(1, engine.volume() - dy * 0.05)); engine.volume(v); flash('Громкость ' + Math.round(v * 100) + ' %'); return; }
        if (k === 13) { stop(); toggle(); }
        return;
      }
      if (!dx && !dy && k !== 13) return;
      stop();
      const wasShown = shown(); poke();
      if (next.contains(focus) && next.classList.contains('on')) {
        const l = listIn(next), i = l.indexOf(focus as HTMLButtonElement);
        if (k === 13) { if (!e.repeat) focus.click(); } else if (dx) setFocus(l[i + dx] || focus); else setFocus(bar);
        return;
      }
      if (focus === bar || focus === ticks) {
        const byPart = focus === ticks;
        if (dx) { if (live()) go(dx); else if (byPart) jumpPart(dx); else hold(dx * 10, e.repeat); return; }
        if (k === 13) { if (!e.repeat) { if (seekTo >= 0) commit(seekTo); else toggle(); } return; }
        if (!wasShown || e.repeat) return;
        if (dy > 0) setFocus(byPart ? bar : bPlay); else if (!byPart && parts.list.length) setFocus(ticks); else if (next.classList.contains('on')) setFocus(listIn(next)[0]);
        paint(); return;
      }
      const l = listIn(btns), i = l.indexOf(focus as HTMLButtonElement);
      if (dx) setFocus(l[Math.max(0, Math.min(l.length - 1, i + dx))] || bPlay); else if (dy < 0) { setFocus(bar); paint(); } else if (k === 13 && !e.repeat) focus.click();
    }
    let flashT = 0;
    const flash = (t: string) => { mid.textContent = ''; mid.appendChild(el('div', 'big', t)); mid.classList.add('on'); clearTimeout(flashT); flashT = window.setTimeout(() => !closed && paintMid(), 800); };
    const bumpSpeed = (d: number) => { if (!engine.speeds) return; const s = engine.speeds(), v = s[Math.max(0, Math.min(s.length - 1, s.indexOf(speed) + d))]; speed = v; engine.setSpeed!(v); paint(); flash(v + '×'); };
    window.addEventListener('keydown', onKey, true); window.addEventListener('keyup', swallow, true);
    root.addEventListener('mousemove', poke); root.addEventListener('touchstart', poke, { passive: true } as AddEventListenerOptions);
    let clickT = 0;
    if (!o.tv) {
      root.addEventListener('click', (e) => {
        const t = e.target as Node;
        if (bot.contains(t) || menu.contains(t) || err.contains(t) || next.contains(t) || top.contains(t)) return;
        if (menu.classList.contains('on')) return closeMenu();
        if (clickT) { clearTimeout(clickT); clickT = 0; if (engine.fullscreen) engine.fullscreen(); return; }
        clickT = window.setTimeout(() => { clickT = 0; if (!closed) toggle(); }, 220);
      });
      const at = (x: number) => { const r = bar.getBoundingClientRect(); return Math.max(0, Math.min(1, (x - r.left) / r.width)) * engine.duration(); };
      let drag = false;
      // a press close to a chapter mark goes exactly to that mark
      const snapTo = (x: number) => { const t = at(x), px = engine.duration() / bar.getBoundingClientRect().width; const m = parts.real ? parts.list.filter((c) => Math.abs(c.start - t) < px * 7)[0] : null; return m ? m.start : t; };
      const showTip = (x: number) => { if (!canSeek()) return; const t = snapTo(x), r = bar.getBoundingClientRect(); tip.textContent = clock(t) + (parts.real ? ' · ' + partTitle(t) : ''); tip.classList.add('on'); const w = tip.offsetWidth / 2; tip.style.left = Math.max(w, Math.min(r.width - w, x - r.left)) + 'px'; };
      bar.addEventListener('mousemove', (e) => showTip(e.clientX)); bar.addEventListener('mouseleave', () => tip.classList.remove('on'));
      bar.addEventListener('mousedown', (e) => { if (!canSeek()) return; drag = true; partMark = -1; clearTimeout(seekTimer); lastPos = engine.position(); seekTo = snapTo(e.clientX); paint(); paintMid(); e.preventDefault(); });
      root.addEventListener('mousemove', (e) => { if (drag && (e.movementX || e.movementY)) { seekTo = at(e.clientX); paint(); paintMid(); } });
      const up = () => { if (drag) { drag = false; commitSoon(); } };
      root.addEventListener('mouseup', up); root.addEventListener('mouseleave', up);
      const tm = (e: TouchEvent) => { if (!canSeek()) return; partMark = -1; if (seekTo < 0) lastPos = engine.position(); seekTo = at(e.touches[0].clientX); clearTimeout(seekTimer); paint(); paintMid(); };
      bar.addEventListener('touchstart', tm, { passive: true } as AddEventListenerOptions); bar.addEventListener('touchmove', tm, { passive: true } as AddEventListenerOptions);
      bar.addEventListener('touchend', () => { if (seekTo >= 0) commitSoon(); });
    }
    if (prevFocus && prevFocus.blur) prevFocus.blur();
    load(start, items[start].startAt);
  });
}
