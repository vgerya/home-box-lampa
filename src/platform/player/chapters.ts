// Chapters ("parts") of a file: real ones from TorrServer's ffprobe, otherwise ten equal parts.
// Kept apart from core/torrserver.ts: it only needs the stream address the player already has.
import type { HttpRequest, HttpResponse, PlayItem } from '../../core/types';

export interface Chapter { start: number; end: number; title: string }
export interface Chapters { list: Chapter[]; real: boolean /* false = equal parts */ }

const num = (v: unknown): number => { const n = typeof v === 'number' ? v : parseFloat(String(v)); return isFinite(n) ? n : NaN; };
/** "1/1000" → 0.001 */
function timeBase(tb: unknown): number {
  const m = /^\s*(\d+)\s*\/\s*(\d+)\s*$/.exec(String(tb || ''));
  return m && +m[2] ? +m[1] / +m[2] : NaN;
}
function at(c: any, key: 'start' | 'end'): number {
  const t = num(c[key + '_time']);
  if (!isNaN(t)) return t;
  const raw = num(c[key]), tb = timeBase(c.time_base);
  return !isNaN(raw) && !isNaN(tb) ? raw * tb : NaN;
}
/** Real chapter names; skips the "Chapter 01" / "00:00:00.000" placeholders muxers write. */
function name(c: any, i: number): string {
  const tags = c && c.tags ? c.tags : {};
  let t = '';
  for (const k in tags) if (/^title$/i.test(k)) t = String(tags[k] || '').trim();
  if (!t || /^(chapter|глава|часть)?\s*\d+$/i.test(t) || /^\d{1,2}:\d{2}(:\d{2})?([.,]\d+)?$/.test(t)) return 'Глава ' + (i + 1);
  return t;
}

/** ffprobe JSON (`-show_chapters -show_format`) → sorted chapters. Fewer than two usable ones means "no chapters". */
export function parseChapters(json: unknown, duration = 0): Chapter[] {
  let j: any = json;
  if (typeof j === 'string') { try { j = JSON.parse(j); } catch { return []; } }
  if (!j || !Array.isArray(j.chapters)) return [];
  const dur = duration > 0 ? duration : num(j.format && j.format.duration) || 0;
  const raw = (j.chapters as any[]).map((c) => ({ c, s: at(c || {}, 'start'), e: at(c || {}, 'end') }))
    .filter((x) => !isNaN(x.s) && x.s >= 0 && (!dur || x.s < dur - 1))
    .sort((a, b) => a.s - b.s);
  const out: Chapter[] = [];
  raw.forEach((x) => {
    const prev = out[out.length - 1];
    if (prev && x.s - prev.start < 1) return; // duplicates and zero-length entries
    out.push({ start: x.s, end: x.e, title: name(x.c, out.length) });
  });
  for (let i = 0; i < out.length; i++) {
    const nextStart = i + 1 < out.length ? out[i + 1].start : dur || out[i].end;
    out[i].end = nextStart > out[i].start ? nextStart : out[i].start;
  }
  if (out.length && out[0].start > 0 && out[0].start < 2) out[0].start = 0;
  return out.length >= 2 ? out : [];
}

/** Ten equal parts: lets 0-9 style jumps work on any file. */
export function equalParts(duration: number, n = 10): Chapter[] {
  if (!(duration > 0) || n < 1) return [];
  const out: Chapter[] = [];
  for (let i = 0; i < n; i++) out.push({ start: (duration * i) / n, end: (duration * (i + 1)) / n, title: 'Часть ' + (i + 1) + ' из ' + n });
  return out;
}

export function resolveChapters(real: Chapter[] | null | undefined, duration: number): Chapters {
  if (real && real.length >= 2) {
    const list = real.map((c, i) => ({ ...c, end: i === real.length - 1 && duration > 0 ? duration : c.end }));
    return { list, real: true };
  }
  return { list: equalParts(duration), real: false };
}

/** Index of the chapter that plays at `pos`, or -1. */
export function chapterAt(list: Chapter[], pos: number): number {
  let k = -1;
  for (let i = 0; i < list.length; i++) if (list[i].start <= pos + 0.25) k = i;
  return k;
}

/**
 * Where "next part" / "previous part" goes. Back within the first 3 s of a part goes to the one before,
 * otherwise to the start of the current part, like a CD player. Returns -1 when there is nowhere to go.
 */
export function chapterJump(list: Chapter[], pos: number, dir: number): number {
  if (!list.length) return -1;
  const i = chapterAt(list, pos);
  if (dir > 0) return i + 1 < list.length ? list[i + 1].start : -1;
  if (i < 0) return 0;
  if (pos - list[i].start > 3) return list[i].start;
  return i > 0 ? list[i - 1].start : 0;
}

const b64 = (s: string) => btoa(unescape(encodeURIComponent(s)));

/**
 * The TorrServer behind a stream link built by core (…/stream/<name>?link=<hash>&index=<id>): its address, the torrent
 * and the file. A user:pass@ in the link becomes a Basic header because XHR ignores credentials in the URL.
 * null for anything that is not a TorrServer stream (direct files, TV channels).
 */
export interface TsTarget { base: string; hash: string; index: number; headers: Record<string, string> }
export function tsTarget(item: Pick<PlayItem, 'url' | 'hash' | 'fileIndex' | 'live'>): TsTarget | null {
  if (item.live) return null;
  const m = /^(https?:\/\/)(?:([^/@]*)@)?([^/?#]+)((?:\/[^?#]*?)?)\/stream(?:\/[^?#]*)?\?([^#]*)/i.exec(item.url || '');
  if (!m) return null;
  const q: Record<string, string> = {};
  m[5].split('&').forEach((p) => { const i = p.indexOf('='); if (i > 0) { try { q[p.slice(0, i)] = decodeURIComponent(p.slice(i + 1).replace(/\+/g, ' ')); } catch { /* bad escape */ } } });
  const hash = item.hash || q.link, index = item.fileIndex != null ? item.fileIndex : q.index != null ? Number(q.index) : NaN;
  if (!hash || !/^[0-9a-f]{40}$/i.test(hash) || !(index >= 0)) return null;
  const headers: Record<string, string> = {};
  if (m[2]) { try { headers.Authorization = 'Basic ' + b64(decodeURIComponent(m[2])); } catch { /* bad escape */ } }
  return { base: m[1] + m[3] + m[4], hash: hash.toLowerCase(), index, headers };
}

/** TorrServer MatriX.135+ answers /ffp/<hash>/<file id> with ffprobe JSON. */
export function ffprobeRequest(item: Pick<PlayItem, 'url' | 'hash' | 'fileIndex' | 'live'>): HttpRequest | null {
  const t = tsTarget(item);
  return t ? { url: t.base + '/ffp/' + t.hash + '/' + t.index, headers: t.headers, timeoutMs: 30000 } : null;
}

export type HttpFn = (r: HttpRequest) => Promise<HttpResponse>;
/** Real chapters or [] on any problem (old TorrServer, no ffprobe, timeout). Never throws. */
export async function loadChapters(http: HttpFn | undefined, item: PlayItem, duration = 0, signal?: AbortSignal): Promise<Chapter[]> {
  const r = http && ffprobeRequest(item);
  if (!r) return [];
  try {
    const res = await http!({ ...r, signal });
    if (res.status < 200 || res.status >= 300) return [];
    return parseChapters(res.text, duration);
  } catch { return []; }
}
