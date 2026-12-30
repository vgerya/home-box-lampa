import type { Card, Core, HistoryEntry, ListName, MediaRef, Profile, TorrFile } from './types';
import type { Store } from './store';
import { type Doc, type View, HISTORY_MAX, MAIN, PROFILE_COLORS, cleanDoc, cleanEntry, emptyDoc, emptyView, normalize } from './merge';
import { imdbOf, isObj, slimCard, stable, str } from './util';

export const WATCHED = 0.92;
export const isWatched = (e: { position: number; duration: number }) => e.duration > 0 && e.position / e.duration > WATCHED;

export interface LibraryBox {
  api: Core['library'];
  profiles: Core['profiles'];
  doc(): Doc;
  applyDoc(d: Doc): boolean;
  /** episode counts of aired seasons: lets continueWatching offer the next episode */
  learnSeasons(card: Card, seasons: [number, number][]): void;
  learnFiles(hash: string, files: TorrFile[]): void;
  learnImdb(ref: MediaRef, imdbId: string): void;
  imdbFor(ref: MediaRef): string | undefined;
}
interface Hints { seasons: Record<string, [number, number][]>; imdb: Record<string, string> }

export function createLibrary(store: Store, changed: (kind: 'list' | 'progress' | 'switch') => void): LibraryBox {
  let doc: Doc = normalize(cleanDoc(store.read('hb.library')));
  doc.settings = {};
  const hints: Hints = { seasons: {}, imdb: {} };
  const rawHints = store.read('hb.hints');
  if (isObj(rawHints)) {
    const { seasons, imdb } = rawHints;
    if (isObj(imdb)) Object.keys(imdb).forEach((k) => { hints.imdb[k] = str(imdb[k]); });
    if (isObj(seasons)) Object.keys(seasons).forEach((k) => { if (Array.isArray(seasons[k])) hints.seasons[k] = seasons[k] as [number, number][]; });
  }
  const files = new Map<string, TorrFile[]>();
  // Who is watching: kept on this device only, every device picks its own profile.
  let act = str(store.read('hb.profile')) || MAIN;
  const alive = (id: string) => id === MAIN || (!!doc.profiles[id] && !doc.profiles[id].d);
  if (!alive(act)) act = MAIN;
  const v = (): View => {
    if (act === MAIN) return doc;
    if (!doc.p[act]) doc.p[act] = emptyView();
    return doc.p[act];
  };

  const save = () => store.write('hb.library', () => doc);
  const saveHints = () => store.write('hb.hints', () => hints);
  const cap = (o: Record<string, unknown>, n: number) => { const k = Object.keys(o); if (k.length > n) k.slice(0, k.length - n).forEach((x) => delete o[x]); };
  const refKey = (r: MediaRef) => r.type + ':' + r.id;
  const histKey = (r: MediaRef, s?: number, e?: number) => refKey(r) + ':' + (s === undefined ? '' : s) + ':' + (e === undefined ? '' : e);
  let last = 0; // two changes within one millisecond still get different times
  const stamp = (prev?: { t: number }) => {
    last = Math.max(Date.now(), last + 1);
    return Math.max(last, prev ? prev.t + 1 : 0, v().clearedAt + 1);
  };
  const imdbFor = (r: MediaRef) => imdbOf(r as Card) || hints.imdb[refKey(r)];

  // The same title may be saved as tmdb:… on one device and imdb:… on another
  const same = (a: MediaRef, b: MediaRef) => {
    if (a.type !== b.type) return false;
    if (a.id === b.id) return true;
    const x = imdbFor(a);
    return !!x && x === imdbFor(b);
  };
  const live = (): HistoryEntry[] => Object.keys(v().history).map((k) => v().history[k])
    .filter((x) => !x.d && x.e).sort((a, b) => b.t - a.t).map((x) => x.e as HistoryEntry);

  const listKeys = (name: ListName, ref: MediaRef) => {
    const l = v().lists[name];
    return Object.keys(l).filter((k) => !l[k].d && l[k].card && same(l[k].card as Card, ref));
  };

  const nextEpisode = (e: HistoryEntry, all: HistoryEntry[]): HistoryEntry | null => {
    if (e.season === undefined || e.episode === undefined) return null;
    const own = e.hash ? files.get(e.hash) : undefined;
    const key = Object.keys(hints.seasons).filter((k) => k === refKey(e.card) || (!!imdbFor(e.card) && hints.imdb[k] === imdbFor(e.card)))[0];
    const seasons = key ? hints.seasons[key] : [];
    let s = e.season, n = e.episode;
    for (let guard = 0; guard < 2000; guard++) {
      n++;
      const file = own ? own.filter((f) => (f.season === undefined ? 1 : f.season) === s && f.episode === n)[0] : undefined;
      const count = seasons.filter((x) => x[0] === s)[0];
      if (!file && !(count && n <= count[1])) {
        // season is over: go to the first episode of the next one, when it is known
        const nextS = seasons.filter((x) => x[0] > s && x[1] > 0).sort((a, b) => a[0] - b[0])[0];
        if (!nextS) return null;
        s = nextS[0]; n = 0;
        continue;
      }
      const seen = all.filter((x) => x.season === s && x.episode === n && same(x.card, e.card))[0];
      if (seen && isWatched(seen)) continue;
      const out: HistoryEntry = { card: e.card, season: s, episode: n, position: seen ? seen.position : 0, duration: seen ? seen.duration : 0, updatedAt: e.updatedAt };
      if (file && e.hash) {
        out.hash = e.hash; out.fileIndex = file.index;
        if (e.torrentTitle) out.torrentTitle = e.torrentTitle;
        if (e.link) out.link = e.link;
      }
      return out;
    }
    return null;
  };

  const api: Core['library'] = {
    lists(name) {
      const l = v().lists[name];
      return Object.keys(l).map((k) => l[k]).filter((x) => !x.d && x.card).sort((a, b) => b.t - a.t).map((x) => x.card as Card);
    },
    has: (name, ref) => listKeys(name, ref).length > 0,
    toggle(name, card) {
      const l = v().lists[name];
      const keys = listKeys(name, card);
      if (keys.length) keys.forEach((k) => { l[k] = { t: stamp(l[k]), d: 1 }; });
      else { const k = refKey(card); l[k] = { t: stamp(l[k]), card: slimCard(card) }; }
      save(); changed('list');
      return !keys.length;
    },
    history: live,
    continueWatching() {
      const all = live();
      const out: HistoryEntry[] = [];
      all.forEach((e, i) => {
        if (all.slice(0, i).some((x) => same(x.card, e.card))) return; // only the latest entry of each title counts
        if (isWatched(e)) { const n = nextEpisode(e, all); if (n) out.push(n); return; }
        if (e.position > 0 || e.card.type === 'tv') out.push(e);
      });
      return out;
    },
    progress(ref, season, episode) {
      const exact = v().history[histKey(ref, season, episode)];
      if (exact && !exact.d && exact.e) return exact.e;
      return live().filter((e) => same(e.card, ref)
        && (season === undefined || e.season === season) && (episode === undefined || e.episode === episode))[0];
    },
    saveProgress(e) {
      const clean = cleanEntry({ ...e, card: slimCard(e.card), updatedAt: 0 });
      if (!clean) return;
      const k = histKey(clean.card, clean.season, clean.episode);
      const t = stamp(v().history[k]);
      clean.updatedAt = t;
      v().history[k] = { t, e: clean };
      if (Object.keys(v().history).length > HISTORY_MAX) normalize(doc);
      save(); changed('progress');
    },
    removeHistory(ref) {
      let any = false;
      Object.keys(v().history).forEach((k) => {
        const x = v().history[k];
        if (!x.d && x.e && same(x.e.card, ref)) { v().history[k] = { t: stamp(x), d: 1 }; any = true; }
      });
      if (any) { save(); changed('list'); }
    },
    clearHistory() {
      let t = Math.max(Date.now(), v().clearedAt + 1);
      Object.keys(v().history).forEach((k) => { t = Math.max(t, v().history[k].t); });
      v().clearedAt = t; v().history = {};
      save(); changed('list');
    },
  };

  const prof = (id: string): Profile => {
    const x = doc.profiles[id];
    const name = (x && !x.d && x.name) || (id === MAIN ? 'Я' : 'Профиль');
    return { id, name, color: x && !x.d && x.color !== undefined ? x.color : id === MAIN ? 0 : 1, main: id === MAIN };
  };
  const touch = (id: string, p: { name?: string; color?: number }) => {
    const x = doc.profiles[id];
    const base = x && !x.d ? x : { t: 0, c: id === MAIN ? 0 : Date.now() };
    doc.profiles[id] = { ...base, ...p, t: Math.max(Date.now(), last + 1, base.t + 1) };
    last = doc.profiles[id].t;
    save(); changed('list');
  };
  const profiles: Core['profiles'] = {
    list() {
      const ids = Object.keys(doc.profiles).filter((k) => k !== MAIN && alive(k))
        .sort((a, b) => (doc.profiles[a].c || 0) - (doc.profiles[b].c || 0) || (a < b ? -1 : 1));
      return [prof(MAIN)].concat(ids.map(prof));
    },
    current: () => prof(act),
    use(id) {
      if (!alive(id) || id === act) return;
      act = id; store.write('hb.profile', () => act, true);
      changed('switch');
    },
    add(name) {
      const used = profiles.list().map((x) => x.color);
      const color = PROFILE_COLORS.map((_, i) => i).filter((i) => used.indexOf(i) < 0)[0];
      const id = 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
      touch(id, { name: name.trim().slice(0, 40) || 'Профиль ' + (used.length + 1), color: color === undefined ? used.length % PROFILE_COLORS.length : color });
      return prof(id);
    },
    update(id, p) {
      if (!alive(id)) return;
      const q: { name?: string; color?: number } = {};
      if (p.name !== undefined && p.name.trim()) q.name = p.name.trim().slice(0, 40);
      if (p.color !== undefined) q.color = Math.max(0, Math.floor(p.color)) % PROFILE_COLORS.length;
      touch(id, q);
    },
    remove(id) {
      if (id === MAIN || !alive(id)) return;
      doc.profiles[id] = { t: Math.max(Date.now(), last + 1, doc.profiles[id].t + 1), d: 1 };
      last = doc.profiles[id].t;
      delete doc.p[id];
      if (act === id) { act = MAIN; store.write('hb.profile', () => act, true); }
      save(); changed('switch');
    },
  };

  return {
    api, imdbFor, profiles,
    doc: () => doc,
    applyDoc(d) {
      const next: Doc = { ...emptyDoc(), lists: d.lists, history: d.history, clearedAt: d.clearedAt, profiles: d.profiles, p: d.p };
      if (stable(next) === stable(doc)) return false;
      doc = next;
      if (!alive(act)) { act = MAIN; store.write('hb.profile', () => act, true); }
      save();
      return true;
    },
    learnSeasons(card, seasons) {
      const k = refKey(card);
      if (stable(hints.seasons[k]) === stable(seasons)) return;
      delete hints.seasons[k];
      hints.seasons[k] = seasons;
      cap(hints.seasons, 300);
      saveHints();
    },
    learnFiles(hash, f) { files.set(hash, f); if (files.size > 30) files.delete(files.keys().next().value as string); },
    learnImdb(ref, id) {
      const k = refKey(ref);
      if (hints.imdb[k] === id) return;
      hints.imdb[k] = id;
      cap(hints.imdb, 1000);
      saveHints();
    },
  };
}
