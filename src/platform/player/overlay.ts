import type { HttpRequest, HttpResponse, PlayItem, PlayResult } from '../../core/types';
import { chapterAt, chapterJump, loadChapters, resolveChapters, tsTarget } from './chapters';
import { statsLine, statsRows, statsSource } from './stats';
import type { Seg, Stats } from './stats';
import type { Chapter, Chapters } from './chapters';
import type { Engine } from './engine';
import { css } from './style';
import { clampSeek, clock, digitOf, digitTarget, endLine, hhmm, holdTracker, prematureEnd, seekStep } from './timing';

export { clock };

const I: Record<string, string> = {
  play: 'M8 5v14l11-7z', pause: 'M6 5h4v14H6zm8 0h4v14h-4z', prev: 'M6 6h2v12H6zm3.5 6 8.5 6V6z', next: 'M6 18l8.5-6L6 6zM16 6v12h2V6z',
  back: 'M20 11H7.8l5.6-5.6L12 4l-8 8 8 8 1.4-1.4L7.8 13H20z', rew: 'M11 18V6l-8.5 6zm.5-6 8.500 6V6z', fwd: 'M4 18l8.500-6L4 6zm9-12v12l8.500-6z',
  audio: 'M3 9v6h4l5 5V4L7 9zm13.500 3A4.500 4.500 0 0 0 14 8v8a4.500 4.500 0 0 0 2.500-4zM14 3.200v2.100a7 7 0 0 1 0 13.400v2.100a9 9 0 0 0 0-17.600z',
  subs: 'M4 5h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2zm0 7v2h4v-2zm6 0v2h10v-2zm-6 3v2h10v-2zm12 0v2h4v-2z',
  aspect: 'M19 12h-2v3h-3v2h5zM7 9h3V7H5v5h2zm14-6H3a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h18a2 2 0 0 0 2-2V5a2 2 0 0 0-2-2zm0 16H3V5h18z',
  speed: 'M12 4a10 10 0 0 0-8.700 15h17.400A10 10 0 0 0 12 4zm1.400 11.400a2 2 0 0 1-2.800-2.800L17 8.300z',
  full: 'M5 14H3v7h7v-2H5zM3 10h2V5h5V3H3zm16 9h-5v2h7v-7h-2zM14 3v2h5v5h2V3z',
  ext: 'M19 19H5V5h7V3H3v18h18v-9h-2zM14 3v2h3.600l-9.800 9.800 1.400 1.400L19 6.400V10h2V3z',
  cprev: 'M18.4 7.4 17 6l-6 6 6 6 1.4-1.4-4.6-4.6zm-6 0L11 6l-6 6 6 6 1.4-1.4L7.8 12z', cnext: 'M5.6 7.4 7 6l6 6-6 6-1.4-1.4 4.6-4.6zm6 0L13 6l6 6-6 6-1.4-1.4 4.6-4.6z',
  parts: 'M3 5h2v2H3zm4 0h14v2H7zM3 11h2v2H3zm4 0h14v2H7zm-4 6h2v2H3zm4 0h14v2H7z',
  stats: 'M4 19h16v2H4zM5 10h3v7H5zm5.5-6h3v13h-3zM16 13h3v4h-3z',
};
/** Remote keys that open the loading statistics: Info and the yellow (C) key. */
export const STATS_KEYS = [457, 405];
const SVG = 'http://www.w3.org/2000/svg';
function el<K extends keyof HTMLElementTagNameMap>(t: K, c = '', text = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(t); if (c) e.className = c; if (text) e.textContent = text; return e;
}
function icon(n: string) {
  const s = document.createElementNS(SVG, 'svg'), p = document.createElementNS(SVG, 'path');
  s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true'); p.setAttribute('d', I[n]); s.appendChild(p); return s;
}
export interface OverlayOptions {
  tv: boolean; plane: boolean /* video lives under the page (AVPlay) */;
  onProgress(r: PlayResult): void;
  external?(): Promise<{ id: string; name: string }[]>; onExternal?(id: string, index: number, position: number): void;
  /** the platform's request function: chapters (ffprobe) and loading statistics are read from TorrServer through it */
  http?(r: HttpRequest): Promise<HttpResponse>;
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
    let seekTo = -1, seekFrom = 0, seekTimer = 0, hideTimer = 0, subTimer = 0, saveAt = 0, nextTimer = 0, nextLeft = 0, nextOff = false;
    // lastPos is the resume point: refreshed while playback is healthy and never read back from a failed engine.
    let aspect = '', speed = 1, buffering: number | null = -1, subsOn = false, lastPos = 0, lastDur = 0;
    let chapters: Chapters = { list: [], real: false }, chapRaw: Chapter[] | null = null, chapDur = 0, hovering = false;
    // loading statistics of a TorrServer stream: asked every 2 s, only while the controls or the panel are on screen
    let statSrc: ReturnType<typeof statsSource> | null = null, stats: Stats | null = null, statBusy = false, statAt = 0, statPanel = false, segKey = '';
    let partMode = false; // remote: Up on the progress bar makes left/right go by parts, Down returns to ±10 s
    const hold = holdTracker();

    const engine = mk(root);
    const subs = el('div', 'subs'); root.appendChild(subs);
    const ui = el('div', 'ui'); root.appendChild(ui);
    const top = el('div', 'top'), ttl = el('div', 'ttl'), t1 = el('div', 't1'), t2 = el('div', 't2'), wall = el('div', 'clock');
    ttl.appendChild(t1); ttl.appendChild(t2);
    const bot = el('div', 'bot hit'), bar = el('div', 'bar'), track = el('i'), buf = el('i', 'buf'), segs = el('div', 'segs'), fill = el('i', 'fill'), marks = el('div', 'marks'), knob = el('b'), tip = el('div', 'tip');
    [track, buf, segs, fill, marks, knob, tip].forEach((x) => bar.appendChild(x));
    bar.setAttribute('role', 'slider'); bar.setAttribute('aria-label', 'Перемотка');
    const times = el('div', 'times'), cur = el('span'), ends = el('span', 'ends'), total = el('span'); [cur, ends, total].forEach((x) => times.appendChild(x));
    const btns = el('div', 'btns'), sline = el('div', 'sline');
    bot.appendChild(bar); bot.appendChild(times); bot.appendChild(sline); bot.appendChild(btns);
    const spanel = el('div', 'spanel'), mid = el('div', 'mid'), menu = el('div', 'menu'), err = el('div', 'err'), next = el('div', 'next hit');
    [spanel, mid, next, menu, err].forEach((x) => root.appendChild(x));

    const btn = (ic: string, label: string, fn: () => void, text = false) => {
      const b = el('button'); b.type = 'button'; b.tabIndex = -1; b.appendChild(icon(ic)); if (text) b.appendChild(el('span', '', label));
      b.title = label; b.setAttribute('aria-label', label); b.onclick = (e) => { e.stopPropagation(); fn(); poke(); }; return b;
    };
    const bBack = btn('back', 'Назад', () => finish(false)); bBack.classList.add('hit');
    if (!o.tv) top.appendChild(bBack);
    top.appendChild(ttl); top.appendChild(wall); ui.appendChild(top); ui.appendChild(bot);
    const bPrev = btn('prev', 'Предыдущая', () => go(-1)), bRew = btn('rew', '10 секунд назад', () => jump(-10)), bPlay = btn('pause', 'Пауза', () => toggle()),
      bFwd = btn('fwd', '10 секунд вперёд', () => jump(10)), bNext = btn('next', 'Следующая', () => go(1)),
      bCprev = btn('cprev', 'Предыдущая часть', () => part(-1)), bCnext = btn('cnext', 'Следующая часть', () => part(1)), bParts = btn('parts', 'Части', () => openMenu('parts'), true),
      bAudio = btn('audio', 'Озвучка', () => openMenu('audio'), true), bSubs = btn('subs', 'Субтитры', () => openMenu('text'), true),
      bAspect = btn('aspect', 'Формат', () => openMenu('aspect'), true), bSpeed = btn('speed', 'Скорость', () => openMenu('speed'), true),
      bExt = btn('ext', 'Другой плеер', () => openMenu('ext'), true), bStats = btn('stats', 'Статистика', () => setPanel(!statPanel), true), bFull = btn('full', 'Во весь экран', () => engine.fullscreen && engine.fullscreen());
    [bPrev, bCprev, bRew, bPlay, bFwd, bCnext, bNext].forEach((b) => btns.appendChild(b)); btns.appendChild(el('div', 'sp'));
    [bParts, bAudio, bSubs, bAspect, bSpeed, bStats, bExt, bFull].forEach((b) => btns.appendChild(b));
    bStats.hidden = true;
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
    const hide = () => { root.classList.remove('show'); root.classList.add('idle'); setPartMode(false); if (!menu.classList.contains('on')) setFocus(bar); };
    function setPartMode(v: boolean) { if (partMode === v) return; partMode = v; bar.classList.toggle('pm', v); if (ready) paint(); }

    // ---- painting ----
    const it = () => items[index];
    const live = () => !!it().live;
    const playPos = () => (ready ? engine.position() : it().startAt || 0);
    const pos = () => (seekTo >= 0 ? seekTo : playPos());
    const dur = () => (ready ? engine.duration() : 0);
    const pct = (t: number, d: number) => (d > 0 ? Math.max(0, Math.min(1, t / d)) * 100 : 0);
    /** Real chapters when known, else ten equal parts of the current length. */
    function parts() {
      const d = dur();
      if (d > 0 && Math.abs(chapDur - d) > 1) { chapters = resolveChapters(chapRaw, d); chapDur = d; paintMarks(); }
      return chapters.list;
    }
    const partName = (t: number) => { const l = parts(), i = chapterAt(l, t); return i >= 0 ? l[i].title : ''; };
    function paintMarks() {
      marks.textContent = ''; marks.className = 'marks' + (chapters.real ? '' : ' eq');
      const d = dur(); if (!(d > 0) || live()) return;
      chapters.list.forEach((c, i) => { if (i > 0) { const m = el('s'); m.style.left = pct(c.start, d) + '%'; marks.appendChild(m); } });
    }
    function paint() {
      parts(); // fills in the equal parts once the length is known
      const p = pos(), d = dur(), f = pct(p, d);
      fill.style.width = (seekTo >= 0 ? pct(playPos(), d) : f) + '%'; knob.style.left = f + '%';
      buf.style.width = d > 0 && engine.buffered ? Math.min(100, (engine.buffered() / d) * 100) + '%' : '0';
      bar.classList.toggle('live', live() || d <= 0); bar.classList.toggle('seek', seekTo >= 0);
      const ch = chapters.real ? partName(p) : '';
      cur.textContent = live() ? 'Прямой эфир' : clock(p) + (ch ? '  ·  ' + ch : '');
      ends.textContent = live() ? '' : endLine(p, d, speed, Date.now());
      total.textContent = live() || d <= 0 ? '' : '−' + clock(d - p) + '  /  ' + clock(d);
      if (seekTo >= 0 && d > 0) { const n = partName(p); tip.textContent = clock(p) + (n ? '  ·  ' + n : ''); tip.style.left = f + '%'; tip.classList.add('on'); }
      else if (partMode && d > 0 && !live()) { tip.textContent = '‹  ' + (partName(p) || 'Части') + '  ›'; tip.style.left = f + '%'; tip.classList.add('on'); }
      else if (!hovering) tip.classList.remove('on');
      wall.textContent = hhmm(Date.now());
    }
    function paintMid() {
      mid.textContent = '';
      if (seekTo >= 0) {
        mid.appendChild(el('div', 'big', clock(seekTo)));
        const delta = Math.round(seekTo - seekFrom); mid.appendChild(el('div', '', (delta >= 0 ? '+' : '−') + clock(Math.abs(delta))));
        const n = partName(seekTo), e = endLine(seekTo, dur(), speed, Date.now());
        if (n) mid.appendChild(el('div', 'part', n));
        if (e) mid.appendChild(el('div', 'end', e));
      } else if (buffering !== null && !failed) {
        mid.appendChild(el('div', 'ring')); mid.appendChild(el('div', '', buffering >= 0 ? 'Загрузка ' + Math.round(buffering) + ' %' : 'Загрузка…'));
        if (stats) mid.appendChild(el('div', 'end', statsLine(stats)));
      }
      mid.classList.toggle('on', !!mid.firstChild);
    }
    function paintBtns() {
      const p = playing || (!ready && wantPlay);
      bPlay.replaceChild(icon(p ? 'pause' : 'play'), bPlay.firstChild!); bPlay.title = p ? 'Пауза' : 'Смотреть'; bPlay.setAttribute('aria-label', bPlay.title);
      bPrev.hidden = index === 0; bNext.hidden = index >= items.length - 1; bRew.hidden = bFwd.hidden = live();
      bCprev.hidden = bCnext.hidden = bParts.hidden = live() || !ready || !parts().length;
      const pl = chapters.real ? 'Главы' : 'Части'; (bParts.lastChild as HTMLElement).textContent = pl; bParts.title = pl; bParts.setAttribute('aria-label', pl);
      const t = ready ? engine.tracks() : { audio: [], text: [] };
      bAudio.hidden = t.audio.length < 2; bSubs.hidden = !t.text.length; bAspect.hidden = !engine.aspects().length;
      if (engine.speeds) bSpeed.hidden = live();
      if (focus instanceof HTMLButtonElement && focus.hidden) setFocus(bPlay);
    }

    // ---- loading statistics ----
    const segEls = (box: HTMLElement, l: Seg[]) => {
      box.textContent = '';
      l.forEach((x) => { const u = el('u'); u.style.left = x[0] * 100 + '%'; u.style.width = (x[1] - x[0]) * 100 + '%'; box.appendChild(u); });
    };
    function paintStats() {
      const d = dur(), l = stats && d > 0 && !live() ? stats.segs : [];
      const key = l.map((x) => x[0].toFixed(4) + '-' + x[1].toFixed(4)).join(',');
      if (key !== segKey) { segKey = key; segEls(segs, l); }
      sline.textContent = stats ? statsLine(stats) : '';
      bStats.hidden = !statSrc;
      if (focus === bStats && bStats.hidden) setFocus(bPlay);
      if (!statSrc && statPanel) setPanel(false);
      if (!statPanel) return;
      spanel.textContent = '';
      spanel.appendChild(el('h3', '', 'Загрузка торрента'));
      if (!stats) { spanel.appendChild(el('p', '', 'Собираем данные…')); return; }
      statsRows(stats).forEach((r) => { const row = el('div', 'srow'); row.appendChild(el('span', '', r[0])); row.appendChild(el('b', '', r[1])); spanel.appendChild(row); });
      if (l.length || (stats.pieces && d > 0)) {
        const strip = el('div', 'sstrip'), pp = el('b'); segEls(strip, l);
        pp.style.left = pct(pos(), d) + '%'; strip.appendChild(pp);
        spanel.appendChild(el('div', 'scap', 'Что уже в кэше (по длине файла)')); spanel.appendChild(strip);
      }
    }
    function setPanel(v: boolean) {
      if (v && !statSrc) { flash('Статистика есть только у торрентов'); return; }
      statPanel = v; spanel.classList.toggle('on', v); bStats.classList.toggle('sel', v);
      if (v && !statBusy && Date.now() - statAt > 1500) pollStats();
      paintStats();
    }
    function pollStats() {
      const src = statSrc; if (!src) return;
      statBusy = true; statAt = Date.now();
      src.next().then((s) => {
        if (src !== statSrc || closed) return;
        statBusy = false;
        if (s === false) { statSrc = null; stats = null; } else if (s) stats = s;
        paintStats(); if (buffering !== null && seekTo < 0) paintMid();
      }, () => { if (src === statSrc) statBusy = false; });
    }

    // ---- actions ----
    /** Reads the engine only while it is healthy: after an error AVPlay reports 0 or the old start point. */
    const readPos = () => {
      if (!ready || failed || closed || seekTo >= 0) return;
      const p = engine.position(), d = engine.duration();
      if (p > 0 && isFinite(p)) lastPos = p;
      if (d > 0 && isFinite(d)) lastDur = d;
    };
    const snap = (ended: boolean): PlayResult => {
      readPos();
      return { position: ended && lastDur ? lastDur : lastPos, duration: lastDur, ended, index };
    };
    const report = (ended = false) => { if (!live() && lastDur + engine.duration() > 0) o.onProgress(snap(ended)); };
    const toggle = (v = !(playing || (!ready && wantPlay))) => { wantPlay = v; if (ready) { if (v) engine.play(); else { engine.pause(); report(); } } paintBtns(); poke(); };
    const canSeek = () => ready && !live() && engine.duration() > 0 && !failed;
    /** Starts or moves the preview; nothing is sent to the engine until the input stops. */
    function preview(t: number) {
      if (seekTo < 0) { readPos(); seekFrom = playPos(); }
      seekTo = clampSeek(t, engine.duration());
    }
    function jump(by: number) { if (!canSeek()) return; preview(pos() + by); commitSoon(); }
    /** Arrow or rewind key: holding it makes the steps grow. */
    function arrow(dir: number, base: number) { if (!canSeek()) return; jump(dir * seekStep(hold.press(dir, Date.now()), base)); }
    function seekNow(t: number) { clearTimeout(seekTimer); seekTo = -1; hold.reset(); lastPos = t; engine.seek(t); nextOff = false; paint(); paintMid(); }
    function commitSoon(ms = 650) {
      paint(); paintMid(); poke(); clearTimeout(seekTimer);
      seekTimer = window.setTimeout(() => { if (seekTo >= 0) seekNow(seekTo); }, ms);
    }
    function cancelSeek() { clearTimeout(seekTimer); seekTo = -1; hold.reset(); paintMid(); paint(); }
    function part(dir: number) {
      if (!canSeek()) return;
      const t = chapterJump(parts(), pos(), dir);
      if (t < 0) { flash(dir > 0 ? 'Это последняя часть' : 'Начало'); return; }
      preview(t); commitSoon(700);
    }
    function digit(n: number) {
      if (!canSeek()) return;
      const t = digitTarget(n, engine.duration()); if (t < 0) return;
      preview(t); commitSoon(700);
    }
    function go(d: number) { const n = index + d; if (n < 0 || n >= items.length) return; report(); load(n, items[n].startAt); }
    function finish(ended: boolean, external?: string) {
      if (closed) return;
      const r = snap(ended) as OverlayResult; closed = true; open = false;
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
      // A dropped torrent stream can look like the end of the file: keep the place instead of marking it watched.
      if (prematureEnd(lastPos, lastDur)) return fail('Видео оборвалось на ' + clock(lastPos) + ' из ' + clock(lastDur) + '. Место сохранено: «Повторить» продолжит с него.');
      report(true);
      if (index < items.length - 1) load(index + 1, items[index + 1].startAt); else finish(true);
    }
    function fail(msg: string, unsupported = false) {
      if (closed) return;
      // lastPos holds the last healthy reading (tick, every 0.5 s). The engine is not asked now: after an error it reports 0 or the old start point.
      failed = true; playing = false; buffering = null; seekTo = -1; clearTimeout(seekTimer); paintMid(); err.textContent = '';
      if (lastDur > 0 && !live()) o.onProgress({ position: lastPos, duration: lastDur, ended: false, index });
      const box = el('div'); box.appendChild(el('h2', '', unsupported ? 'Этот формат здесь не воспроизводится' : 'Не получилось воспроизвести')); box.appendChild(el('p', '', msg));
      const b = (t: string, fn: () => void) => { const x = el('button', '', t); x.type = 'button'; x.tabIndex = -1; x.onclick = fn; box.appendChild(x); return x; };
      const list: HTMLButtonElement[] = exts.map((x) => b('Открыть в ' + x.name, () => finish(false, x.id)));
      if (!unsupported || !list.length) list.push(b('Повторить', () => load(index, lastPos || it().startAt)));
      if (index < items.length - 1) list.push(b('Следующая', () => { report(); load(index + 1, items[index + 1].startAt); }));
      list.push(b('Закрыть', () => finish(false))); // the message was shown here, so the result carries no error
      if (lastPos > 0 && !live()) box.insertBefore(el('p', 'kept', 'Остановились на ' + clock(lastPos) + ' — это место сохранено.'), box.childNodes[2] || null);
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

    function openMenu(kind: 'audio' | 'text' | 'aspect' | 'speed' | 'ext' | 'parts') {
      menu.textContent = ''; const T = { audio: 'Озвучка', text: 'Субтитры', aspect: 'Формат кадра', speed: 'Скорость', ext: 'Открыть в другом плеере', parts: chapters.real ? 'Главы' : 'Части' };
      menu.appendChild(el('h3', '', T[kind])); let sel: HTMLElement | null = null;
      const add = (label: string, on: boolean, fn: () => void) => { const b = el('button', on ? 'sel' : '', label); b.type = 'button'; b.tabIndex = -1; b.onclick = (e) => { e.stopPropagation(); fn(); closeMenu(); poke(); }; menu.appendChild(b); if (on) sel = b; };
      if (kind === 'audio') engine.tracks().audio.forEach((t) => add(t.label, t.active, () => { engine.selectAudio(t.id); }));
      if (kind === 'text') { add('Выключены', !subsOn, () => { subsOn = false; engine.selectText(null); subs.textContent = ''; }); engine.tracks().text.forEach((t) => add(t.label, subsOn && t.active, () => { subsOn = true; engine.selectText(t.id); })); }
      if (kind === 'aspect') engine.aspects().forEach((a, i) => add(a.label, aspect ? a.id === aspect : i === 0, () => { aspect = a.id; engine.setAspect(a.id); }));
      if (kind === 'speed' && engine.speeds) engine.speeds().forEach((v) => add(v === 1 ? 'Обычная' : v + '×', v === speed, () => { speed = v; engine.setSpeed!(v); }));
      if (kind === 'ext') exts.forEach((x) => add(x.name, false, () => finish(false, x.id)));
      if (kind === 'parts') { const l = parts(), now = chapterAt(l, pos()); l.forEach((c, i) => add(clock(c.start) + '   ' + c.title, i === now, () => { if (canSeek()) { if (seekTo < 0) seekFrom = playPos(); seekNow(clampSeek(c.start, engine.duration())); } })); }
      menu.classList.add('on'); const l = listIn(menu); if (l.length) setFocus(sel || l[0]);
    }
    function closeMenu() { if (!menu.classList.contains('on')) return; menu.classList.remove('on'); setFocus(bPlay); }

    // ---- loading ----
    let gen = 0;
    function load(i: number, at?: number) {
      const g = ++gen;
      try { engine.close(); } catch { /* nothing open */ }
      clearTimeout(seekTimer); clearTimeout(subTimer); hold.reset();
      setPartMode(false);
      index = i; ready = false; playing = false; failed = false; wantPlay = true; seekTo = -1; buffering = -1; subsOn = false; nextOff = false; lastPos = at || 0; lastDur = 0;
      subs.textContent = ''; err.classList.remove('on'); next.classList.remove('on'); setFocus(bar);
      const x = it(); t1.textContent = x.title; t2.textContent = x.subtitle || ''; t2.style.display = x.subtitle ? '' : 'none';
      paint(); paintMid(); paintBtns(); poke();
      const on = <A extends unknown[]>(fn: (...a: A) => void) => (...a: A) => { if (g === gen && !closed) fn(...a); };
      chapters = { list: [], real: false }; chapRaw = null; chapDur = 0; paintMarks();
      const target = o.http ? tsTarget(x) : null;
      statSrc = target ? statsSource(o.http!, target) : null; stats = null; statBusy = false; statAt = 0; paintStats();
      const ask = () => {
        if (x.live || !o.http) return;
        // ffprobe makes TorrServer read the file header; a few seconds after start the pieces are already there.
        loadChapters(o.http, x, engine.duration()).then(on((l: Chapter[]) => {
          if (!l.length) return;
          chapRaw = l; chapDur = 0; parts(); paint(); paintBtns();
        }));
      };
      engine.open({ ...x, startAt: at }, {
        ready: on(() => { ready = true; if (aspect) engine.setAspect(aspect); if (speed !== 1 && engine.setSpeed) engine.setSpeed(speed); if (!wantPlay) engine.pause(); readPos(); paint(); paintBtns(); ask(); }),
        tracks: on(() => paintBtns()),
        playing: on((v: boolean) => { playing = v; paintBtns(); if (v) poke(); else root.classList.add('show'); }),
        buffering: on((p: number | null) => { buffering = p; paintMid(); }),
        ended: on(ended), error: on(fail),
        subtitle: on((text: string, ms: number) => { clearTimeout(subTimer); subs.textContent = subsOn ? text : ''; if (text && ms > 0) subTimer = window.setTimeout(() => { subs.textContent = ''; }, ms); }),
      });
    }
    const tick = window.setInterval(() => {
      if (closed || failed) return;
      if (playing) readPos();
      if (shown()) paint();
      if (statSrc && !statBusy && (shown() || statPanel) && Date.now() - statAt >= 2000) pollStats();
      if (!ready || live()) return;
      const now = Date.now();
      if (playing && now - saveAt > 10000) { saveAt = now; report(); }
      const d = engine.duration(), left = Math.ceil(d - engine.position());
      if (playing && d > 300 && index < items.length - 1 && !nextOff && left <= 20 && left > 0) askNext(left); else if (next.classList.contains('on') && left > 20) next.classList.remove('on');
    }, 500);

    // ---- input ----
    const swallow = (e: Event) => { e.stopImmediatePropagation(); };
    function onKey(e: KeyboardEvent) {
      const k = e.keyCode;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      e.stopImmediatePropagation();
      const stop = () => e.preventDefault();
      if (k === 10009 || k === 27 || k === 8 || k === 461) {
        stop(); if (e.repeat) return;
        if (menu.classList.contains('on')) closeMenu(); else if (failed) finish(false); else if (seekTo >= 0) cancelSeek(); else if (next.classList.contains('on')) hideNext(); else if (statPanel) setPanel(false); else if (o.tv && shown() && playing) hide(); else finish(false);
        return;
      }
      if (k === 413 || k === 178) { stop(); finish(false); return; }
      const dx = k === 37 ? -1 : k === 39 ? 1 : 0, dy = k === 38 ? -1 : k === 40 ? 1 : 0;
      if (failed || menu.classList.contains('on')) {
        const l = listIn(failed ? err : menu), i = l.indexOf(focus as HTMLButtonElement);
        if (dx || dy) { stop(); if (!(menu.classList.contains('on') && dx)) setFocus(l[Math.max(0, Math.min(l.length - 1, i + (dx || dy)))] || focus); } else if (k === 13 || k === 32) { stop(); if (!e.repeat) focus.click(); }
        return;
      }
      // Track keys switch episodes in a playlist; a single film has nothing to switch, so they move between parts.
      const step = (d: number) => (items.length > 1 ? go(d) : part(d));
      const media: Record<number, () => void> = {
        415: () => toggle(true), 19: () => toggle(false), 10252: () => toggle(), 179: () => toggle(), 412: () => arrow(-1, 30), 417: () => arrow(1, 30),
        10232: () => step(-1), 10233: () => step(1), 427: () => go(1), 428: () => go(-1) /* channel up, down */, 177: () => step(-1), 176: () => step(1), 33: () => go(-1), 34: () => go(1),
      };
      if (media[k]) { stop(); media[k](); return; }
      if (STATS_KEYS.indexOf(k) >= 0 || (!o.tv && !e.shiftKey && (e.code === 'KeyI' || e.key === 'i'))) { stop(); if (!e.repeat) setPanel(!statPanel); return; }
      const dg = digitOf(k, e.key);
      if (dg >= 0 && !e.shiftKey) { stop(); if (!e.repeat) { digit(dg); poke(); } return; }
      if (!o.tv) {
        const kb: Record<string, () => void> = {
          ' ': () => toggle(), k: () => toggle(), j: () => arrow(-1, 30), l: () => arrow(1, 30), n: () => go(1), p: () => go(-1), '[': () => part(-1), ']': () => part(1),
          f: () => engine.fullscreen && engine.fullscreen(), m: () => { if (engine.mute) engine.mute(!engine.mute()); }, a: () => !bAudio.hidden && openMenu('audio'), c: () => !bSubs.hidden && openMenu('text'),
          '<': () => bumpSpeed(-1), '>': () => bumpSpeed(1),
        };
        const code: Record<string, string> = { KeyK: 'k', KeyJ: 'j', KeyL: 'l', KeyN: 'n', KeyP: 'p', KeyF: 'f', KeyM: 'm', KeyA: 'a', KeyC: 'c', BracketLeft: '[', BracketRight: ']' }; // same keys on the Russian layout
        const f = kb[code[e.code] || e.key]; if (f) { stop(); f(); poke(); return; }
        if (dx) { stop(); if (e.shiftKey) { if (!e.repeat) part(dx); } else arrow(dx, 10); return; }
        if (dy && engine.volume) { stop(); const v = Math.max(0, Math.min(1, engine.volume() - dy * 0.05)); engine.volume(v); flash('Громкость ' + Math.round(v * 100) + ' %'); return; }
        if (k === 13) { stop(); if (seekTo >= 0) seekNow(seekTo); else toggle(); }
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
      if (focus === bar) {
        if (dx) { if (live()) { if (!e.repeat) go(dx); } else if (partMode) { if (!e.repeat) part(dx); } else arrow(dx, 10); return; }
        if (k === 13) { if (!e.repeat) { if (seekTo >= 0) seekNow(seekTo); else toggle(); } return; }
        if (!wasShown) return;
        if (dy > 0) { if (partMode) setPartMode(false); else setFocus(bPlay); }
        else if (next.classList.contains('on')) setFocus(listIn(next)[0]);
        else if (canSeek()) { setPartMode(true); flash('По частям: ← →'); }
        return;
      }
      const l = listIn(btns), i = l.indexOf(focus as HTMLButtonElement);
      setPartMode(false);
      if (dx) setFocus(l[Math.max(0, Math.min(l.length - 1, i + dx))] || bPlay); else if (dy < 0) setFocus(bar); else if (k === 13 && !e.repeat) focus.click();
    }
    let flashT = 0;
    const flash = (t: string) => { mid.textContent = ''; mid.appendChild(el('div', 'big', t)); mid.classList.add('on'); clearTimeout(flashT); flashT = window.setTimeout(() => !closed && paintMid(), 800); };
    const bumpSpeed = (d: number) => { if (!engine.speeds) return; const s = engine.speeds(), v = s[Math.max(0, Math.min(s.length - 1, s.indexOf(speed) + d))]; speed = v; engine.setSpeed!(v); flash(v + '×'); };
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
      /** A click on a part mark (within a few pixels) goes exactly to the start of that part. */
      const snapMark = (x: number) => {
        const r = bar.getBoundingClientRect(), d = engine.duration(), l = parts();
        for (let i = 1; i < l.length; i++) if (Math.abs(r.left + (l[i].start / d) * r.width - x) <= 7) return l[i].start;
        return at(x);
      };
      bar.addEventListener('mousedown', (e) => { if (!canSeek()) return; drag = true; clearTimeout(seekTimer); preview(snapMark(e.clientX)); paint(); paintMid(); e.preventDefault(); });
      root.addEventListener('mousemove', (e) => { if (drag) { seekTo = clampSeek(at(e.clientX), engine.duration()); paint(); paintMid(); } });
      // Hover: the time and the part under the pointer, before any click.
      bar.addEventListener('mousemove', (e) => {
        if (drag || !canSeek()) return;
        const t = at(e.clientX), n = partName(t); hovering = true;
        tip.textContent = clock(t) + (n ? '  ·  ' + n : ''); tip.style.left = pct(t, engine.duration()) + '%'; tip.classList.add('on');
      });
      bar.addEventListener('mouseleave', () => { hovering = false; if (seekTo < 0) tip.classList.remove('on'); });
      const up = () => { if (drag) { drag = false; commitSoon(200); } };
      root.addEventListener('mouseup', up); root.addEventListener('mouseleave', up);
      const tm = (e: TouchEvent) => { if (!canSeek() || !e.touches.length) return; clearTimeout(seekTimer); preview(at(e.touches[0].clientX)); paint(); paintMid(); poke(); };
      bar.addEventListener('touchstart', tm, { passive: true } as AddEventListenerOptions); bar.addEventListener('touchmove', tm, { passive: true } as AddEventListenerOptions);
      bar.addEventListener('touchend', () => { if (seekTo >= 0) commitSoon(350); });
    }
    if (prevFocus && prevFocus.blur) prevFocus.blur();
    load(start, items[start].startAt);
  });
}
