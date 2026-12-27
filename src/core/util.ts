import type { Card, MediaRef } from './types';

/** Error whose message is meant for the user (Russian, no secrets). */
export class CoreError extends Error {
  code: string;
  constructor(message: string, code = 'error') { super(message); this.name = 'CoreError'; this.code = code; }
}
export function abortError(): CoreError { const e = new CoreError('Отменено', 'aborted'); e.name = 'AbortError'; return e; }
export function throwIfAborted(s?: AbortSignal): void { if (s && s.aborted) throw abortError(); }
export function errorText(e: unknown): string {
  return e instanceof CoreError ? e.message : 'Неожиданная ошибка. Попробуйте ещё раз';
}

export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal && signal.aborted) { reject(abortError()); return; }
    const onAbort = () => { clearTimeout(t); reject(abortError()); };
    const t = setTimeout(() => { if (signal) signal.removeEventListener('abort', onAbort); resolve(); }, ms);
    if (signal) signal.addEventListener('abort', onAbort);
  });
}

export type Settled<T> = { ok: true; value: T } | { ok: false; error: unknown };
export function settle<T>(ps: Promise<T>[]): Promise<Settled<T>[]> {
  return Promise.all(ps.map((p) => p.then(
    (value): Settled<T> => ({ ok: true, value }), (error): Settled<T> => ({ ok: false, error }))));
}

/** Resolves with fallback when p is slower than ms or fails. */
export function within<T, F>(p: Promise<T>, ms: number, fallback: F): Promise<T | F> {
  return new Promise((resolve) => {
    const t = setTimeout(() => resolve(fallback), ms);
    p.then((v) => { clearTimeout(t); resolve(v); }, () => { clearTimeout(t); resolve(fallback); });
  });
}

export function limiter(max: number): <T>(fn: () => Promise<T>) => Promise<T> {
  let active = 0;
  const queue: (() => void)[] = [];
  const next = () => { active--; const f = queue.shift(); if (f) f(); };
  return <T>(fn: () => Promise<T>) => new Promise<T>((resolve, reject) => {
    const run = () => { active++; fn().then((v) => { next(); resolve(v); }, (e) => { next(); reject(e); }); };
    if (active < max) run(); else queue.push(run);
  });
}

/** TTL cache of promises: concurrent callers share one request, failures are not cached. */
export class Cache {
  private map = new Map<string, { at: number; ttl: number; p: Promise<unknown> }>();
  constructor(private max = 300) {}
  get<T>(key: string, ttl: number, load: () => Promise<T>): Promise<T> {
    const hit = this.map.get(key);
    if (hit && Date.now() - hit.at < hit.ttl) return hit.p as Promise<T>;
    const p = load();
    const entry = { at: Date.now(), ttl, p };
    this.map.delete(key);
    this.map.set(key, entry);
    p.catch(() => { if (this.map.get(key) === entry) this.map.delete(key); });
    if (this.map.size > this.max) this.map.delete(this.map.keys().next().value as string);
    return p;
  }
  clear(): void { this.map.clear(); }
}

export function isObj(v: unknown): v is Record<string, unknown> { return typeof v === 'object' && v !== null && !Array.isArray(v); }
export function num(v: unknown): number {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN;
  return isFinite(n) ? n : 0;
}
export function str(v: unknown): string { return typeof v === 'string' ? v : typeof v === 'number' ? String(v) : ''; }
export function arr(v: unknown): any[] { return Array.isArray(v) ? v : []; }

/** JSON with sorted keys: equal data gives an equal string on every device. */
export function stable(v: unknown): string {
  if (Array.isArray(v)) return '[' + v.map((x) => (x === undefined ? 'null' : stable(x))).join(',') + ']';
  if (isObj(v)) {
    return '{' + Object.keys(v).filter((k) => v[k] !== undefined).sort()
      .map((k) => JSON.stringify(k) + ':' + stable(v[k])).join(',') + '}';
  }
  return JSON.stringify(v === undefined ? null : v);
}

export function hashStr(s: string): string {
  let a = 5381, b = 52711;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = (a * 33) ^ c; b = (b * 31) ^ c; }
  return (a >>> 0).toString(36) + (b >>> 0).toString(36);
}

export function base64Utf8(s: string): string {
  const bytes = unescape(encodeURIComponent(s));
  return btoa(bytes);
}

export function form(o: Record<string, string | number | boolean | undefined>): string {
  return Object.keys(o).filter((k) => o[k] !== undefined)
    .map((k) => encodeURIComponent(k) + '=' + encodeURIComponent(String(o[k]))).join('&');
}

const B32 = 'abcdefghijklmnopqrstuvwxyz234567';
export function normHash(h: unknown): string | undefined {
  const s = str(h).trim().toLowerCase();
  if (/^[0-9a-f]{40}$/.test(s)) return s;
  if (/^[a-z2-7]{32}$/.test(s)) {
    let bits = 0, acc = 0, out = '';
    for (let i = 0; i < s.length; i++) {
      acc = (acc << 5) | B32.indexOf(s[i]); bits += 5;
      while (bits >= 4) { bits -= 4; out += ((acc >> bits) & 15).toString(16); acc &= (1 << bits) - 1; }
    }
    return out;
  }
  return undefined;
}
export function magnetHash(link: string): string | undefined {
  const m = /^magnet:.*?xt=urn:btih:([a-z0-9]+)/i.exec(link);
  return m ? normHash(m[1]) : undefined;
}

export function sizeToBytes(v: unknown): number {
  if (typeof v === 'number') return v;
  const m = /([\d.,]+)\s*([kmgtкмгт]?)/i.exec(str(v).replace(/\s(?=\d)/g, ''));
  if (!m) return 0;
  const p: Record<string, number> = { '': 0, k: 1, к: 1, m: 2, м: 2, g: 3, г: 3, t: 4, т: 4 };
  return Math.round(num(m[1].replace(',', '.')) * Math.pow(1024, p[m[2].toLowerCase()] || 0));
}

export interface Endpoint { base: string; user: string; pass: string }
/** Accepts "192.168.1.5", "nas:8090", "http://user:pass@host/x/" and returns a base URL without trailing slash. */
export function endpoint(raw: string, defaultPort: number): Endpoint | null {
  let s = (raw || '').trim();
  if (!s) return null;
  const hadScheme = /^https?:\/\//i.test(s);
  if (!hadScheme) { if (/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) return null; s = 'http://' + s.replace(/^\/+/, ''); }
  let u: URL;
  try { u = new URL(s); } catch { return null; }
  if (!u.hostname) return null;
  // LAN names get the service's default port; a public domain typed without a port is a normal web server
  const local = isIp(u.hostname) || u.hostname === 'localhost' || u.hostname.indexOf('.') < 0 || /\.(local|lan|home|box|internal|localdomain|home\.arpa)$/i.test(u.hostname);
  // "host:80" is an explicit port that URL drops, so look at the source text too
  const explicit = /^https?:\/\/(?:[^/@]*@)?(?:\[[^\]]*\]|[^/:]+):\d+/i.test(s);
  if (!u.port && !explicit && u.protocol === 'http:' && local) u.port = String(defaultPort);
  const dec = (x: string) => { try { return decodeURIComponent(x); } catch { return x; } };
  return {
    base: u.protocol + '//' + u.host + u.pathname.replace(/\/+$/, ''),
    user: dec(u.username), pass: dec(u.password),
  };
}
export function isIp(h: string): boolean { return /^\d{1,3}(\.\d{1,3}){3}$/.test(h); }
export function hostOf(url: string): string { try { return new URL(url).host; } catch { return ''; } }
export function isLoopback(url: string): boolean {
  const e = endpoint(url, 80);
  if (!e) return false;
  const h = new URL(e.base).hostname;
  return h === 'localhost' || h === '[::1]' || /^127\./.test(h) || h === '0.0.0.0';
}

export function normTitle(s: string): string {
  let t = (s || '').toLowerCase();
  // й must survive the removal of diacritics
  t = t.replace(/й/g, '\u0001').replace(/ё/g, 'е').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\u0001/g, 'й');
  t = t.replace(/&/g, ' and ').replace(/['’`ʼ]/g, '');
  // keep letters and digits of any script: drop ASCII and general punctuation only
  t = t.replace(/[\u0000-\u002f\u003a-\u0040\u005b-\u0060\u007b-\u00bf\u2000-\u206f\u3000-\u303f\uff00-\uff0f]+/g, ' ');
  return t.replace(/\s+/g, ' ').trim();
}

export function imdbOf(ref: MediaRef & { imdbId?: string }): string | undefined {
  if (ref.imdbId) return ref.imdbId;
  return ref.id.indexOf('imdb:') === 0 ? ref.id.slice(5) : undefined;
}
/** Only the fields of Card: Details objects must not get into storage. */
export function slimCard(c: Card): Card {
  const out: Card = { type: c.type, id: c.id, title: c.title };
  if (c.originalTitle) out.originalTitle = c.originalTitle;
  if (c.year) out.year = c.year;
  if (c.poster) out.poster = c.poster;
  if (c.backdrop) out.backdrop = c.backdrop;
  if (c.overview) out.overview = c.overview.length > 400 ? c.overview.slice(0, 397) + '…' : c.overview;
  if (c.rating) out.rating = c.rating;
  if (c.imdbId) out.imdbId = c.imdbId;
  return out;
}
export function isoDate(d: Date): string { return d.toISOString().slice(0, 10); }
export function daysAgo(n: number): string { return isoDate(new Date(Date.now() - n * 86400000)); }
