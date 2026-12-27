import type { Platform, PlayItem, PlayResult } from '../core/types';
import { abortError, netError } from './util';
import { playInternal } from './web';

let token = '';
const readToken = () => { const m = document.querySelector('meta[name="homebox-token"]'); return m ? m.getAttribute('content') || '' : ''; };
export const isMac = () => !!readToken();

async function api<T>(path: string, body?: unknown, signal?: AbortSignal, again = true): Promise<T> {
  let x: Response;
  try { x = await fetch('/api/' + path, { method: 'POST', headers: { 'X-HomeBox-Token': token, 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}), signal }); }
  catch (e) { if (signal && signal.aborted) throw abortError(); throw new Error('Приложение «Хоум Бокс Лампа» остановлено. Закройте это окно и запустите его снова.'); }
  if (x.status === 401 && again) { // the app was restarted while this window stayed open
    const m = /name="homebox-token" content="([\w-]+)"/.exec(await (await fetch('/', { cache: 'no-store' })).text());
    if (m && m[1] !== token) { token = m[1]; return api(path, body, signal, false); }
  }
  const j = await x.json().catch(() => ({}));
  if (!x.ok) throw new Error(j.error || 'Ошибка приложения (' + x.status + ')');
  return j as T;
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
interface NetResult { status: number; headers: Record<string, string>; text: string; finalUrl: string; netError?: string }
interface Line { id: number; res?: NetResult; error?: string }
/** The open stream of this window: answers to all its requests arrive here, because a browser allows only 6 connections to one address. */
let link: { win: string; wait: Map<number, (l: Line | null) => void> } | null = null, seq = 0;
/** The stream also tells the app that a window exists; when the last one is gone the app quits. */
async function presence() {
  for (;;) {
    const win = Math.random().toString(36).slice(2) + Date.now().toString(36), wait = new Map<number, (l: Line | null) => void>();
    try {
      const x = await fetch('/api/alive', { method: 'POST', headers: { 'X-HomeBox-Token': token, 'Content-Type': 'application/json' }, body: JSON.stringify({ win }) });
      if (x.status === 401) await api('info');
      else if (x.body) {
        const r = x.body.getReader(), dec = new TextDecoder(); let part: string[] = [];
        for (;;) {
          const c = await r.read(); if (c.done) break;
          link = link && link.win === win ? link : { win, wait }; // the first bytes prove that the app knows this window
          const rows = dec.decode(c.value, { stream: true }).split('\n');
          for (let i = 0; i < rows.length; i++) {
            part.push(rows[i]); if (i === rows.length - 1) break;
            const s = part.join(''); part = []; if (!s) continue;
            const l = JSON.parse(s) as Line, f = wait.get(l.id); if (f) { wait.delete(l.id); f(l); }
          }
        }
      }
    } catch { /* app is restarting or gone */ }
    link = null; wait.forEach((f) => f(null));
    await sleep(1500);
  }
}
function request(q: { url: string; method: string; headers: Record<string, string>; body: string; timeoutMs: number }, signal?: AbortSignal): Promise<NetResult> {
  const l = link;
  if (!l) return api<NetResult>('http', q, signal); // the stream is not open yet
  return new Promise((ok, no) => {
    const id = ++seq;
    const end = () => { l.wait.delete(id); if (signal) signal.removeEventListener('abort', stop); };
    const stop = () => { end(); no(abortError()); api('http/cancel', { win: l.win, id }).catch(() => {}); };
    l.wait.set(id, (r) => { end(); if (r && r.res) ok(r.res); else no(r ? new Error(r.error || 'Ошибка приложения') : netError(false, q.url)); });
    if (signal) signal.addEventListener('abort', stop);
    api('http/start', { win: l.win, id, ...q }).catch((e) => { if (l.wait.has(id)) { end(); no(e); } });
  });
}
/** Browser storage belongs to an address, so on a spare port the saved library looks empty. Say why. */
function portNotice() {
  const n = document.createElement('div'); n.setAttribute('role', 'status');
  n.setAttribute('style', 'position:fixed;left:50%;bottom:20px;transform:translateX(-50%);z-index:99999;max-width:560px;padding:14px 18px;border-radius:12px;background:#241832;color:#fff;font-size:15px;line-height:1.4;box-shadow:0 8px 30px rgba(0,0,0,.5);cursor:pointer');
  n.textContent = 'Обычный порт приложения (48620) занят другой программой, поэтому настройки и история сейчас не видны. Они не удалены: закройте ту программу и запустите приложение снова.';
  n.onclick = () => { if (n.parentNode) n.parentNode.removeChild(n); };
  document.body.appendChild(n);
}
/** Covers the page while a separate player is open; the way back works even if that player never reports its end. */
function waiting(name: string) {
  const d = document.createElement('div'), t = document.createElement('p'), b = document.createElement('button'); let left = false;
  d.setAttribute('role', 'dialog'); d.setAttribute('style', 'position:fixed;top:0;left:0;right:0;bottom:0;z-index:99998;display:flex;flex-direction:column;align-items:center;justify-content:center;background:rgba(10,10,11,.93);color:#f4f1ea;font-size:20px;text-align:center');
  t.textContent = 'Видео открыто в ' + name + '. Закройте плеер, чтобы вернуться.';
  b.textContent = 'Вернуться сейчас'; b.setAttribute('style', 'font:inherit;font-size:16px;margin-top:12px;padding:12px 22px;border:0;border-radius:10px;background:#ffb648;color:#1c1305;cursor:pointer');
  const go = () => { left = true; }; b.onclick = go;
  const key = (e: KeyboardEvent) => { e.stopImmediatePropagation(); if (e.key === 'Escape' || e.key === 'Enter') { e.preventDefault(); go(); } };
  window.addEventListener('keydown', key, true); d.appendChild(t); d.appendChild(b); document.body.appendChild(d);
  return { left: () => left, close: () => { window.removeEventListener('keydown', key, true); if (d.parentNode) d.parentNode.removeChild(d); } };
}
interface PlayState { position: number; duration: number; ended: boolean; closed: boolean; error?: string; index: number; tracked: boolean }

export function macPlatform(): Platform {
  token = readToken(); presence();
  api<{ fallbackPort: boolean }>('info').then((r) => { if (r.fallbackPort) portNotice(); }).catch(() => {});
  const names: Record<string, string> = {};
  const list = () => api<{ players: { id: string; name: string }[] }>('players').then((r) => { r.players.forEach((p) => { names[p.id] = p.name; }); return r.players; });
  let busy = false;
  async function external(items: PlayItem[], index: number, player: string, onProgress: (r: PlayResult) => void): Promise<PlayResult> {
    const { id, playlist } = await api<{ id: string; playlist: boolean }>('play', { player, index, items: items.map((i) => ({ url: i.url, title: i.subtitle ? i.title + ' — ' + i.subtitle : i.title, startAt: i.live ? 0 : i.startAt || 0 })) });
    let last: PlayState = { position: items[index].startAt || 0, duration: 0, ended: false, closed: false, index, tracked: false }, sent = -99;
    const panel = waiting(names[player] || 'другом плеере');
    try { for (;;) {
      await sleep(1000);
      if (panel.left()) break;
      const s = await api<PlayState>('play/status', { id });
      const turned = s.index !== last.index;
      if (turned && last.duration > 0) onProgress({ position: last.position, duration: last.duration, ended: last.position > last.duration * 0.95, index: last.index });
      last = s; if (turned) sent = -99;
      if (s.tracked && s.duration > 0 && !items[s.index].live && Math.abs(s.position - sent) >= 10) { sent = s.position; onProgress({ position: s.position, duration: s.duration, ended: false, index: s.index }); }
      if (s.closed) break;
    } } finally { panel.close(); }
    const r: PlayResult = { position: last.position, duration: last.duration, ended: last.ended, index: last.index, error: last.error };
    if (r.duration > 0 && !items[r.index].live) onProgress(r);
    if (r.ended && !playlist && !r.error && r.index < items.length - 1) return external(items, r.index + 1, player, onProgress);
    return r;
  }
  return {
    id: 'mac', deviceName: 'MacBook',
    async http(r) {
      if (r.signal && r.signal.aborted) throw abortError();
      const x = await request({ url: r.url, method: r.method || 'GET', headers: r.headers || {}, body: r.body == null ? '' : r.body, timeoutMs: r.timeoutMs || 15000 }, r.signal);
      if (x.netError) throw netError(x.netError === 'timeout', r.url);
      return x;
    },
    localIps: () => api<{ ips: string[] }>('ips').then((r) => r.ips),
    players: () => list().then((l) => [{ id: 'internal', name: 'Встроенный плеер' }].concat(l)),
    async play(items, index, o) {
      if (busy) throw new Error('Плеер уже открыт');
      busy = true;
      try {
        if (o.player && o.player !== 'internal') return await external(items, index, o.player, o.onProgress);
        // Finished downloads: the page cannot read file://, so the app serves the chosen videos under one-time addresses.
        const files = items.map((x) => x.url).filter((u) => /^file:/i.test(u));
        const urls = files.length ? (await api<{ urls: Record<string, string> }>('local', { files })).urls : {};
        const r = await playInternal(files.length ? items.map((x) => (urls[x.url] ? { ...x, url: urls[x.url] } : x)) : items, index, o.onProgress, list);
        if (!r.external) return r;
        return await external(items.map((x, i) => (i === r.index ? { ...x, startAt: r.position } : x)), r.index, r.external, o.onProgress);
      } finally { busy = false; }
    },
    // file:///… is only revealed in Finder, never executed
    openExternal: (url) => { (/^file:/i.test(url) ? api('reveal', { path: decodeURIComponent(url.replace(/^file:\/\//i, '')) }) : api('open', { url })).catch(() => {}); },
    onBack: () => { /* the UI handles Esc itself */ },
    exit: () => { api('quit').catch(() => {}); window.close(); },
    async hostPairing(payload) {
      const r = await api<{ code: string; expiresAt: number }>('pair/start', { payload });
      return { code: r.code, expiresAt: r.expiresAt, stop: () => { api('pair/stop').catch(() => {}); } };
    },
  };
}
