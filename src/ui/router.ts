import type { Card, MediaRef, PersonRef } from '../core/types';

export type RootName = 'home' | 'catalog' | 'search' | 'channels' | 'downloads' | 'my' | 'settings';
export type Route =
  | { name: RootName; section?: string }
  | { name: 'onboarding' }
  | { name: 'profiles'; start?: boolean }
  | { name: 'grid'; rowId: string; title: string }
  | { name: 'title'; ref: MediaRef; card?: Card }
  | { name: 'person'; person: PersonRef }
  | { name: 'torrents'; card: Card; season?: number; episode?: number; mode?: 'watch' | 'download' }
  | { name: 'files'; title: string; link?: string; hash?: string; card?: Card; season?: number; episode?: number; fileIndex?: number };
export type Entry = Route & { key: number };

const ROOTS = ['home', 'catalog', 'search', 'channels', 'downloads', 'my', 'settings'];
let seq = 1, keep = 3, useHistory = false;
let roots: Entry[] = [], stack: Entry[] = [];
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());

export const router = {
  init(r: Route, o: { keepRoots: number; browserHistory: boolean }) {
    keep = o.keepRoots; useHistory = o.browserHistory;
    const e = { ...r, key: seq++ } as Entry;
    roots = ROOTS.indexOf(r.name) >= 0 ? [e] : []; stack = [e];
    if (useHistory) {
      try { history.replaceState({ d: 1 }, ''); } catch { useHistory = false; }
      window.addEventListener('popstate', (ev) => { const d = (ev.state && ev.state.d) || 1; if (d < stack.length) { stack = stack.slice(0, d); emit(); } });
    }
  },
  current: () => stack[stack.length - 1],
  depth: () => stack.length,
  rootName: (): string => stack[0].name,
  /** Mounted entries: cached roots plus the visible stack (last 6). */
  mounted(): Entry[] { const s = stack.slice(-6); return roots.filter((r) => s.indexOf(r) < 0).concat(s).sort((a, b) => a.key - b.key); },
  push(r: Route) {
    stack = stack.concat({ ...r, key: seq++ } as Entry);
    if (useHistory) history.pushState({ d: stack.length }, '');
    emit();
  },
  replace(r: Route) { stack = stack.slice(0, -1).concat({ ...r, key: seq++ } as Entry); emit(); },
  back(): boolean {
    if (stack.length < 2) return false;
    if (useHistory && history.state && history.state.d === stack.length) history.back();
    else { stack = stack.slice(0, -1); emit(); }
    return true;
  },
  root(name: RootName, section?: string) {
    let e = roots.filter((r) => r.name === name)[0];
    if (!e || section) { roots = roots.filter((r) => r !== e); e = { name, section, key: seq++ } as Entry; }
    roots = roots.filter((r) => r !== e).concat(e);
    while (roots.length > keep) { const i = roots[0].name === 'home' ? 1 : 0; roots.splice(i, 1); }
    if (useHistory) history.replaceState({ d: 1 }, '');
    stack = [e]; emit();
  },
  sub(f: () => void) { subs.add(f); return () => { subs.delete(f); }; },
};
