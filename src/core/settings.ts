import type { Settings } from './types';
import type { Store } from './store';
import { type Servers, type SrvMap, createServers } from './servers';
import { CoreError, arr, isLoopback, isObj, stable, str } from './util';

type Key = keyof Settings;
/** Values that make sense on one device only: never synced, exported or paired. */
export const DEVICE_KEYS: Key[] = ['player', 'syncEnabled', 'torrserverId'];
/** Kept in the server list (servers.ts), not among the plain values. */
const SERVER_KEYS: Key[] = ['torrservers', 'torrserverId', 'torrserverUrl', 'torrserverUser', 'torrserverPass'];
export interface Stamped { v: unknown; t: number }

export const ARCHIVE_INDEXER = { id: 'archive', kind: 'archive' as const, name: 'Internet Archive', url: 'https://archive.org', apiKey: '', enabled: true };

export function defaults(): Settings {
  return {
    language: 'ru-RU', region: 'RU', tmdbKey: '', tmdbProxy: '', omdbKey: '',
    torrserverUrl: '', torrserverUser: '', torrserverPass: '',
    indexers: [{ ...ARCHIVE_INDEXER }],
    qbitUrl: '', qbitUser: '', qbitPass: '', qbitCategory: 'homebox',
    playlists: [], player: 'internal', preferQuality: '', preferVoice: '',
    googleClientId: '', googleClientSecret: '', syncEnabled: false,
  };
}
const KEYS = (Object.keys(defaults()) as Key[]).filter((k) => SERVER_KEYS.indexOf(k) < 0);
// Keys given at build time are used while the user has not entered their own.
const BUILD: Partial<Settings> = {
  tmdbKey: import.meta.env.VITE_TMDB_KEY || '',
  googleClientId: import.meta.env.VITE_GOOGLE_CLIENT_ID || '',
  googleClientSecret: import.meta.env.VITE_GOOGLE_CLIENT_SECRET || '',
};
/** Home qBittorrent of a build made for one household. Unlike a key it gives way even to an address that was cleared on purpose. */
const builtInQbit = (): string => String(import.meta.env.VITE_QBIT_URL || '').trim();

/** Returns a clean value for the key, or undefined when the input has a wrong shape. */
export function cleanValue(key: string, v: unknown): unknown {
  if (KEYS.indexOf(key as Key) < 0) return undefined;
  if (key === 'syncEnabled') return typeof v === 'boolean' ? v : undefined;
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
  if (key === 'qbitUrl') return isLoopback(str(v));
  if (key === 'indexers') return arr(v).some((x) => isObj(x) && isLoopback(str(x.url)));
  return false;
}

export interface SettingsBox {
  get(): Settings;
  set(p: Partial<Settings>): void;
  exportJson(): string;
  importJson(s: string): void;
  /** user values with timestamps, for sync */
  stamped(): Record<string, Stamped>;
  applyStamped(r: Record<string, Stamped>, servers?: SrvMap): boolean;
  servers: Servers;
  /** tells listeners that the server list or the active server has changed */
  serversChanged(local: boolean): void;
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
  const servers = createServers(store, isObj(raw) ? raw : {});
  const save = () => store.write('hb.settings', () => data);

  const get = (): Settings => {
    const s = defaults() as unknown as Record<string, unknown>;
    KEYS.forEach((k) => { if (data[k]) s[k] = data[k].v; });
    (Object.keys(BUILD) as Key[]).forEach((k) => { if (!s[k]) s[k] = BUILD[k]; });
    if (!data.qbitUrl) s.qbitUrl = builtInQbit();
    Object.assign(s, servers.mirror(), { torrservers: servers.items(), torrserverId: servers.activeId() });
    return JSON.parse(JSON.stringify(s)) as Settings; // a copy: callers may mutate it
  };
  /** Returns whether listeners have been told about a change. */
  const setPlain = (p: Partial<Settings>, other = false): boolean => {
    const cur = get();
    let any = other;
    (Object.keys(p) as Key[]).forEach((k) => {
      const v = cleanValue(k, p[k]);
      if (v === undefined || stable(v) === stable(cur[k])) return;
      data[k] = { v: JSON.parse(JSON.stringify(v)), t: Math.max(Date.now(), (data[k] ? data[k].t : 0) + 1) };
      any = true;
    });
    if (any) { save(); changed(true); }
    return any;
  };
  const set = (p: Partial<Settings>) => { setPlain(p, servers.set(p)); };

  return {
    get, set, servers,
    serversChanged: (local) => changed(local),
    exportJson() {
      const s = get() as unknown as Record<string, unknown>;
      DEVICE_KEYS.forEach((k) => delete s[k]);
      if (!data.qbitUrl && builtInQbit()) delete s.qbitUrl; // it must not replace an address chosen on another device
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
      const list = servers.importFrom(src);
      SERVER_KEYS.forEach((k) => delete p[k]);
      if (!setPlain(p as Partial<Settings>) && list) changed(true);
    },
    stamped() {
      const out: Record<string, Stamped> = {};
      Object.keys(data).forEach((k) => {
        if (DEVICE_KEYS.indexOf(k as Key) < 0 && !isLocalValue(k, data[k].v)) out[k] = data[k];
      });
      return out;
    },
    applyStamped(r, list) {
      let any = list ? servers.apply(list) : false;
      Object.keys(r).forEach((k) => {
        if (DEVICE_KEYS.indexOf(k as Key) >= 0) return;
        const v = cleanValue(k, r[k].v);
        const cur = data[k];
        if (v === undefined || isLocalValue(k, v)) return;
        if (cur && (cur.t > r[k].t || (cur.t === r[k].t && stable(cur.v) === stable(v)))) return;
        data[k] = { v, t: r[k].t };
        any = true;
      });
      if (any) { save(); changed(false); }
      return any;
    },
  };
}
