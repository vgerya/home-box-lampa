// Spatial navigation over real DOM focus. Focusables carry data-f; groups carry data-group.
//  data-lock="lrud" arrows in those directions never leave the group
//  data-mem        entering the group restores its last focused element
//  data-af         preferred initial focus in a screen/modal
//  data-left/right selector of the group that key leads to when nothing is directly beside
//  data-snap       (inside a y-scroller) section top is aligned to the scroller top
//  data-k          stable key, lets focus survive a re-render that replaces the node
//  data-wait       never the first focus of a screen while its content is loading
type Dir = 'left' | 'right' | 'up' | 'down';
const F = '[data-f]:not([disabled])';
const last = new WeakMap<Element, { el: HTMLElement; key: string; rect: ClientRect; grp: Element | null }>();
const modals: { el: HTMLElement; back: () => void; from: Element | null }[] = [];
let kb = false, always = false, suspended = false, lastBack = 0;
let onBackFn: () => boolean = () => false;

export const smooth = { on: true };
export const isKb = () => kb;
export const suspend = (v: boolean) => { suspended = v; };
export const isSuspended = () => suspended;
const root = () => document.documentElement;
const setKb = (v: boolean) => { if (kb !== v) { kb = v; root().classList.toggle('kb', v); } };
const screen = () => document.querySelector<HTMLElement>('[data-screen="active"]');
const scope = () => (modals.length ? modals[modals.length - 1].el : screen());
const visible = (el: Element) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
const all = (el: Element | null) => (el ? Array.prototype.slice.call(el.querySelectorAll(F)) as HTMLElement[] : []);

export function pushModal(el: HTMLElement, back: () => void) {
  const m = { el, back, from: document.activeElement };
  modals.push(m);
  ensureFocus(true);
  return () => {
    const i = modals.indexOf(m);
    if (i >= 0) modals.splice(i, 1);
    const f = m.from as HTMLElement | null;
    if (f && f !== document.body && document.contains(f)) focusEl(f, false);
    else ensureFocus();
  };
}

export function focusEl(el: HTMLElement, scroll = true, jump = false) {
  // preventScroll is unknown to Chromium 63, so scroll offsets are put back by hand.
  const saved: [HTMLElement, number, number][] = [];
  for (let p = el.parentElement; p; p = p.parentElement) if (p.dataset.scroll) saved.push([p, p.scrollLeft, p.scrollTop]);
  el.focus({ preventScroll: true });
  saved.forEach(([p, x, y]) => { if (p.scrollLeft !== x) p.scrollLeft = x; if (p.scrollTop !== y) p.scrollTop = y; });
  if (scroll) reveal(el, jump);
}

function scrollTo(p: HTMLElement, axis: 'x' | 'y', to: number, jump: boolean) {
  const cur = axis === 'x' ? p.scrollLeft : p.scrollTop;
  to = Math.max(0, Math.min(to, axis === 'x' ? p.scrollWidth - p.clientWidth : p.scrollHeight - p.clientHeight));
  if (Math.abs(cur - to) < 2) return;
  const behavior = jump || !smooth.on ? 'auto' : 'smooth';
  p.scrollTo(axis === 'x' ? { left: to, behavior } : { top: to, behavior });
}

export function reveal(el: HTMLElement, jump = false) {
  const r = el.getBoundingClientRect();
  for (let p = el.parentElement; p; p = p.parentElement) {
    const ax = p.dataset.scroll;
    if (!ax) continue;
    const b = p.getBoundingClientRect();
    if (ax === 'x') {
      const pad = Math.min(b.width * 0.12, 180), l = r.left - b.left, rr = r.right - b.left;
      if (l < pad) scrollTo(p, 'x', p.scrollLeft + l - pad - 40, jump);
      else if (rr > b.width - pad) scrollTo(p, 'x', p.scrollLeft + rr - b.width + pad, jump);
    } else {
      const sn = el.closest('[data-snap]');
      if (sn && p.contains(sn) && always) {
        scrollTo(p, 'y', p.scrollTop + sn.getBoundingClientRect().top - b.top, jump);
      } else {
        const t = r.top - b.top, bt = r.bottom - b.top, m = b.height * 0.2;
        if (t < m) { const to = p.scrollTop + t - m; scrollTo(p, 'y', to < b.height * 0.25 ? 0 : to, jump); }
        else if (bt > b.height - m) scrollTo(p, 'y', Math.min(p.scrollTop + t - m / 2, p.scrollTop + bt - b.height + m), jump);
      }
      return;
    }
  }
}

function pick(from: ClientRect, dir: Dir, list: HTMLElement[], skip: Element | null): HTMLElement | null {
  let best: HTMLElement | null = null, bs = 1e9;
  const v = dir === 'up' || dir === 'down';
  for (const el of list) {
    if (el === skip) continue;
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) continue;
    const slack = v ? Math.min(from.height, r.height) * 0.4 : Math.min(from.width, r.width) * 0.4;
    let gap: number;
    if (dir === 'down') gap = r.top - from.bottom; else if (dir === 'up') gap = from.top - r.bottom;
    else if (dir === 'right') gap = r.left - from.right; else gap = from.left - r.right;
    if (gap < -slack) continue;
    const a1 = v ? from.left : from.top, a2 = v ? from.right : from.bottom, b1 = v ? r.left : r.top, b2 = v ? r.right : r.bottom;
    const off = Math.max(0, b1 - a2, a1 - b2);
    if (!v && off > from.height * 0.25) continue; // sideways never jumps to a distant line
    const mid = Math.min(Math.abs((a1 + a2) / 2 - (b1 + b2) / 2), Math.abs(a1 - b1)); // left-aligned layouts read by their left edge
    const s = Math.max(0, gap) + off * (v ? 0.6 : 2) + mid * 0.05;
    if (s < bs) { bs = s; best = el; }
  }
  return best;
}

export function move(dir: Dir, repeat = false): boolean {
  const sc = scope();
  const cur = document.activeElement as HTMLElement | null;
  const inScope = cur && cur !== document.body && (modals.length ? sc && sc.contains(cur) : true) && visible(cur);
  if (!inScope) return ensureFocus(true);
  const from = cur!.getBoundingClientRect();
  const ax = dir === 'left' || dir === 'right' ? 'x' : 'y';
  const group = cur!.closest<HTMLElement>('[data-group]');
  let next: HTMLElement | null = null;
  if (group) {
    next = pick(from, dir, all(group), cur);
    if (!next && (group.dataset.lock || '').indexOf(dir[0]) >= 0) return true;
    // a row of buttons inside a locked panel: the panel's lock still holds (settings: Up must not jump to the side menu)
    for (let a = group.parentElement && group.parentElement.closest<HTMLElement>('[data-group]'); a && !next; a = a.parentElement && a.parentElement.closest<HTMLElement>('[data-group]')) {
      if ((a.dataset.lock || '').indexOf(dir[0]) < 0) continue;
      next = pick(from, dir, all(a), cur);
      if (!next) return true;
    }
  }
  if (!next) {
    const bars = modals.length ? [] : (Array.prototype.slice.call(document.querySelectorAll('[data-bar]')) as HTMLElement[]);
    const inBar = bars.filter((b) => b.contains(cur!))[0];
    if (inBar) {
      const m = sc && last.get(sc), out = { left: 'right', right: 'left', up: 'down', down: 'up' }[inBar.dataset.bar as Dir];
      if (dir === out) {
        const on = (e: HTMLElement) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.bottom > 0 && r.top < innerHeight; };
        next = m && sc!.contains(m.el) && on(m.el) ? m.el : all(sc).filter(on)[0] || null;
        if (next) focusEl(next, true, repeat);
        return true;
      }
    }
    else {
      next = pick(from, dir, all(sc), cur);
      if (!next && group && group.dataset[dir]) { const g = sc!.querySelector(group.dataset[dir]!); next = g && (g.querySelector<HTMLElement>('[data-current]') || all(g)[0]); }
      if (!next) for (const b of bars) if (b.dataset.bar === dir) next = next || b.querySelector<HTMLElement>('[data-current]') || all(b)[0] || null;
    }
    if (next) {
      const g = next.closest<HTMLElement>('[data-group]');
      // memory applies when entering a group from outside; leaving a nested group (a row of buttons
      // inside a locked panel) for its own parent must not snap back to the element we are leaving
      if (g && g !== group && !g.contains(cur) && g.dataset.mem != null) {
        const m = last.get(g), own = g.querySelector<HTMLElement>('[data-current]');
        if (g.dataset.bar != null && own) next = own;
        else if (m && g.contains(m.el) && visible(m.el)) next = m.el;
        else if (m && m.key) next = byKey(g, m.key) || next;
        else if (own) next = own;
        else if (ax === 'y' && g.dataset.scroll === 'x') next = all(g).filter(visible)[0] || next;
      }
    }
  }
  if (next) focusEl(next, true, repeat);
  return true;
}
const byKey = (el: Element, k: string) => all(el).filter((x) => x.dataset.k === k && visible(x))[0] || null;

/** Puts focus somewhere sensible when it was lost (re-render, screen change, closed modal). */
export function ensureFocus(force = false): boolean {
  if (!force && !kb && !always && !modals.length) return false;
  const sc = scope(), cur = document.activeElement;
  if (!sc) return false;
  if (cur && cur !== document.body && visible(cur) && (sc.contains(cur) || (!modals.length && cur.closest('[data-bar]')))) return true;
  const m = last.get(sc);
  let t: HTMLElement | null = null;
  if (m) {
    if (sc.contains(m.el) && visible(m.el) && m.el.matches(F)) t = m.el;
    if (!t && m.key) t = byKey(sc, m.key);
  }
  // the focused button was replaced inside a group that is still there (a panel swapped its content):
  // stay in that group instead of jumping to the screen's preferred element, which may be in a side menu
  const near = (list: HTMLElement[]) => {
    let bd = 1e9, n: HTMLElement | null = null;
    list.forEach((e) => { const r = e.getBoundingClientRect(); const d = Math.abs(r.top - m!.rect.top) * 2 + Math.abs(r.left - m!.rect.left); if (r.width && d < bd) { bd = d; n = e; } });
    return n as HTMLElement | null;
  };
  if (!t && m && m.grp && m.grp !== sc && sc.contains(m.grp) && !m.el.isConnected) t = near(all(m.grp));
  if (!t) t = all(sc).filter((e) => e.dataset.af != null && visible(e))[0] || null;
  if (!t && m) {
    let bd = 1e9;
    all(sc).forEach((e) => { const r = e.getBoundingClientRect(); const d = Math.abs(r.top - m.rect.top) * 2 + Math.abs(r.left - m.rect.left); if (r.width && d < bd) { bd = d; t = e; } });
  }
  // a lone Back button, or anything marked data-wait (a header switcher), waits for the content
  if (!t) t = all(sc).filter((e) => visible(e) && (force || (e.dataset.k !== 'back' && e.dataset.wait == null)))[0] || null;
  if (!t && force && !modals.length) { const b = document.querySelector('[data-bar]'); t = b && (b.querySelector<HTMLElement>('[data-current]') || all(b)[0]); }
  if (!t) return false;
  focusEl(t, kb || always, true);
  return true;
}
export const forgetFocus = () => { const s = screen(); if (s) last.delete(s); };
export const focusBar = () => { const e = document.querySelector<HTMLElement>('[data-bar] [data-current]'); if (e && visible(e)) { focusEl(e, false); return true; } return false; };
export const inBar = () => !!(document.activeElement && document.activeElement.closest('[data-bar]'));
export function scrollTop() { const s = screen(); const y = s && (s.dataset.scroll === 'y' ? s : s.querySelector<HTMLElement>('[data-scroll="y"]')); if (y) y.scrollTop = 0; }

export function back(): boolean {
  if (Date.now() - lastBack < 180) return true; // the TV may deliver one press twice (key event + platform hook)
  lastBack = Date.now();
  if (modals.length) { modals[modals.length - 1].back(); return true; }
  return onBackFn();
}

const DIRS: Record<number, Dir> = { 37: 'left', 38: 'up', 39: 'right', 40: 'down' };
function onKey(e: KeyboardEvent) {
  if (suspended || e.metaKey || e.ctrlKey || e.altKey) return;
  const t = e.target as HTMLElement;
  const input = t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA') ? (t as HTMLInputElement) : null;
  const code = e.keyCode, dir = DIRS[code];
  if (input) {
    const leave = () => { const w = input.closest<HTMLElement>('[data-field]'); setKb(true); if (always && w) focusEl(w, false); else input.blur(); return w; };
    if (code === 65376 || code === 65385) { e.preventDefault(); leave(); return; }
    if (code === 27 || code === 10009) { e.preventDefault(); if (always) { leave(); lastBack = Date.now(); } else if (modals.length) back(); else { input.blur(); setKb(false); } return; }
    if (dir) {
      const s = input.selectionStart, multi = input.tagName === 'TEXTAREA';
      const edge = dir === 'left' ? s === 0 && input.selectionEnd === 0 : dir === 'right' ? s === input.value.length : !multi || input.value === '';
      if (!edge) return;
      e.preventDefault(); setKb(true);
      const w = input.closest<HTMLElement>('[data-field]');
      if (always && w) focusEl(w, false);
      move(dir, e.repeat);
    }
    return;
  }
  if (dir) { e.preventDefault(); setKb(true); move(dir, e.repeat); return; }
  if (code === 13) {
    setKb(true);
    const a = document.activeElement as HTMLElement | null;
    e.preventDefault();
    if (e.repeat) return;
    if (a && a !== document.body && a.matches('button,a,[data-f]')) a.click(); else ensureFocus(true);
    return;
  }
  if (code === 9) setKb(true);
  if (code === 27 || code === 8 || code === 10009) { e.preventDefault(); if (!e.repeat) { setKb(true); if (!back()) exitFn(); } }
}
let exitFn: () => void = () => {};

export function initNav(o: { tv: boolean; onBack: () => boolean; exit: () => void }) {
  always = o.tv; onBackFn = o.onBack; exitFn = o.exit;
  if (always) setKb(true);
  smooth.on = !matchMedia('(prefers-reduced-motion: reduce)').matches;
  window.addEventListener('keydown', onKey);
  let mx = -1, my = -1;
  const ptr = (e: MouseEvent | TouchEvent) => {
    if (always) return;
    if (e.type === 'mousemove') { const m = e as MouseEvent; const moved = mx >= 0 && (Math.abs(m.screenX - mx) > 2 || Math.abs(m.screenY - my) > 2); mx = m.screenX; my = m.screenY; if (!moved) return; }
    setKb(false);
  };
  window.addEventListener('mousedown', ptr, true); window.addEventListener('mousemove', ptr, true); window.addEventListener('touchstart', ptr, { capture: true, passive: true } as any);
  document.addEventListener('focusin', (e) => {
    const el = e.target as HTMLElement, rect = el.getBoundingClientRect(), v = { el, key: el.dataset.k || '', rect, grp: el.parentElement && el.parentElement.closest('[data-group]') };
    for (let p = el.parentElement; p; p = p.parentElement) if (p.dataset.group != null || p.dataset.screen || p.dataset.modal != null) last.set(p, v);
  });
  let raf = 0;
  new MutationObserver(() => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; if (!suspended) ensureFocus(); }); })
    .observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled', 'data-screen'] });
}
