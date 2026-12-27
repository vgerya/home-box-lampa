import { createContext } from 'preact';
import type { ComponentChildren } from 'preact';
import { useContext, useEffect, useReducer, useRef, useState } from 'preact/hooks';
import type { Core, Settings } from '../core/types';
import { errText } from './util';

export let core: Core;
export type Layout = 'tv' | 'desk' | 'phone';
export const ui: { layout: Layout; tv: boolean } = { layout: 'desk', tv: false };
const layoutSubs = new Set<() => void>();
export function initStore(c: Core, force?: Layout) {
  core = c;
  const calc = () => {
    const l: Layout = force || (c.platform.id === 'tizen' ? 'tv' : window.innerWidth < 700 ? 'phone' : 'desk');
    if (l === ui.layout && document.documentElement.classList.contains(l)) return;
    ui.layout = l; ui.tv = l === 'tv';
    const h = document.documentElement.classList;
    h.remove('tv', 'desk', 'phone'); h.add(l);
    layoutSubs.forEach((f) => f());
  };
  calc();
  window.addEventListener('resize', calc);
  (['settings', 'library', 'sync'] as const).forEach((ev) => c.on(ev, () => { version[ev]++; }));
  c.on('settings', () => { const k = catKey(); if (k !== lastCat) { lastCat = k; cache.clear(); bump(); } });
  lastCat = catKey();
}
const catKey = () => { const s = core.settings.get(); return [s.tmdbKey, s.tmdbProxy, s.omdbKey, s.language, s.region].join('|'); };
let lastCat = '';

export const useForce = () => useReducer<number, void>((n) => n + 1, 0)[1] as () => void;
export function useLayout(): Layout { const f = useForce(); useEffect(() => { layoutSubs.add(f); return () => { layoutSubs.delete(f); }; }, []); return ui.layout; }
const version = { settings: 0, library: 0, sync: 0 };
export function useCore(ev: 'settings' | 'library' | 'sync') {
  const f = useForce(), seen = version[ev];
  // effects run after painting: a change that happened in between would be lost
  useEffect(() => { if (version[ev] !== seen) f(); return core.on(ev, () => f()); }, [ev]);
}
export function useSettings(): Settings { useCore('settings'); return core.settings.get(); }

/** false while a screen is kept mounted underneath another one */
export const Active = createContext(true);
export const useActive = () => useContext(Active);

interface Hit { t: number; data?: unknown; p?: Promise<unknown> }
const cache = new Map<string, Hit>();
const bumps = new Set<() => void>();
const bump = () => bumps.forEach((f) => f());
export interface Q<T> { data?: T; error?: string; loading: boolean; reload(): void }
/** Small cached query. Stale data stays visible while it refreshes. key=null skips. */
export function useQuery<T>(key: string | null, fn: () => Promise<T>, ttl = 600000): Q<T> {
  const force = useForce();
  const [err, setErr] = useState<{ k: string | null; m: string } | null>(null);
  const [n, setN] = useState(0);
  const live = useRef(true);
  useEffect(() => { live.current = true; const b = () => setN((x) => x + 1); bumps.add(b); return () => { live.current = false; bumps.delete(b); }; }, []);
  useEffect(() => {
    if (!key) return;
    let h = cache.get(key);
    if (h && !h.p && Date.now() - h.t < ttl) return;
    if (!h) { h = { t: 0 }; if (cache.size > 80) cache.delete(cache.keys().next().value as string); cache.set(key, h); }
    const hit = h;
    if (!hit.p) hit.p = fn().then((d) => { hit.data = d; hit.t = Date.now(); hit.p = undefined; }, (e) => { hit.p = undefined; throw e; });
    let on = true;
    setErr(null);
    hit.p.then(() => { if (on && live.current) force(); }, (e) => { if (on && live.current) setErr({ k: key, m: errText(e) }); });
    return () => { on = false; };
  }, [key, n]);
  const h = key ? cache.get(key) : undefined;
  const error = err && err.k === key ? err.m : undefined;
  return { data: h && (h.data as T), error, loading: !!key && !error && !(h && h.data !== undefined), reload: () => { if (key) { const c = cache.get(key); if (c) c.t = 0; } setErr(null); setN((x) => x + 1); } };
}

export interface Toast { id: number; text: string; kind: 'ok' | 'bad' | 'info' }
export const overlays: { toasts: Toast[]; dialogs: { id: number; close: () => void; node: (close: () => void) => ComponentChildren }[] } = { toasts: [], dialogs: [] };
const oSubs = new Set<() => void>();
const oEmit = () => oSubs.forEach((f) => f());
let oid = 1;
export function useOverlays() { const f = useForce(); useEffect(() => { oSubs.add(f); return () => { oSubs.delete(f); }; }, []); return overlays; }
export function toast(text: string, kind: Toast['kind'] = 'ok') {
  const t = { id: oid++, text, kind };
  overlays.toasts = overlays.toasts.slice(-1).concat(t); oEmit();
  setTimeout(() => { overlays.toasts = overlays.toasts.filter((x) => x !== t); oEmit(); }, kind === 'bad' ? 7000 : 3500);
}
/** Imperative dialog; returns a closer. */
export function dialog(node: (close: () => void) => ComponentChildren): () => void {
  const id = oid++;
  const close = () => { overlays.dialogs = overlays.dialogs.filter((d) => d.id !== id); oEmit(); };
  overlays.dialogs = overlays.dialogs.concat({ id, close, node }); oEmit();
  return close;
}
