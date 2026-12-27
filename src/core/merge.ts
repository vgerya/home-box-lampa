import type { Card, HistoryEntry, ListName } from './types';
import type { Stamped } from './settings';
import { cleanValue, DEVICE_KEYS, isLocalValue } from './settings';
import { type SrvMap, cleanServers, legacyServer } from './servers';
import { isObj, num, slimCard, stable, str } from './util';

/** One list element or one viewing position. t = time of the last change, d = deleted (tombstone). */
export interface ListItem { t: number; d?: 1; card?: Card }
export interface HistItem { t: number; d?: 1; e?: HistoryEntry }
export interface Doc {
  app: 'homebox'; v: 1;
  lists: Record<ListName, Record<string, ListItem>>;
  history: Record<string, HistItem>;
  clearedAt: number;
  settings: Record<string, Stamped>;
  servers: SrvMap;
}
export const HISTORY_MAX = 500;
const TOMBSTONE_TTL = 180 * 86400000;
export const LISTS: ListName[] = ['favorite', 'later'];

export function emptyDoc(): Doc {
  return { app: 'homebox', v: 1, lists: { favorite: {}, later: {} }, history: {}, clearedAt: 0, settings: {}, servers: {} };
}

/** Last write wins. Equal times are resolved by content, so the result does not depend on the order of merging. */
function newer<T extends { t: number; d?: 1 }>(a: T | undefined, b: T | undefined): T {
  if (!a) return b as T;
  if (!b) return a;
  if (a.t !== b.t) return a.t > b.t ? a : b;
  if (!a.d !== !b.d) return a.d ? a : b;
  return stable(a) >= stable(b) ? a : b;
}
function mergeMap<T extends { t: number; d?: 1 }>(a: Record<string, T>, b: Record<string, T>): Record<string, T> {
  const out: Record<string, T> = {};
  Object.keys(a).concat(Object.keys(b)).forEach((k) => { out[k] = newer(a[k], b[k]); });
  return out;
}

/** Applies clearedAt, the history cap and tombstone expiry. */
export function normalize(doc: Doc, now = Date.now()): Doc {
  const old = now - TOMBSTONE_TTL;
  LISTS.forEach((n) => { const l = doc.lists[n]; Object.keys(l).forEach((k) => { if (l[k].d && l[k].t < old) delete l[k]; }); });
  Object.keys(doc.servers).forEach((k) => { if (doc.servers[k].d && doc.servers[k].t < old) delete doc.servers[k]; });
  const h = doc.history;
  Object.keys(h).forEach((k) => { if (h[k].t <= doc.clearedAt || (h[k].d && h[k].t < old)) delete h[k]; });
  const live = Object.keys(h).filter((k) => !h[k].d);
  if (live.length > HISTORY_MAX) {
    live.sort((a, b) => h[b].t - h[a].t || (a < b ? -1 : 1)).slice(HISTORY_MAX).forEach((k) => delete h[k]);
  }
  return doc;
}

export function mergeDocs(a: Doc, b: Doc, now = Date.now()): Doc {
  return normalize({
    app: 'homebox', v: 1,
    lists: { favorite: mergeMap(a.lists.favorite, b.lists.favorite), later: mergeMap(a.lists.later, b.lists.later) },
    history: mergeMap(a.history, b.history),
    clearedAt: Math.max(a.clearedAt, b.clearedAt),
    settings: mergeMap(a.settings, b.settings),
    servers: mergeMap(a.servers, b.servers),
  }, now);
}

function cleanCard(v: unknown): Card | null {
  if (!isObj(v) || (v.type !== 'movie' && v.type !== 'tv') || !str(v.id)) return null;
  const c: Card = { type: v.type, id: str(v.id), title: str(v.title) };
  (['originalTitle', 'poster', 'backdrop', 'overview', 'imdbId'] as const).forEach((k) => { if (typeof v[k] === 'string' && v[k]) c[k] = v[k] as string; });
  if (num(v.year)) c.year = num(v.year);
  if (num(v.rating)) c.rating = num(v.rating);
  return slimCard(c);
}
export function cleanEntry(v: unknown): HistoryEntry | null {
  if (!isObj(v)) return null;
  const card = cleanCard(v.card);
  if (!card) return null;
  const e: HistoryEntry = { card, position: Math.max(0, num(v.position)), duration: Math.max(0, num(v.duration)), updatedAt: num(v.updatedAt) };
  (['season', 'episode', 'fileIndex'] as const).forEach((k) => { if (typeof v[k] === 'number') e[k] = v[k] as number; });
  (['hash', 'torrentTitle', 'link'] as const).forEach((k) => { if (typeof v[k] === 'string' && v[k]) e[k] = v[k] as string; });
  return e;
}
/** Rebuilds a document from untrusted JSON (storage or Drive), dropping anything malformed. */
export function cleanDoc(v: unknown): Doc {
  const out = emptyDoc();
  if (!isObj(v)) return out;
  const safeKey = (k: string) => k !== '__proto__' && k !== 'constructor' && k !== 'prototype';
  const lists = isObj(v.lists) ? v.lists : {};
  LISTS.forEach((n) => {
    const src = lists[n];
    if (!isObj(src)) return;
    Object.keys(src).filter(safeKey).forEach((k) => {
      const x = src[k];
      if (!isObj(x) || !num(x.t)) return;
      if (x.d) { out.lists[n][k] = { t: num(x.t), d: 1 }; return; }
      const card = cleanCard(x.card);
      if (card) out.lists[n][k] = { t: num(x.t), card };
    });
  });
  if (isObj(v.history)) {
    const src = v.history;
    Object.keys(src).filter(safeKey).forEach((k) => {
      const x = src[k];
      if (!isObj(x) || !num(x.t)) return;
      if (x.d) { out.history[k] = { t: num(x.t), d: 1 }; return; }
      const e = cleanEntry(x.e);
      if (e) { e.updatedAt = num(x.t); out.history[k] = { t: num(x.t), e }; }
    });
  }
  out.clearedAt = num(v.clearedAt);
  // files written before there was a list hold one address in settings
  out.servers = cleanServers(isObj(v.servers) ? v.servers : isObj(v.settings) ? legacyServer(v.settings) : {}, true);
  if (isObj(v.settings)) {
    const src = v.settings;
    Object.keys(src).filter(safeKey).forEach((k) => {
      const x = src[k];
      if (!isObj(x) || DEVICE_KEYS.indexOf(k as never) >= 0) return;
      const val = cleanValue(k, x.v);
      if (val !== undefined && !isLocalValue(k, val)) out.settings[k] = { v: val, t: num(x.t) };
    });
  }
  return out;
}
