import type { Settings, TorrServerEntry } from './types';
import type { Store } from './store';
import { CoreError, endpoint, hashStr, isLoopback, isObj, num, stable, str } from './util';

/** One TorrServer in the synced list. t = time of the last change, d = deleted (tombstone). */
export interface SrvItem { t: number; d?: 1; s?: TorrServerEntry }
export type SrvMap = Record<string, SrvItem>;

const baseOf = (url: string) => { const e = endpoint(url, 8090); return e ? e.base : ''; };
/** The same address gives the same id on every device, so entries added twice meet in one. */
const idFor = (url: string) => 'ts-' + hashStr(baseOf(url));

export function cleanServer(v: unknown): TorrServerEntry | null {
  if (!isObj(v)) return null;
  let url = str(v.url).trim();
  const e = endpoint(url, 8090);
  if (!e || url.length > 500) return null;
  let user = str(v.user), pass = str(v.pass);
  if (e.user) { user = user || e.user; pass = pass || e.pass; url = e.base; } // no password inside a visible address
  const id = /^[\w-]{1,60}$/.test(str(v.id)) && str(v.id) !== '__proto__' ? str(v.id) : idFor(url);
  const out: TorrServerEntry = { id, name: str(v.name).trim().slice(0, 80) || new URL(e.base).host, url };
  if (user) out.user = user;
  if (pass) out.pass = pass;
  return out;
}
export function cleanServers(v: unknown, sync: boolean): SrvMap {
  const out: SrvMap = {};
  if (!isObj(v)) return out;
  Object.keys(v).slice(0, 500).forEach((k) => {
    const x = v[k];
    if (!/^[\w-]{1,60}$/.test(k) || k === '__proto__' || !isObj(x) || !num(x.t)) return;
    if (x.d) { out[k] = { t: num(x.t), d: 1 }; return; }
    const s = cleanServer(isObj(x.s) ? { ...x.s, id: k } : null);
    if (s && !(sync && isLoopback(s.url))) out[k] = { t: num(x.t), s };
  });
  return out;
}
/** Turns the former single address (stamped settings of version 1.0) into a list entry. */
export function legacyServer(settings: Record<string, unknown>): SrvMap {
  const val = (k: string) => { const e = settings[k]; return isObj(e) ? e : {}; };
  const u = val('torrserverUrl');
  const s = cleanServer({ url: u.v, user: val('torrserverUser').v, pass: val('torrserverPass').v });
  return s ? { [s.id]: { t: Math.max(1, num(u.t), num(val('torrserverUser').t), num(val('torrserverPass').t)), s } } : {};
}

export type Servers = ReturnType<typeof createServers>;
export function createServers(store: Store, legacy: Record<string, unknown>) {
  let map: SrvMap = {};
  /** undefined: not chosen on this device yet; '': the user has cleared the address */
  let activeId: string | undefined;
  /** servers that have answered on this device: their address is not a typing mistake */
  const known: Record<string, true> = {};
  /** login entered before the address */
  let draft: { user?: string; pass?: string } = {};

  /** the active server came with the build and nobody has chosen it: it gives way to any other */
  let builtIn = false;

  const raw = store.read('hb.servers');
  if (isObj(raw)) {
    map = cleanServers(raw.items, false);
    if (typeof raw.active === 'string') activeId = raw.active;
    builtIn = raw.builtIn === true;
    if (isObj(raw.known)) Object.keys(raw.known).forEach((k) => { known[k] = true; });
  } else {
    map = legacyServer(legacy);
    activeId = Object.keys(map)[0];
  }
  const save = () => store.write('hb.servers', () => ({ items: map, active: activeId, known, ...(builtIn ? { builtIn } : {}) }));
  if (!isObj(raw) && activeId) save();

  const items = (): TorrServerEntry[] => Object.keys(map).map((k) => map[k]).filter((x) => !x.d && x.s)
    .map((x) => ({ ...(x.s as TorrServerEntry) })).sort((a, b) => (a.name === b.name ? (a.id < b.id ? -1 : 1) : a.name < b.name ? -1 : 1));
  const live = (id?: string) => (id && map[id] && !map[id].d ? map[id].s : undefined);
  const byBase = (url: string) => { const b = baseOf(url); return items().filter((x) => baseOf(x.url) === b)[0]; };
  const chosen = () => activeId === '' || !!live(activeId);
  const active = (): TorrServerEntry | undefined => (activeId === '' ? undefined : live(activeId) || items()[0]);

  const put = (s: TorrServerEntry) => {
    const prev = map[s.id];
    if (prev && !prev.d && stable(prev.s) === stable(s)) return;
    if (prev && prev.s && baseOf(prev.s.url) !== baseOf(s.url)) delete known[s.id];
    map[s.id] = { t: Math.max(Date.now(), prev ? prev.t + 1 : 0), s };
  };
  const drop = (id: string) => {
    if (!live(id)) return;
    map[id] = { t: Math.max(Date.now(), map[id].t + 1), d: 1 };
    delete known[id];
    if (activeId === id) activeId = undefined;
  };
  /** Creates an entry or updates the one with the same id or address. Fields left out keep their values. */
  const upsert = (e: Partial<TorrServerEntry> & { url: string }): TorrServerEntry | null => {
    const prev = live(e.id) || (byBase(e.url) as TorrServerEntry | undefined);
    const s = cleanServer({ ...(prev || {}), ...e, id: prev ? prev.id : e.id, name: e.name || (prev && baseOf(prev.url) === baseOf(e.url) ? prev.name : prev && prev.name !== new URL(baseOf(prev.url)).host ? prev.name : '') });
    if (!s) return null;
    // the id of an address may belong to an entry that has been moved to another address since
    if (!prev && live(s.id)) s.id += '-' + Date.now().toString(36);
    if (!items().length) activeId = s.id;
    put(s);
    return s;
  };

  return {
    items, active, chosen,
    get: (id: string) => live(id),
    byBase,
    activeId: () => { const a = active(); return a ? a.id : undefined; },
    /** Nothing was ever entered, received or removed on this device. */
    fresh: () => !Object.keys(map).length && activeId === undefined && !draft.user && !draft.pass,
    /** Takes the address given at build time. It is older than any other change, so synced data always wins. */
    adopt(url: string): boolean {
      const s = cleanServer({ url, name: 'TorrServer' });
      if (!s) return false;
      map[s.id] = { t: 1, s }; activeId = s.id; known[s.id] = true; builtIn = true;
      save();
      return true;
    },
    save(e: Omit<TorrServerEntry, 'id'> & { id?: string }): TorrServerEntry {
      const s = upsert(e);
      if (!s) throw new CoreError('Неверный адрес TorrServer. Например: 192.168.1.10:8090', 'config');
      save();
      return { ...s };
    },
    remove(id: string): boolean { if (!live(id)) return false; drop(id); save(); return true; },
    use(id: string): boolean { if (!live(id) || (activeId === id && !builtIn)) return false; activeId = id; builtIn = false; save(); return true; },
    confirm(id: string): void { if (live(id) && !known[id]) { known[id] = true; save(); } },

    /** torrserverUrl/User/Pass as seen by code that knows about one server only */
    mirror(): Pick<Settings, 'torrserverUrl' | 'torrserverUser' | 'torrserverPass'> {
      const a: Partial<TorrServerEntry> = active() || draft;
      return { torrserverUrl: a.url || '', torrserverUser: a.user || '', torrserverPass: a.pass || '' };
    },
    /** Accepts the list and the single-server fields from settings.set(). Returns whether anything changed. */
    set(p: Partial<Settings>): boolean {
      const before = stable([map, activeId === undefined ? null : activeId, draft]);
      if (Array.isArray(p.torrservers)) {
        const keep: Record<string, true> = {};
        p.torrservers.forEach((x) => { const c = cleanServer(x); const s = c && upsert({ user: undefined, pass: undefined, ...c }); if (s) keep[s.id] = true; });
        items().forEach((x) => { if (!keep[x.id]) drop(x.id); });
      }
      if (typeof p.torrserverId === 'string' && live(p.torrserverId)) activeId = p.torrserverId;

      // the single-server fields of the same object may be stale after a change of the list
      if (stable([map, activeId === undefined ? null : activeId, draft]) !== before) { save(); return true; }

      const cur = active();
      const url = typeof p.torrserverUrl === 'string' ? p.torrserverUrl.trim() : undefined;
      if (url !== undefined && url !== (cur ? cur.url : '')) {
        if (!url) activeId = ''; // disconnected on this device only; the entry stays in the list
        else if (endpoint(url, 8090)) {
          const same = byBase(url);
          const host = (u: string) => new URL(baseOf(u)).hostname;
          if (same) { activeId = same.id; if (same.url !== url) upsert({ id: same.id, url }); }
          // a corrected mistake or a new port changes the entry; any other address is one more server
          else if (cur && (!known[cur.id] || host(cur.url) === host(url))) upsert({ id: cur.id, url });
          else { const s = upsert({ url, ...draft }); if (s) activeId = s.id; draft = {}; }
        }
      }
      const user = typeof p.torrserverUser === 'string' ? p.torrserverUser : undefined;
      const pass = typeof p.torrserverPass === 'string' ? p.torrserverPass : undefined;
      if (user !== undefined || pass !== undefined) {
        const a = active();
        if (a) upsert({ ...a, ...(user !== undefined ? { user } : {}), ...(pass !== undefined ? { pass } : {}) });
        else draft = { ...draft, ...(user !== undefined ? { user } : {}), ...(pass !== undefined ? { pass } : {}) };
      }
      if (stable([map, activeId === undefined ? null : activeId, draft]) === before) return false;
      save();
      return true;
    },
    /** Adds servers from a file or another device; nothing is deleted and the choice made here is kept. */
    importFrom(src: Record<string, unknown>): boolean {
      const before = stable(map);
      const list = Array.isArray(src.torrservers) ? src.torrservers : [{ url: src.torrserverUrl, user: src.torrserverUser, pass: src.torrserverPass }];
      const had = items().length > 0 && chosen() && !builtIn;
      list.slice(0, 50).forEach((x: unknown) => { const s = cleanServer(x); if (s) upsert({ ...s, name: isObj(x) ? str(x.name) : '' }); });
      if (!had && items().length > 1) { activeId = undefined; builtIn = false; } // let the first reachable one be found
      if (stable(map) === before) return false;
      save();
      return true;
    },
    /** localhost means another machine on every device, so such entries stay here */
    stamped(): SrvMap {
      const out: SrvMap = {};
      Object.keys(map).forEach((k) => { const x = map[k]; if (x.d || (x.s && !isLoopback(x.s.url))) out[k] = x; });
      return out;
    },
    apply(r: SrvMap): boolean {
      let any = false;
      Object.keys(r).forEach((k) => {
        const cur = map[k];
        if (cur && (cur.t > r[k].t || stable(cur) === stable(r[k]))) return;
        if (cur && cur.s && r[k].s && baseOf(cur.s.url) !== baseOf((r[k].s as TorrServerEntry).url)) delete known[k];
        map[k] = r[k];
        any = true;
      });
      if (any && builtIn && items().length > 1) { activeId = undefined; builtIn = false; }
      if (any) save();
      return any;
    },
  };
}
