// Chromium 63 (Tizen 5.0) lacks these; Preact 11 calls queueMicrotask and core APIs take AbortSignal.
const w = window as any;
if (!w.queueMicrotask) w.queueMicrotask = (f: () => void) => { Promise.resolve().then(f); };
if (!w.globalThis) w.globalThis = w;
if (!w.AbortController) {
  class Sig {
    aborted = false; onabort: null | (() => void) = null; reason: unknown; private ls: (() => void)[] = [];
    addEventListener(_: string, f: () => void) { this.ls.push(f); }
    removeEventListener(_: string, f: () => void) { this.ls = this.ls.filter((x) => x !== f); }
    throwIfAborted() { if (this.aborted) throw this.reason; }
    fire() {
      if (this.aborted) return;
      this.aborted = true;
      const e = new Error('Aborted'); e.name = 'AbortError'; this.reason = e;
      if (this.onabort) this.onabort();
      this.ls.slice().forEach((f) => f());
    }
  }
  w.AbortSignal = Sig;
  w.AbortController = class { signal = new Sig(); abort() { this.signal.fire(); } };
}
export {};
