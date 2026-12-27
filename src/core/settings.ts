import type { Settings } from './types';
import type { Store } from './store';
import { CoreError, arr, isLoopback, isObj, stable, str } from './util';
import { cleanIds, cleanServers, migrateLegacy, newServer, pickActive, sameServer, syncedServers, unionServers, withLocalServers } from './servers';

type Key = keyof Settings;
/** Values that make sense on one device only: never synced, exported or paired. */
export const DEVICE_KEYS: Key[] = ['player', 'syncEnabled', 'activeServer', 'offServers'];
/** The active server seen through the fields of the single-server version. Never stored: computed on read. */
export const LEGACY_KEYS: Key[] = ['torrserverUrl', 'torrserverUser', 'torrserverPass'];
export interface Stamped { v: unknown; t: number }

export const ARCHIVE_INDEXER = { id: 'archive', kind: 'archive' as const, name: 'Internet Archive', url: 'https://archive.org', apiKey: '', enabled: true };

export function defaults(): Settings {
  return {
    language: 'ru-RU', region: 'RU', tmdbKey: '', tmdbProxy: '', omdbKey: '',
    servers: [], activeServer: '', offServers: [],
    torrserverUrl: '', torrserverUser: '', torrserverPass: '',
    indexers: [{ ...ARCHIVE_INDEXER }],
    qbitUrl: '', qbitUser: '', qbitPass: '', qbitCategory: 'homebox',
    playlists: [], player: 'internal', preferQuality: '', preferVoice: '',
    googleClientId: '', googleClientSecret: '', syncEnabled: false,
  };
}
const KEYS = Object.keys(defaults()) as Key[];
// Keys given at build time are used while the user has not entered their own.
const BUILD: Partial<Settings> = {
  tmdbKey: import.meta.env.VITE_TMDB_KEY || '',
  googleClientId: import.meta.env.VITE_GOOGLE_CLIENT_ID || '',
  googleClientSecret: import.meta.env.VITE_GOOGLE_CLIENT_SECRET || '',
};

/** Returns a clean value for the key, or undefined when the input has a wrong shape. */
export function cleanValue(key: string, v: unknown): unknown {
  if (KEYS.indexOf(key as Key) < 0) return undefined;
  if (key === 'syncEnabled') return typeof v === 'boolean' ? v : undefined;
  if (key === 'servers') return cleanServers(v);
  if (key === 'offServers') return cleanIds(v);
  if (key === 'indexers') {
    if (!Array.isArray(v)) return undefined;
    return v.filter((x) => isObj(x) && ['jackett', 'prowlarr', 'torrserver', 'archive'].indexOf(str(x.kind)) >= 0 && str(x.id))
      .map((x) => ({ id: str(x.id), kind: x.kind, name: str(x.name) || str(x.kind), url: str(x.url), apiKey: str(x.apiKey), enabled: x.enabled !== false }));
  }
  if (key === 'playlists') {
    if (!Array.isArray(v)) return undefined;
    return v.filter((x) => isObj(x) && str(x.id) && str(x.url)).map((x) => ({ id: str(x.id), name: str(x.name), url: str(x.url) }));
  }
  return typeof v === 'string' ? v : undefined;
}
/** Addresses like localhost mean a different machine on every device, so they stay local. */
export function isLocalValue(key: string, v: unknown): boolean {
  if (key === 'torrserverUrl' || key === 'qbitUrl') return isLoopback(str(v));
  if (key === 'indexers') return arr(v).some((x) => isObj(x) && isLoopback(str(x.url)));
  return false;
}
/** What of a value may leave the device: localhost servers are cut out of the list instead of holding it back. */
export function syncView(key: string, v: unknown): unknown {
  return key === 'servers' && Array.isArray(v) ? syncedServers(v as Settings['servers']) : v;
}

export interface SettingsBox {
  get(): Settings;
  set(p: Partial<Settings>): void;
  exportJson(): string;
  importJson(s: string): void;
  /** user values with timestamps, for sync */
  stamped(): Record<string, Stamped>;
  applyStamped(r: Record<string, Stamped>): boolean;
}

export function createSettings(store: Store, changed: (local: boolean) => void): SettingsBox {
  const data: Record<string, Stamped> = {};
  const raw = store.read('hb.settings');
  if (isObj(raw)) {
    KEYS.forEach((k) => {
      const e = raw[k];
      if (!isObj(e)) return;
      const v = cleanValue(k, e.v);
      if (v !== undefined) data[k] = { v, t: typeof e.t === 'number' ? e.t : 0 };
    });
  }
  const save = () => store.write('hb.settings', () => data);
  /** The single TorrServer of an older version becomes the first entry of the list, with the old time stamp,
   *  so a list already edited on another device wins over it. */
  const migrate = (src: Record<string, Stamped>): boolean => {
    const u = src.torrserverUrl;
    let done = false;
    if (!data.servers && u && str(u.v)) {
      const srv = migrateLegacy(str(u.v), str(src.torrserverUser && src.torrserverUser.v), str(src.torrserverPass && src.torrserverPass.v));
      if (srv) { data.servers = { v: [srv], t: u.t }; data.activeServer = { v: srv.id, t: u.t }; done = true; }
    }
    LEGACY_KEYS.forEach((k) => { if (data[k]) { delete data[k]; done = true; } });
    return done;
  };
  if (migrate({ ...data })) save();

  const get = (): Settings => {
    const s = defaults() as unknown as Record<string, unknown>;
    KEYS.forEach((k) => { if (data[k]) s[k] = data[k].v; });
    (Object.keys(BUILD) as Key[]).forEach((k) => { if (!s[k]) s[k] = BUILD[k]; });
    const out = JSON.parse(JSON.stringify(s)) as Settings; // a copy: callers may mutate it
    const a = pickActive(out);
    out.torrserverUrl = a ? a.url : ''; out.torrserverUser = a ? a.user : ''; out.torrserverPass = a ? a.pass : '';
    return out;
  };
  /** Writing the old fields edits the active server, or adds the first one. An empty address removes it. */
  const legacy = (p: Partial<Settings>, cur: Settings): Partial<Settings> => {
    if (!LEGACY_KEYS.some((k) => p[k] !== undefined)) return p;
    const q: Partial<Settings> = { ...p };
    LEGACY_KEYS.forEach((k) => delete q[k]);
    const list = q.servers ? cleanServers(q.servers) || [] : cur.servers;
    const a = pickActive({ servers: list, activeServer: q.activeServer !== undefined ? q.activeServer : cur.activeServer, offServers: cur.offServers });
    const url = p.torrserverUrl !== undefined ? str(p.torrserverUrl).trim() : a ? a.url : '';
    if (a && p.torrserverUrl !== undefined && !url) { q.servers = list.filter((x) => x.id !== a.id); return q; }
    if (a) {
      q.servers = list.map((x) => (x.id !== a.id ? x : { ...x, url, user: p.torrserverUser !== undefined ? str(p.torrserverUser) : x.user, pass: p.torrserverPass !== undefined ? str(p.torrserverPass) : x.pass }));
    } else if (url) {
      const same = list.filter((x) => sameServer(x.url, url))[0];
      const n = same || newServer({ url, user: str(p.torrserverUser), pass: str(p.torrserverPass) }, list);
      if (!same) q.servers = list.concat(n);
      q.activeServer = n.id;
      if (cur.offServers.indexOf(n.id) >= 0) q.offServers = cur.offServers.filter((x) => x !== n.id);
    }
    return q;
  };
  const set = (p0: Partial<Settings>) => {
    const cur = get();
    const p = legacy(p0, cur);
    let any = false;
    (Object.keys(p) as Key[]).forEach((k) => {
      if (LEGACY_KEYS.indexOf(k) >= 0) return;
      const v = cleanValue(k, p[k]);
      if (v === undefined || stable(v) === stable(cur[k])) return;
      data[k] = { v: JSON.parse(JSON.stringify(v)), t: Math.max(Date.now(), (data[k] ? data[k].t : 0) + 1) };
      any = true;
    });
    if (any) { save(); changed(true); }
  };

  return {
    get, set,
    exportJson() {
      const s = get() as unknown as Record<string, unknown>;
      DEVICE_KEYS.concat(LEGACY_KEYS).forEach((k) => delete s[k]);
      return JSON.stringify({
        app: 'homebox', kind: 'settings', v: 1, containsSecrets: true,
        warning: 'Внимание: файл содержит пароли и ключи доступа. Не публикуйте его и не пересылайте посторонним.',
        settings: s,
      }, null, 2);
    },
    importJson(text) {
      let o: unknown;
      try { o = JSON.parse(text.replace(/^\uFEFF/, '')); } catch { throw new CoreError('Это не файл настроек: не удалось прочитать JSON', 'format'); }
      if (!isObj(o) || o.app !== 'homebox' || !isObj(o.settings)) throw new CoreError('Это не файл настроек «Хоум Бокс Лампа»', 'format');
      const p: Record<string, unknown> = {};
      const src = o.settings;
      Object.keys(src).forEach((k) => { if (DEVICE_KEYS.indexOf(k as Key) < 0) p[k] = src[k]; });
      // a file of the single-server version has only the old fields; a newer one has the list
      if (p.servers !== undefined) LEGACY_KEYS.forEach((k) => delete p[k]);
      const inc = p.servers !== undefined ? cleanServers(p.servers) : undefined;
      if (inc) p.servers = unionServers(get().servers, inc);
      set(p as Partial<Settings>);
    },
    stamped() {
      const out: Record<string, Stamped> = {};
      Object.keys(data).forEach((k) => {
        if (DEVICE_KEYS.indexOf(k as Key) < 0 && !isLocalValue(k, data[k].v)) out[k] = { v: syncView(k, data[k].v), t: data[k].t };
      });
      return out;
    },
    applyStamped(r) {
      let any = false;
      const old: Record<string, Stamped> = {};
      Object.keys(r).forEach((k) => {
        if (DEVICE_KEYS.indexOf(k as Key) >= 0) return;
        if (LEGACY_KEYS.indexOf(k as Key) >= 0) { if (isObj(r[k]) && !isLocalValue(k, r[k].v)) old[k] = { v: str(r[k].v), t: Number(r[k].t) || 0 }; return; }
        let v = cleanValue(k, r[k].v);
        const cur = data[k];
        if (v === undefined || isLocalValue(k, v)) return;
        if (k === 'servers') v = withLocalServers(syncedServers(v as Settings['servers']), cur ? cur.v as Settings['servers'] : []);
        if (cur && (cur.t > r[k].t || (cur.t === r[k].t && stable(syncView(k, cur.v)) === stable(syncView(k, v))))) return;
        data[k] = { v, t: r[k].t };
        any = true;
      });
      if (migrate(old)) any = true; // a device that still runs the single-server version
      if (any) { save(); changed(false); }
      return any;
    },
  };
}
