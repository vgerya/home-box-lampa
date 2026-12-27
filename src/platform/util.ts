import type { HttpRequest, HttpResponse, PlayItem, PlayResult } from '../core/types';

export function abortError(): Error { const e = new Error('Отменено'); e.name = 'AbortError'; return e; }
/** The core recognises timeouts by this name. */
export function netError(timeout: boolean, url: string): Error {
  const e = new Error((timeout ? 'Нет ответа от ' : 'Нет связи с ') + hostOf(url)); if (timeout) e.name = 'TimeoutError'; return e;
}
export const isHttp = (u: string) => /^https?:\/\//i.test(u);
/** The desktop app marks its page with the system it runs on: "mac" or "windows". */
export const shellOs = () => { const m = typeof document !== 'undefined' ? document.querySelector('meta[name="homebox-os"]') : null; return m ? m.getAttribute('content') || '' : ''; };
/** Separate players worth installing here. IINA exists only for macOS. */
export const playerNames = () => (shellOs() === 'windows' ? 'VLC или mpv' : 'IINA, mpv или VLC');

/** Tizen lifts CORS for packaged apps, but only XHR can read every header there; fetch in Chromium 63 ignores AbortSignal. */
export function xhr(r: HttpRequest, withCredentials: boolean): Promise<HttpResponse> {
  return new Promise((resolve, reject) => {
    const s = r.signal;
    if (s && s.aborted) return reject(abortError());
    const x = new XMLHttpRequest();
    const abort = () => { x.abort(); reject(abortError()); };
    const done = () => { if (s) s.removeEventListener('abort', abort); };
    try { x.open(r.method || 'GET', r.url, true); } catch (e) { return reject(new Error('Неверный адрес: ' + r.url)); }
    x.timeout = r.timeoutMs || 15000;
    x.withCredentials = withCredentials;
    const h = r.headers || {};
    // Forbidden names only make the browser print a warning; skip them.
    Object.keys(h).forEach((k) => { if (!/^(cookie|origin|referer|host|user-agent|content-length|accept-encoding|connection)$/i.test(k)) x.setRequestHeader(k, h[k]); });
    x.onload = () => {
      done();
      const headers: Record<string, string> = {};
      x.getAllResponseHeaders().split(/\r?\n/).forEach((l) => { const i = l.indexOf(':'); if (i > 0) headers[l.slice(0, i).trim().toLowerCase()] = l.slice(i + 1).trim(); });
      resolve({ status: x.status, headers, text: x.responseText, finalUrl: x.responseURL || r.url });
    };
    x.onerror = () => { done(); reject(netError(false, r.url)); };
    x.ontimeout = () => { done(); reject(netError(true, r.url)); };
    if (s) s.addEventListener('abort', abort);
    x.send(r.body == null ? null : r.body);
  });
}
export function hostOf(u: string): string { const m = /^[a-z]+:\/\/(?:[^/@]*@)?([^/?#]+)/i.exec(u); return m ? m[1] : 'сервером'; }

/** WebRTC trick; modern browsers answer with an mDNS name, then the list is just empty. */
export function rtcIps(): Promise<string[]> {
  return new Promise((resolve) => {
    const R = (window as any).RTCPeerConnection || (window as any).webkitRTCPeerConnection;
    if (!R) return resolve([]);
    const out: string[] = [];
    let pc: any;
    const end = () => { try { pc.close(); } catch { /* closed */ } resolve(out); };
    try {
      pc = new R({ iceServers: [] });
      pc.createDataChannel('x');
      pc.onicecandidate = (e: any) => {
        if (!e.candidate) return;
        const m = /(\d{1,3}(?:\.\d{1,3}){3})/.exec(e.candidate.candidate);
        if (m && privateIp(m[1]) && out.indexOf(m[1]) < 0) out.push(m[1]);
      };
      pc.createOffer().then((o: any) => pc.setLocalDescription(o)).catch(() => {});
      setTimeout(end, 1200);
    } catch { resolve([]); }
  });
}
export const privateIp = (ip: string) => /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip);

export const result = (index: number, item?: PlayItem, error?: string): PlayResult => ({ position: (item && item.startAt) || 0, duration: 0, ended: false, index, error });

/** YouTube id from watch/short/embed links. */
export function youtubeId(u: string): string {
  const m = /(?:youtu\.be\/|youtube(?:-nocookie)?\.com\/(?:watch\?(?:.*&)?v=|embed\/|shorts\/))([\w-]{6,})/i.exec(u);
  return m ? m[1] : '';
}
