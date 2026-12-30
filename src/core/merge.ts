import type { Card, HistoryEntry, ListName } from './types';
import type { Stamped } from './settings';
import { cleanValue, DEVICE_KEYS, isLocalValue, syncView } from './settings';
import { isObj, num, slimCard, stable, str } from './util';

/** One list element or one viewing position. t = time of the last change, d = deleted (tombstone). */
export interface ListItem { t: number; d?: 1; card?: Card }
export interface HistItem { t: number; d?: 1; e?: HistoryEntry }
/** What one viewer owns: lists and history. The main profile keeps them at the top of Doc (older versions read only that). */
export interface View {
  lists: Record<ListName, Record<string, ListItem>>;
  history: Record<string, HistItem>;
  clearedAt: number;
}
/** Profile description; c = creation time (keeps the order), d = deleted. */
export interface ProfItem { t: number; d?: 1; name?: string; color?: number; c?: number }
export const MAIN = 'main';
/** Avatar colours, by index; the UI draws them. */
export const PROFILE_COLORS = ['#e8a33d', '#4f8fe0', '#d9534f', '#3fae7a', '#9b6ad6', '#e06fa3', '#2fb3c0', '#c9b037'];
export interface Doc extends View {
  app: 'homebox'; v: 1;
  settings: Record<string, Stamped>;
  profiles: Record<string, ProfItem>;
  /** lists and history of every profile but the main one */
  p: Record<string, View>;
}
export const HISTORY_MAX = 500;
const TOMBSTONE_TTL = 180 * 86400000;
export const LISTS: ListName[] = ['favorite', 'later'];

export function emptyDoc(): Doc {
  return { app: 'homebox', v: 1, lists: { favorite: {}, later: {} }, history: {}, clearedAt: 0, settings: {}, profiles: {}, p: {} };
}
export function emptyView(): View { return { lists: { favorite: {}, later: {} }, history: {}, clearedAt: 0 }; }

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
  normView(doc, now);
  const old = now - TOMBSTONE_TTL;
  Object.keys(doc.p).forEach((k) => {
    const pr = doc.profiles[k];
    if (k === MAIN || (pr && pr.d)) delete doc.p[k]; else normView(doc.p[k], now);
  });
  Object.keys(doc.profiles).forEach((k) => { const pr = doc.profiles[k]; if (pr.d && pr.t < old) delete doc.profiles[k]; });
  return doc;
}
function normView(doc: View, now: number): View {
  const old = now - TOMBSTONE_TTL;
  LISTS.forEach((n) => { const l = doc.lists[n]; Object.keys(l).forEach((k) => { if (l[k].d && l[k].t < old) delete l[k]; }); });
  const h = doc.history;
  Object.keys(h).forEach((k) => { if (h[k].t <= doc.clearedAt || (h[k].d && h[k].t < old)) delete h[k]; });
  const live = Object.keys(h).filter((k) => !h[k].d);
  if (live.length > HISTORY_MAX) {
    live.sort((a, b) => h[b].t - h[a].t || (a < b ? -1 : 1)).slice(HISTORY_MAX).forEach((k) => delete h[k]);
  }
  return doc;
}

function mergeView(a: View, b: View): View {
  return {
    lists: { favorite: mergeMap(a.lists.favorite, b.lists.favorite), later: mergeMap(a.lists.later, b.lists.later) },
    history: mergeMap(a.history, b.history),
    clearedAt: Math.max(a.clearedAt, b.clearedAt),
  };
}
export function mergeDocs(a: Doc, b: Doc, now = Date.now()): Doc {
  const p: Record<string, View> = {};
  Object.keys(a.p).concat(Object.keys(b.p)).forEach((k) => { p[k] = mergeView(a.p[k] || emptyView(), b.p[k] || emptyView()); });
  return normalize({
    app: 'homebox', v: 1,
    ...mergeView(a, b),
    settings: mergeMap(a.settings, b.settings),
    profiles: mergeMap(a.profiles, b.profiles),
    p,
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
const safeKey = (k: string) => k !== '__proto__' && k !== 'constructor' && k !== 'prototype';
function cleanView(v: Record<string, unknown>, out: View): View {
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
  return out;
}
/** Rebuilds a document from untrusted JSON (storage or Drive), dropping anything malformed. */
export function cleanDoc(v: unknown): Doc {
  const out = emptyDoc();
  if (!isObj(v)) return out;
  cleanView(v, out);
  if (isObj(v.profiles)) {
    const src = v.profiles;
    Object.keys(src).filter(safeKey).forEach((k) => {
      const x = src[k];
      if (!isObj(x) || !num(x.t) || k.length > 40) return;
      if (x.d) { out.profiles[k] = { t: num(x.t), d: 1 }; return; }
      const it: ProfItem = { t: num(x.t), name: str(x.name).slice(0, 40), color: Math.max(0, Math.floor(num(x.color))) % PROFILE_COLORS.length };
      if (num(x.c)) it.c = num(x.c);
      out.profiles[k] = it;
    });
  }
  if (isObj(v.p)) {
    const src = v.p;
    Object.keys(src).filter((k) => safeKey(k) && k !== MAIN && k.length <= 40).forEach((k) => { const x = src[k]; if (isObj(x)) out.p[k] = cleanView(x, emptyView()); });
  }
  if (isObj(v.settings)) {
    const src = v.settings;
    Object.keys(src).filter(safeKey).forEach((k) => {
      const x = src[k];
      if (!isObj(x) || DEVICE_KEYS.indexOf(k as never) >= 0) return;
      const val = cleanValue(k, x.v);
      if (val !== undefined && !isLocalValue(k, val)) out.settings[k] = { v: syncView(k, val), t: num(x.t) };
    });
  }
  return out;
}
