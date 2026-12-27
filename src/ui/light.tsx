// Ambient room light: a dominant colour taken from the title's picture, cross-faded behind everything.
import { useEffect, useRef, useState } from 'preact/hooks';
import type { Card } from '../core/types';
import { ui } from './store';
import { cx } from './util';

const WARM = '168,116,44';
const memo = new Map<string, string>();
let sub: (c: string) => void = () => {};
let want = '';

function sample(src: string): Promise<string> {
  const hit = memo.get(src);
  if (hit) return Promise.resolve(hit);
  return new Promise((ok) => {
    const im = new Image();
    im.crossOrigin = 'anonymous';
    const done = (c: string) => { if (memo.size > 200) memo.clear(); memo.set(src, c); ok(c); };
    im.onerror = () => done(WARM);
    im.onload = () => {
      try {
        const c = document.createElement('canvas'); c.width = c.height = 12;
        const x = c.getContext('2d')!; x.drawImage(im, 0, 0, 12, 12);
        const d = x.getImageData(0, 0, 12, 12).data;
        let r = 0, g = 0, b = 0, w = 0;
        for (let i = 0; i < d.length; i += 4) {
          const mx = Math.max(d[i], d[i + 1], d[i + 2]), mn = Math.min(d[i], d[i + 1], d[i + 2]);
          const k = ((mx - mn) / (mx || 1)) * mx + 4; // vivid pixels weigh more
          r += d[i] * k; g += d[i + 1] * k; b += d[i + 2] * k; w += k;
        }
        r /= w; g /= w; b /= w;
        const up = 170 / Math.max(r, g, b, 60);
        done([r, g, b].map((v) => Math.min(255, Math.round(v * up))).join(','));
      } catch { done(WARM); }
    };
    im.src = src;
  });
}
export function setLight(c?: Card | null) {
  const src = c && (c.poster || c.backdrop);
  want = src || '';
  if (!src) { sub(WARM); return; }
  sample(src).then((v) => { if (want === src) sub(v); });
}

export function Room() {
  const [l, set] = useState({ a: WARM, b: WARM, on: 0 });
  useEffect(() => { sub = (c) => set((o) => { const cur = o.on ? o.b : o.a; return cur === c ? o : o.on ? { a: c, b: o.b, on: 0 } : { a: o.a, b: c, on: 1 }; }); return () => { sub = () => {}; }; }, []);
  const g = (c: string) => ({ background: `radial-gradient(ellipse 80% 90% at 80% 0, rgba(${c},.25), rgba(${c},.13) 32%, rgba(${c},.045) 64%, rgba(${c},0) 100%)` });
  return <div class="room" aria-hidden="true"><i style={g(l.a)} class={cx(!l.on && 'on')} /><i style={g(l.b)} class={cx(!!l.on && 'on')} /></div>;
}

/** Two-layer cross-fading backdrop. The new picture is shown only after it has loaded. */
export function Backdrop({ card }: { card?: Card | null }) {
  const [s, set] = useState<{ a?: string; b?: string; on: number }>({ on: 0 });
  const src = card ? card.backdrop || card.poster : undefined;
  useEffect(() => {
    if (!src) return;
    let live = true;
    const t = window.setTimeout(() => {
      setLight(card);
      const im = new Image();
      im.onload = () => { if (live) set((o) => ((o.on ? o.b : o.a) === src ? o : o.on ? { a: src, b: o.b, on: 0 } : { a: o.a, b: src, on: 1 })); };
      im.src = src;
    }, ui.tv ? 260 : 60);
    return () => { live = false; clearTimeout(t); };
  }, [src]);
  return <div class="backdrop" aria-hidden="true">{s.a && <img src={s.a} alt="" class={cx(!s.on && 'on')} />}{s.b && <img src={s.b} alt="" class={cx(!!s.on && 'on')} />}<i /></div>;
}
