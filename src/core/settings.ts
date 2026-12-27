import type { Settings } from './types';
import type { Store } from './store';
import { CoreError, arr, isLoopback, isObj, stable, str } from './util';

type Key = keyof Settings;
/** Values that make sense on one device only: never synced, exported or paired. */
export const DEVICE_KEYS: Key[] = ['player', 'syncEnabled'];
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

  const get = (): Settings => {
    const s = defaults() as unknown as Record<string, unknown>;
    KEYS.forEach((k) => { if (data[k]) s[k] = data[k].v; });
    (Object.keys(BUILD) as Key[]).forEach((k) => { if (!s[k]) s[k] = BUILD[k]; });
    return JSON.parse(JSON.stringify(s)) as Settings; // a copy: callers may mutate it
  };
  const set = (p: Partial<Settings>) => {
    const cur = get();
    let any = false;
    (Object.keys(p) as Key[]).forEach((k) => {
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
      DEVICE_KEYS.forEach((k) => delete s[k]);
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
      set(p as Partial<Settings>);
    },
    stamped() {
      const out: Record<string, Stamped> = {};
      Object.keys(data).forEach((k) => {
        if (DEVICE_KEYS.indexOf(k as Key) < 0 && !isLocalValue(k, data[k].v)) out[k] = data[k];
      });
      return out;
    },
    applyStamped(r) {
      let any = false;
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
