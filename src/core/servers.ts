// The list of TorrServers. Pure helpers used by settings and sync, plus the Core['servers'] part.
import type { Core, ServerHealth, ServerView, Settings, TServer } from './types';
import { arr, endpoint, hashStr, isLoopback, isObj, str } from './util';

export const TS_PORT = 8090;
const DEFAULT_NAME = 'TorrServer';

/** Comparable form of an address: "192.168.1.5" and "http://192.168.1.5:8090/" are the same server. */
export function serverBase(url: string): string {
  const e = endpoint(url, TS_PORT);
  return e ? e.base.toLowerCase() : '';
}
export const sameServer = (a: string, b: string) => !!serverBase(a) && serverBase(a) === serverBase(b);

/** Derived from the address, so two devices that add the same server get the same id and the lists merge cleanly. */
export function serverId(url: string, taken: string[] = []): string {
  const base = 'ts' + hashStr(serverBase(url) || url);
  let id = base, n = 1;
  while (taken.indexOf(id) >= 0) id = base + '-' + ++n;
  return id;
}

export function cleanServers(v: unknown): TServer[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const seen: Record<string, true> = {};
  const out: TServer[] = [];
  v.forEach((x) => {
    if (!isObj(x) || !str(x.id) || seen[str(x.id)]) return;
    seen[str(x.id)] = true;
    out.push({ id: str(x.id), name: str(x.name).trim().slice(0, 40) || DEFAULT_NAME, url: str(x.url).trim(), user: str(x.user), pass: str(x.pass) });
  });
  return out;
}
export function cleanIds(v: unknown): string[] | undefined {
  if (!Array.isArray(v)) return undefined;
  return arr(v).map(str).filter((x, i, a) => x && a.indexOf(x) === i);
}

/** "localhost" is a different machine on every device: such servers never leave this one. */
export const isLocalServer = (s: TServer) => isLoopback(s.url);
export const syncedServers = (list: TServer[]) => list.filter((s) => !isLocalServer(s));
/** A list that came from another device replaces ours, but our own localhost servers stay. */
export function withLocalServers(remote: TServer[], cur: TServer[]): TServer[] {
  const ids = remote.map((s) => s.id);
  return remote.concat(cur.filter((s) => isLocalServer(s) && ids.indexOf(s.id) < 0));
}
/** Union for import and pairing: incoming entries win, nothing of ours is lost. */
export function unionServers(cur: TServer[], incoming: TServer[]): TServer[] {
  const out = cur.slice();
  incoming.forEach((s) => {
    const i = out.findIndex((x) => x.id === s.id || sameServer(x.url, s.url));
    if (i >= 0) out[i] = { ...s, id: out[i].id }; else out.push(s);
  });
  return out;
}

/** The chosen server when it exists and is on here; otherwise the first enabled one. */
export function pickActive(s: Pick<Settings, 'servers' | 'activeServer' | 'offServers'>): TServer | null {
  const on = s.servers.filter((x) => s.offServers.indexOf(x.id) < 0 && x.url);
  return on.filter((x) => x.id === s.activeServer)[0] || on[0] || null;
}

export function defaultName(url: string, list: TServer[]): string {
  const host = (() => { try { return new URL(endpoint(url, TS_PORT)!.base).hostname; } catch { return ''; } })();
  if (!list.length) return DEFAULT_NAME;
  if (isLoopback(url)) return 'Это устройство';
  return host ? DEFAULT_NAME + ' ' + host : DEFAULT_NAME + ' ' + (list.length + 1);
}
export function newServer(p: { name?: string; url: string; user?: string; pass?: string }, list: TServer[]): TServer {
  const url = p.url.trim();
  return { id: serverId(url, list.map((x) => x.id)), name: (p.name || '').trim().slice(0, 40) || defaultName(url, list), url, user: p.user || '', pass: p.pass || '' };
}

/** The former single-server settings become the first entry of the list. */
export function migrateLegacy(url: string, user: string, pass: string): TServer | null {
  if (!url.trim()) return null;
  return newServer({ name: DEFAULT_NAME, url, user, pass }, []);
}

export interface ServersDeps {
  settings: { get(): Settings; set(p: Partial<Settings>): void };
  /** Health of one server: never rejects except on abort. */
  probe(s: TServer, signal?: AbortSignal): Promise<ServerHealth>;
  changed(): void;
}
export function createServers(deps: ServersDeps) {
  const { settings } = deps;
  const health: Record<string, ServerHealth> = {};
  const view = (s: Settings, x: TServer, act: TServer | null): ServerView => ({ ...x, active: !!act && act.id === x.id, enabled: s.offServers.indexOf(x.id) < 0, local: isLocalServer(x) });
  const find = (id: string) => settings.get().servers.filter((x) => x.id === id)[0];
  const note = (id: string, h: ServerHealth) => { health[id] = h; deps.changed(); };

  const api: Core['servers'] = {
    list() { const s = settings.get(), a = pickActive(s); return s.servers.map((x) => view(s, x, a)); },
    active() { const s = settings.get(), a = pickActive(s); return a ? view(s, a, a) : null; },
    setActive(id) {
      const s = settings.get();
      if (!find(id)) return;
      settings.set({ activeServer: id, offServers: s.offServers.filter((x) => x !== id) });
    },
    add(p) {
      const s = settings.get();
      const same = s.servers.filter((x) => sameServer(x.url, p.url))[0];
      if (same) return view(s, same, pickActive(s));
      const n = newServer(p, s.servers);
      settings.set({ servers: s.servers.concat(n) });
      const after = settings.get();
      return view(after, n, pickActive(after));
    },
    update(id, p) {
      const s = settings.get();
      const changedUrl = p.url !== undefined && !sameServer(p.url, (find(id) || { url: '' }).url);
      settings.set({ servers: s.servers.map((x) => (x.id === id ? { ...x, ...p, id } : x)) });
      if (changedUrl || p.user !== undefined || p.pass !== undefined) { delete health[id]; deps.changed(); }
    },
    remove(id) {
      const s = settings.get();
      settings.set({ servers: s.servers.filter((x) => x.id !== id), offServers: s.offServers.filter((x) => x !== id), ...(s.activeServer === id ? { activeServer: '' } : {}) });
      delete health[id];
    },
    setEnabled(id, on) {
      const s = settings.get();
      const off = s.offServers.filter((x) => x !== id);
      settings.set({ offServers: on ? off : off.concat(id) });
    },
    async check(id, signal) {
      const x = find(id);
      if (!x) return { state: 'offline', message: 'Сервера больше нет в списке', at: Date.now() };
      const h = await deps.probe(x, signal);
      note(id, h);
      return h;
    },
    health: (id) => health[id],
    async alternative(exceptId, signal) {
      const s = settings.get(), a = pickActive(s);
      const skip = exceptId || (a && a.id);
      const cands = s.servers.filter((x) => x.id !== skip && x.url && s.offServers.indexOf(x.id) < 0);
      const res = await Promise.all(cands.map((x) => api.check(x.id, signal).then((h) => ({ x, h }))));
      const ok = res.filter((r) => r.h.state === 'online').sort((p, q) => (p.h.latency || 0) - (q.h.latency || 0))[0];
      return ok ? { server: view(settings.get(), ok.x, pickActive(settings.get())), health: ok.h } : null;
    },
  };
  return { api, note };
}
