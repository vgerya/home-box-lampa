import type { HttpRequest, HttpResponse, Platform, PlayItem, PlayResult } from '../core/types';
import { loadChapters, tsTarget } from './player/chapters';
import { statsLine, statsSource } from './player/stats';
import { abortError, netError } from './util';

interface Port { postMessage(s: string): void; onmessage: ((e: { data: string }) => void) | null }
/** The native side injects `HBAndroid` only into the main frame of the bundled origin (WebMessageListener). */
export function androidPlatform(): Platform {
  const port = (window as any).HBAndroid as Port;
  let seq = 0; const wait: Record<number, { ok(v: any): void; no(e: Error): void }> = {};
  let back: (() => boolean) | null = null, progress: ((r: PlayResult) => void) | null = null, playing = false;
  const call = <T>(method: string, args: unknown = {}): Promise<T> => new Promise((ok, no) => { const id = ++seq; wait[id] = { ok, no }; port.postMessage(JSON.stringify({ id, method, args })); });
  port.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.event === 'back') { if (!back || !back()) call('exit'); return; }
    if (m.event === 'progress') { if (progress) progress(m.data); return; }
    const w = wait[m.id]; if (!w) return; delete wait[m.id];
    if (m.error != null) w.no(new Error(m.error)); else w.ok(m.result);
  };
  call('hello'); // gives the native side its reply channel for Back presses
  function http(r: HttpRequest): Promise<HttpResponse> {
    if (r.signal && r.signal.aborted) return Promise.reject(abortError());
    return new Promise<HttpResponse>((ok, no) => {
      const id = seq + 1;
      const abort = () => { delete wait[id]; port.postMessage(JSON.stringify({ id: 0, method: 'cancel', args: { id } })); no(abortError()); };
      const end = () => { if (r.signal) r.signal.removeEventListener('abort', abort); };
      call<HttpResponse>('http', { url: r.url, method: r.method || 'GET', headers: r.headers || {}, body: r.body == null ? null : r.body, timeoutMs: r.timeoutMs || 15000 })
        .then((v) => { end(); ok(v); }, (e) => { end(); no(netError(e.message === 'timeout', r.url)); });
      if (r.signal) r.signal.addEventListener('abort', abort);
    });
  }
  /** The native player draws its own controls; the page only hands it TorrServer chapters of the item being watched. */
  let asked: Record<number, boolean> = {}, run = 0;
  const chapters = (items: PlayItem[], i: number) => {
    const it = items[i]; if (!it || it.live || asked[i]) return;
    asked[i] = true; const r = run;
    loadChapters(http, it).then((l) => { if (l.length && playing && r === run) call('chapters', { index: i, list: l.map((c) => ({ start: c.start, title: c.title })) }).catch(() => {}); });
  };
  /**
   * Loading statistics for the native player. Every 2 s the page asks whether its controls are on screen
   * (a bridge call, no network); only then it reads TorrServer and sends the line and the loaded parts.
   */
  let cur = 0, statTimer = 0;
  const statsLoop = (items: PlayItem[]) => {
    if (!items.some((x) => !!tsTarget(x))) return; // channels and direct files: nothing to ask
    const r = run, srcs: Record<number, ReturnType<typeof statsSource> | false> = {};
    const source = (i: number) => {
      if (srcs[i] === undefined) { const t = items[i] ? tsTarget(items[i]) : null; srcs[i] = t ? statsSource(http, t) : false; }
      return srcs[i];
    };
    const again = () => { if (playing && r === run) statTimer = window.setTimeout(step, 2000); };
    function step() {
      if (!playing || r !== run) return;
      // the answer names the item on screen: progress reports lag behind a switch to the next episode
      call<{ shown: boolean; index: number }>('stats', { index: -1 }).then((a) => {
        const i = a && a.index >= 0 ? a.index : cur, src = source(i);
        if (!a || !a.shown || !src || !playing || r !== run) return again();
        return src.next().then((s) => {
          if (s === false) srcs[i] = false;
          if (!playing || r !== run) return;
          const segs: number[] = [];
          if (s) s.segs.forEach((x) => { segs.push(x[0], x[1]); });
          if (s !== null) call('stats', { index: i, line: s ? statsLine(s) : '', segs }).catch(() => {});
          again();
        });
      }).catch(again);
    }
    clearTimeout(statTimer); statTimer = window.setTimeout(step, 1500);
  };
  const model = /Android [^;)]+;\s*([^;)]+?)(?:\s+Build\/|;|\))/.exec(navigator.userAgent);
  return {
    id: 'android', deviceName: 'Телефон' + (model && model[1].length > 1 ? ' ' + model[1] : ' Android'),
    http,
    localIps: () => call<string[]>('ips'),
    players: () => call('players'),
    play(items, index, o) {
      if (playing) return Promise.reject(new Error('Плеер уже открыт'));
      if (/^file:/i.test(items[index].url)) return Promise.reject(new Error('Android не даёт приложениям читать чужие загрузки. Смотрите эту раздачу через TorrServer.'));
      playing = true; run++; asked = {};
      const internal = (o.player || 'internal') === 'internal';
      cur = index;
      progress = (r) => { cur = r.index; if (internal) chapters(items, r.index); o.onProgress(r); };
      if (internal) { chapters(items, index); statsLoop(items); }
      const list = items.map((i) => ({ url: i.url, title: i.title, subtitle: i.subtitle || '', startAt: i.startAt || 0, live: !!i.live }));
      const end = () => { playing = false; progress = null; clearTimeout(statTimer); };
      return call<PlayResult>('play', { items: list, index, player: o.player || 'internal' }).then((r) => { end(); return r; }, (e) => { end(); throw e; });
    },
    openExternal: (url) => { call('open', { url }).catch(() => {}); },
    onBack: (cb) => { back = cb; },
    exit: () => { call('exit'); },
  };
}
