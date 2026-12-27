// Loading statistics of the torrent being watched: speed, peers, how much is loaded and which parts of the file.
// Pure parsing and arithmetic plus a small poller; the players only draw what it returns. Never throws.
import type { HttpRequest, HttpResponse } from '../../core/types';
import type { TsTarget } from './chapters';

/** [start, end] as fractions (0..1) of the file being played. */
export type Seg = [number, number];
export interface TorrStat {
  speed: number; up: number; // bytes/s
  seeds: number; peers: number; totalPeers: number; pending: number; // NaN = unknown
  loaded: number; size: number; preloaded: number; preloadSize: number; // bytes; NaN = unknown
  stat: number; // TorrServer's TorrentStat, NaN = unknown
  files: { id: number; length: number }[];
}
export interface CacheInfo {
  capacity: number; filled: number; pieceLen: number; count: number;
  done: number[]; // indexes of completed pieces in the cache, sorted
  readers: number[]; // byte offsets (in the torrent) the readers are at
}
export interface Stats {
  t: TorrStat;
  file: { off: number; len: number } | null;
  segs: Seg[];
  /** pieces of this file in the cache and in all; null without /cache */
  pieces: { done: number; total: number } | null;
  cache: { capacity: number; filled: number } | null;
  /** loaded bytes right ahead of the playing position; NaN = unknown */
  ahead: number;
}

const num = (v: unknown): number => { const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN; return isFinite(n) ? n : NaN; };
const pos = (v: unknown): number => { const n = num(v); return n >= 0 ? n : NaN; };
function obj(v: unknown): any {
  if (typeof v === 'string') { try { v = JSON.parse(v); } catch { return null; } }
  return v && typeof v === 'object' && !Array.isArray(v) ? v : null;
}

/** POST /torrents {"action":"get"} → TorrentStatus. null when it does not look like one. */
export function parseStatus(json: unknown): TorrStat | null {
  const j = obj(json);
  if (!j || !('torrent_size' in j || 'download_speed' in j || 'loaded_size' in j || 'active_peers' in j)) return null;
  const files = (Array.isArray(j.file_stats) ? j.file_stats : [])
    .map((f: any) => ({ id: num(f && f.id), length: pos(f && f.length) }))
    .filter((f: { id: number; length: number }) => !isNaN(f.id) && !isNaN(f.length))
    .sort((a: { id: number }, b: { id: number }) => a.id - b.id);
  const sp = pos(j.download_speed), up = pos(j.upload_speed);
  return {
    speed: isNaN(sp) ? 0 : sp, up: isNaN(up) ? 0 : up,
    seeds: pos(j.connected_seeders), peers: pos(j.active_peers), totalPeers: pos(j.total_peers), pending: pos(j.pending_peers),
    loaded: pos(j.loaded_size), size: pos(j.torrent_size), preloaded: pos(j.preloaded_bytes), preloadSize: pos(j.preload_size),
    stat: pos(j.stat), files,
  };
}

/** POST /cache {"action":"get"} → what is in the cache. null when the answer has no piece size. */
export function parseCache(json: unknown): CacheInfo | null {
  const j = obj(json);
  if (!j) return null;
  const pieceLen = pos(j.PiecesLength);
  if (!(pieceLen > 0)) return null;
  const done: number[] = [], p = j.Pieces && typeof j.Pieces === 'object' ? j.Pieces : {};
  Object.keys(p).forEach((k) => {
    const x = p[k]; if (!x || x.Completed !== true) return;
    const id = num(x.Id), i = !isNaN(id) && id >= 0 ? id : num(k);
    if (i >= 0 && Math.floor(i) === i) done.push(i);
  });
  done.sort((a, b) => a - b);
  const readers = (Array.isArray(j.Readers) ? j.Readers : []).map((r: any) => pos(r && r.Reader)).filter((r: number) => !isNaN(r));
  const count = pos(j.PiecesCount);
  return { capacity: pos(j.Capacity), filled: pos(j.Filled), pieceLen, count: isNaN(count) ? 0 : count, done, readers };
}

/**
 * Byte range of file `id` inside the torrent: files lie one after another in the order of their ids.
 * A torrent with a single file (or no list) is the file. null when the file is not in the list.
 */
export function fileRange(files: { id: number; length: number }[], id: number, torrentSize = NaN): { off: number; len: number } | null {
  if (!files.length) return torrentSize > 0 ? { off: 0, len: torrentSize } : null;
  let off = 0;
  for (let i = 0; i < files.length; i++) {
    if (files[i].id === id) return files[i].length > 0 ? { off, len: files[i].length } : null;
    off += files[i].length;
  }
  return files.length === 1 && files[0].length > 0 ? { off: 0, len: files[0].length } : null;
}

/** First and last piece that hold bytes of the range. */
export function pieceSpan(r: { off: number; len: number }, pieceLen: number): { first: number; last: number } {
  return { first: Math.floor(r.off / pieceLen), last: Math.floor((r.off + r.len - 1) / pieceLen) };
}

/**
 * Merges segments into at most `max`, closing the smallest gaps first. Gaps under `minGap` always close:
 * they would not be visible on the bar anyway. Input must be sorted and not overlapping.
 */
export function mergeSegs(segs: Seg[], max = 40, minGap = 0.002): Seg[] {
  if (!segs.length) return [];
  let limit = minGap;
  if (segs.length > max) {
    const gaps: number[] = [];
    for (let i = 1; i < segs.length; i++) gaps.push(segs[i][0] - segs[i - 1][1]);
    gaps.sort((a, b) => a - b);
    limit = Math.max(limit, gaps[segs.length - max - 1]);
  }
  const out: Seg[] = [[segs[0][0], segs[0][1]]];
  for (let i = 1; i < segs.length; i++) {
    const last = out[out.length - 1];
    if (segs[i][0] - last[1] <= limit) last[1] = Math.max(last[1], segs[i][1]); else out.push([segs[i][0], segs[i][1]]);
  }
  return out;
}

/** Completed pieces of the cache → loaded parts of the file as fractions of it. */
export function loadedSegments(c: Pick<CacheInfo, 'done' | 'pieceLen'>, r: { off: number; len: number }, max = 40): Seg[] {
  if (!(r.len > 0) || !(c.pieceLen > 0)) return [];
  const { first, last } = pieceSpan(r, c.pieceLen), runs: Seg[] = [];
  let s = -1, e = -1;
  const flush = () => {
    if (s < 0) return;
    const a = Math.max(r.off, s * c.pieceLen), b = Math.min(r.off + r.len, (e + 1) * c.pieceLen);
    if (b > a) runs.push([(a - r.off) / r.len, (b - r.off) / r.len]);
  };
  for (let k = 0; k < c.done.length; k++) {
    const i = c.done[k];
    if (i < first || i > last) continue;
    if (s >= 0 && i === e + 1) { e = i; continue; }
    if (s >= 0 && i === e) continue; // duplicate
    flush(); s = e = i;
  }
  flush();
  return mergeSegs(runs, max);
}

/** Pieces of the range that are in the cache, and how many it has in all. */
export function piecesOf(c: Pick<CacheInfo, 'done' | 'pieceLen'>, r: { off: number; len: number }): { done: number; total: number } {
  const { first, last } = pieceSpan(r, c.pieceLen);
  let done = 0, prev = -1;
  c.done.forEach((i) => { if (i >= first && i <= last && i !== prev) done++; prev = i; });
  return { done, total: last - first + 1 };
}

/** Loaded bytes from a reader's position on, up to the first missing piece or the end of the file. Largest over the readers in the file. */
export function aheadBytes(c: Pick<CacheInfo, 'done' | 'pieceLen' | 'readers'>, r: { off: number; len: number }): number {
  const end = r.off + r.len, have: Record<number, boolean> = {};
  c.done.forEach((i) => { have[i] = true; });
  let best = NaN;
  c.readers.forEach((at) => {
    if (at < r.off || at >= end) return;
    let p = Math.floor(at / c.pieceLen);
    while (have[p] && p * c.pieceLen < end) p++;
    const bytes = Math.max(0, Math.min(end, p * c.pieceLen) - at);
    if (!(bytes <= best)) best = bytes;
  });
  return best;
}

export function buildStats(t: TorrStat, c: CacheInfo | null, fileId: number): Stats {
  const file = fileRange(t.files, fileId, t.size);
  const has = !!(c && file);
  return {
    t, file,
    segs: has ? loadedSegments(c!, file!) : [],
    pieces: has ? piecesOf(c!, file!) : null,
    cache: c && c.capacity > 0 ? { capacity: c.capacity, filled: isNaN(c.filled) ? 0 : c.filled } : null,
    ahead: has ? aheadBytes(c!, file!) : NaN,
  };
}

// ---- text ----

const KB = 1024, MB = KB * 1024, GB = MB * 1024;
const comma = (x: number, d: number) => x.toFixed(d).replace('.', ',');
/** 4,2 МБ/с · 640 КБ/с */
export function formatSpeed(bps: number): string {
  if (!(bps > 0)) return '0 КБ/с';
  if (bps < 1000 * KB) return Math.round(bps / KB) + ' КБ/с';
  return comma(bps / MB, bps < 100 * MB ? 1 : 0) + ' МБ/с';
}
/** 820 КБ · 9,5 МБ · 120 МБ · 1,3 ГБ */
export function formatSize(b: number): string {
  if (!(b > 0)) return '0 МБ';
  if (b < 1000 * KB) return Math.max(1, Math.round(b / KB)) + ' КБ';
  if (b < 1000 * MB) return comma(b / MB, b < 10 * MB ? 1 : 0) + ' МБ';
  return comma(b / GB, b < 100 * GB ? 1 : 0) + ' ГБ';
}
/** "1,3 из 4,7 ГБ", or both units when they differ: "120 МБ из 4,7 ГБ" */
export function formatPair(a: number, b: number): string {
  const x = formatSize(a), y = formatSize(b), ux = x.split(' ')[1], uy = y.split(' ')[1];
  return ux === uy ? x.split(' ')[0] + ' из ' + y : x + ' из ' + y;
}
/** Whole percent; "100" only when everything is there. */
export function percent(a: number, b: number): number {
  if (!(b > 0) || !(a > 0)) return 0;
  if (a >= b) return 100;
  return Math.min(99, Math.round((a / b) * 100));
}
const STATES = ['Добавлен', 'Получение данных', 'Буферизация', 'Работает', 'Закрыт', 'Сохранён'];
const ok = (n: number) => typeof n === 'number' && isFinite(n);

/** "↓ 4,2 МБ/с · сиды 37 · пиры 12/52 · загружено 1,3 из 4,7 ГБ (28 %) · буфер 120 МБ" */
export function statsLine(s: Stats): string {
  const t = s.t, out = ['↓ ' + formatSpeed(t.speed)];
  if (ok(t.seeds)) out.push('сиды ' + t.seeds);
  if (ok(t.peers)) out.push('пиры ' + t.peers + (ok(t.totalPeers) && t.totalPeers > t.peers ? '/' + t.totalPeers : ''));
  if (t.size > 0 && ok(t.loaded)) out.push('загружено ' + formatPair(t.loaded, t.size) + ' (' + percent(t.loaded, t.size) + ' %)');
  if (s.ahead > 0) out.push('буфер ' + formatSize(s.ahead));
  return out.join(' · ');
}

/** Rows of the fuller panel: [label, value]. */
export function statsRows(s: Stats): [string, string][] {
  const t = s.t, rows: [string, string][] = [];
  if (ok(t.stat) && STATES[t.stat]) rows.push(['Состояние', STATES[t.stat]]);
  rows.push(['Скорость', '↓ ' + formatSpeed(t.speed) + '   ↑ ' + formatSpeed(t.up)]);
  if (ok(t.seeds)) rows.push(['Сиды', String(t.seeds)]);
  if (ok(t.peers)) rows.push(['Пиры', t.peers + ' активных' + (ok(t.totalPeers) ? ' из ' + t.totalPeers : '') + (t.pending > 0 ? ', ждут ' + t.pending : '')]);
  if (t.size > 0 && ok(t.loaded)) rows.push(['Загружено', formatPair(t.loaded, t.size) + ' (' + percent(t.loaded, t.size) + ' %)']);
  if (s.file && t.files.length > 1) rows.push(['Этот файл', formatSize(s.file.len)]);
  if (s.ahead >= 0) rows.push(['Буфер впереди', formatSize(s.ahead)]);
  else if (t.preloadSize > 0 && ok(t.preloaded)) rows.push(['Предзагрузка', formatPair(t.preloaded, t.preloadSize)]);
  if (s.cache) rows.push(['Кэш', formatPair(s.cache.filled, s.cache.capacity)]);
  if (s.pieces) rows.push(['Части файла в кэше', s.pieces.done + ' из ' + s.pieces.total]);
  return rows;
}

// ---- polling ----

export type HttpFn = (r: HttpRequest) => Promise<HttpResponse>;
/** Stats; null = no answer this time, ask again later; false = this server cannot tell (old version, no such torrent): stop asking. */
export type StatsResult = Stats | null | false;
const gone = (s: number) => s === 400 || s === 401 || s === 403 || s === 404 || s === 405 || s === 501;

/**
 * One source per playing file. /cache carries the torrent status too, so normally it is a single request;
 * a server without a usable /cache falls back to /torrents for good.
 */
export function statsSource(http: HttpFn, target: TsTarget, timeoutMs = 6000) {
  let cacheOk = true, misses = 0;
  const req = (path: string) => http({ url: target.base + path, method: 'POST', headers: { 'Content-Type': 'application/json', ...target.headers }, body: JSON.stringify({ action: 'get', hash: target.hash }), timeoutMs });
  async function next(): Promise<StatsResult> {
    if (cacheOk) {
      try {
        const r = await req('/cache');
        if (r.status >= 200 && r.status < 300) {
          const c = parseCache(r.text), j = obj(r.text), t = j && parseStatus(j.Torrent);
          if (t) { misses = 0; return buildStats(t, c, target.index); }
          cacheOk = false;
        } else if (gone(r.status)) cacheOk = false;
        else return miss();
      } catch { return miss(); }
    }
    try {
      const r = await req('/torrents');
      if (gone(r.status)) return false;
      if (r.status < 200 || r.status >= 300) return miss();
      const t = parseStatus(r.text);
      if (!t) return false;
      misses = 0; return buildStats(t, null, target.index);
    } catch { return miss(); }
  }
  /** a server that keeps failing is left alone */
  const miss = (): StatsResult => (++misses >= 4 ? false : null);
  return { next };
}
