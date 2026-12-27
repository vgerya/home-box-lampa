import type { HttpResponse, Platform, PlayItem, PlayResult } from '../core/types';
import { abortError, netError } from './util';

interface Port { postMessage(s: string): void; onmessage: ((e: { data: string }) => void) | null }
/** The native side injects `HBAndroid` only into the main frame of the bundled origin (WebMessageListener). */
export function androidPlatform(): Platform {
  const port = (window as any).HBAndroid as Port;
  let seq = 0; const wait: Record<number, { ok(v: any): void; no(e: Error): void }> = {};
  let opened: PlayItem[] = [], back: (() => boolean) | null = null, progress: ((r: PlayResult) => void) | null = null, playing = false;
  const call = <T>(method: string, args: unknown = {}): Promise<T> => new Promise((ok, no) => { const id = ++seq; wait[id] = { ok, no }; port.postMessage(JSON.stringify({ id, method, args })); });
  port.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.event === 'back') { if (!back || !back()) call('exit'); return; }
    if (m.event === 'progress') { if (progress) progress(m.data); return; }
    if (m.event === 'chapters') { // the player already runs and asks for the chapters of this item
      const i = m.data.index as number, items = opened, f = items[i] && items[i].chapters;
      if (f) f().then((l) => (items === opened ? call('chapters', { index: i, list: l.map((c) => ({ title: c.title || '', start: c.start })) }) : null)).catch(() => { /* equal parts stay */ });
      return;
    }
    const w = wait[m.id]; if (!w) return; delete wait[m.id];
    if (m.error != null) w.no(new Error(m.error)); else w.ok(m.result);
  };
  call('hello'); // gives the native side its reply channel for Back presses
  const model = /Android [^;)]+;\s*([^;)]+?)(?:\s+Build\/|;|\))/.exec(navigator.userAgent);
  return {
    id: 'android', deviceName: 'Телефон' + (model && model[1].length > 1 ? ' ' + model[1] : ' Android'),
    http(r) {
      if (r.signal && r.signal.aborted) return Promise.reject(abortError());
      return new Promise<HttpResponse>((ok, no) => {
        const id = seq + 1;
        const abort = () => { delete wait[id]; port.postMessage(JSON.stringify({ id: 0, method: 'cancel', args: { id } })); no(abortError()); };
        const end = () => { if (r.signal) r.signal.removeEventListener('abort', abort); };
        call<HttpResponse>('http', { url: r.url, method: r.method || 'GET', headers: r.headers || {}, body: r.body == null ? null : r.body, timeoutMs: r.timeoutMs || 15000 })
          .then((v) => { end(); ok(v); }, (e) => { end(); no(netError(e.message === 'timeout', r.url)); });
        if (r.signal) r.signal.addEventListener('abort', abort);
      });
    },
    localIps: () => call<string[]>('ips'),
    players: () => call('players'),
    play(items, index, o) {
      if (playing) return Promise.reject(new Error('Плеер уже открыт'));
      if (/^file:/i.test(items[index].url)) return Promise.reject(new Error('Android не даёт приложениям читать чужие загрузки. Смотрите эту раздачу через TorrServer.'));
      playing = true; progress = o.onProgress; opened = items;
      const list = items.map((i) => ({ url: i.url, title: i.title, subtitle: i.subtitle || '', startAt: i.startAt || 0, live: !!i.live, chapters: !!i.chapters }));
      const end = () => { playing = false; progress = null; opened = []; };
      return call<PlayResult>('play', { items: list, index, player: o.player || 'internal' }).then((r) => { end(); return r; }, (e) => { end(); throw e; });
    },
    openExternal: (url) => { call('open', { url }).catch(() => {}); },
    onBack: (cb) => { back = cb; },
    exit: () => { call('exit'); },
  };
}
