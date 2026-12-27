/** Small persistent JSON store over localStorage. Survives a missing, blocked or full storage. */
export interface Store {
  read(key: string): unknown;
  write(key: string, get: () => unknown, now?: boolean): void;
  remove(key: string): void;
  flush(): void;
  dispose(): void;
}
export function createStore(delay = 400): Store {
  let ls: Storage | null = null;
  try { ls = localStorage || null; } catch { /* storage is blocked: keep everything in memory */ }
  const mem: Record<string, string> = {};
  const pending = new Map<string, () => unknown>();
  let timer: ReturnType<typeof setTimeout> | null = null;

  const save = (key: string, get: () => unknown) => {
    const s = JSON.stringify(get());
    mem[key] = s;
    try { if (ls) ls.setItem(key, s); } catch { /* quota: the in-memory copy still works for this run */ }
  };
  const flush = () => {
    if (timer) { clearTimeout(timer); timer = null; }
    const jobs = Array.from(pending.entries());
    pending.clear();
    jobs.forEach(([k, g]) => save(k, g));
  };
  const onHide = () => flush();
  if (typeof window !== 'undefined' && window.addEventListener) window.addEventListener('pagehide', onHide);
  if (typeof document !== 'undefined' && document.addEventListener) document.addEventListener('visibilitychange', onHide);

  return {
    read(key) {
      let s: string | null = null;
      try { s = ls ? ls.getItem(key) : null; } catch { /* fall through to memory */ }
      if (s === null || s === undefined) s = mem[key] === undefined ? null : mem[key];
      if (s === null) return undefined;
      try { return JSON.parse(s); } catch { return undefined; }
    },
    write(key, get, now) {
      if (now) { pending.delete(key); save(key, get); return; }
      pending.set(key, get);
      if (!timer) timer = setTimeout(flush, delay);
    },
    remove(key) {
      pending.delete(key); delete mem[key];
      try { if (ls) ls.removeItem(key); } catch { /* nothing to remove */ }
    },
    flush,
    dispose() {
      flush();
      if (typeof window !== 'undefined' && window.removeEventListener) window.removeEventListener('pagehide', onHide);
      if (typeof document !== 'undefined' && document.removeEventListener) document.removeEventListener('visibilitychange', onHide);
    },
  };
}
