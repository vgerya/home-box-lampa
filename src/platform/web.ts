import type { HttpRequest, HttpResponse, Platform, PlayItem, PlayResult } from '../core/types';
import { html5Engine } from './player/html5';
import { runPlayer } from './player/overlay';
import type { OverlayResult } from './player/overlay';
import { abortError, isHttp, netError, rtcIps } from './util';

export function browserName(): string {
  const u = navigator.userAgent;
  const b = /Edg\//.test(u) ? 'Edge' : /Firefox\//.test(u) ? 'Firefox' : /Chrome\//.test(u) ? 'Chrome' : /Safari\//.test(u) ? 'Safari' : 'Браузер';
  const o = /Android/.test(u) ? 'Android' : /iPhone|iPad/.test(u) ? 'iOS' : /Mac OS/.test(u) ? 'Mac' : /Windows/.test(u) ? 'Windows' : 'Linux';
  return b + ' · ' + o;
}
export async function fetchHttp(r: HttpRequest): Promise<HttpResponse> {
  if (r.signal && r.signal.aborted) throw abortError();
  const c = new AbortController();
  let timedOut = false;
  const t = setTimeout(() => { timedOut = true; c.abort(); }, r.timeoutMs || 15000);
  const stop = () => c.abort();
  if (r.signal) r.signal.addEventListener('abort', stop);
  try {
    const x = await fetch(r.url, { method: r.method || 'GET', headers: r.headers, body: r.body, signal: c.signal });
    const headers: Record<string, string> = {}; x.headers.forEach((v, k) => { headers[k] = v; });
    return { status: x.status, headers, text: await x.text(), finalUrl: x.url };
  } catch (e) {
    if (r.signal && r.signal.aborted) throw abortError();
    throw netError(timedOut, r.url); // here it may also be the browser refusing a cross-site request
  } finally { clearTimeout(t); if (r.signal) r.signal.removeEventListener('abort', stop); }
}
export function playInternal(items: PlayItem[], index: number, onProgress: (r: PlayResult) => void, external?: () => Promise<{ id: string; name: string }[]>, http: (r: HttpRequest) => Promise<HttpResponse> = fetchHttp): Promise<OverlayResult> {
  return runPlayer(html5Engine, items, index, { tv: false, plane: false, onProgress, external, http });
}
export function webPlatform(): Platform {
  return {
    id: 'web', deviceName: browserName(), http: fetchHttp, localIps: rtcIps,
    players: () => Promise.resolve([{ id: 'internal', name: 'Встроенный плеер' }]),
    play: (items, index, o) => playInternal(items, index, o.onProgress),
    openExternal: (u) => { if (isHttp(u)) window.open(u, '_blank', 'noopener'); },
    onBack: () => { /* the browser has no hardware Back; the UI handles Esc itself */ },
    exit: () => window.close(),
  };
}
