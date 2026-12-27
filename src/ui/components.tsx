import type { ComponentChildren, JSX } from 'preact';
import { createPortal, memo } from 'preact/compat';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { Card, HistoryEntry, TestResult } from '../core/types';
import { Icon, Lamp } from './icons';
import { pushModal } from './nav';
import { router } from './router';
import { dialog, ui, useActive } from './store';
import { cx, mins, pct, refKey, score } from './util';

export interface BtnProps {
  children?: ComponentChildren; icon?: string; fill?: boolean; kind?: 'primary' | 'soft' | 'plain' | 'danger'; onClick?: () => void; af?: boolean; k?: string;
  disabled?: boolean; busy?: boolean; pressed?: boolean; label?: string; cls?: string; small?: boolean;
}
export function Btn({ children, icon, fill, kind = 'soft', onClick, af, k, disabled, busy, pressed, label, cls, small }: BtnProps) {
  return (
    <button type="button" data-f data-af={af ? '' : undefined} data-k={k} disabled={disabled} aria-pressed={pressed} aria-label={label} aria-busy={busy} title={!children ? label : undefined}
      class={cx('btn', 'btn-' + kind, small && 'btn-s', !children && 'btn-i', pressed && 'on', cls)} onClick={() => { if (!busy && onClick) onClick(); }}>
      {busy ? <span class="dots" aria-hidden="true"><i /><i /><i /></span> : icon && <Icon n={icon} fill={fill || pressed} />}
      {children && <span>{children}</span>}
    </button>
  );
}

export function Img({ src, alt = '', cls, fallback }: { src?: string; alt?: string; cls?: string; fallback?: ComponentChildren }) {
  const [st, set] = useState(0);
  const ref = useRef<HTMLImageElement>(null);
  useLayoutEffect(() => { const i = ref.current; set(i && i.complete && i.naturalWidth ? 1 : 0); }, [src]);
  if (!src || st === 2) return <span class={cx('img-no', cls)}>{fallback}</span>;
  return <img ref={ref} class={cx('img', st === 1 && 'in', cls)} src={src} alt={alt} decoding="async" draggable={false} onLoad={() => set(1)} onError={() => set(2)} />;
}

export function Bar({ v }: { v: number }) { return <span class="bar"><i style={{ transform: `scaleX(${Math.max(0, Math.min(1, v))})` }} /></span>; }

export const openCard = (c: Card) => router.push({ name: 'title', ref: { type: c.type, id: c.id }, card: c });

export const PosterCard = memo(function PosterCard({ card, onOpen, onLight, sub, af }: { card: Card; onOpen?: (c: Card) => void; onLight?: (c: Card) => void; sub?: string; af?: boolean }) {
  const hover = useRef(0);
  return (
    <button type="button" class="poster" data-f data-k={refKey(card)} data-af={af ? '' : undefined} aria-label={card.title + (card.year ? ', ' + card.year : '')}
      onClick={() => (onOpen || openCard)(card)} onFocus={onLight && (() => onLight(card))}
      onMouseEnter={onLight && (() => { hover.current = window.setTimeout(() => onLight(card), 350); })} onMouseLeave={onLight && (() => clearTimeout(hover.current))}>
      <span class="poster-art">
        <Img src={card.poster} fallback={<b>{card.title}</b>} />
        {!!card.rating && <span class="poster-score">{score(card.rating)}</span>}
      </span>
      <span class="cap"><b>{card.title}</b><small>{sub || [card.year, card.type === 'tv' ? 'сериал' : ''].filter(Boolean).join(', ')}</small></span>
    </button>
  );
});

export function WideCard({ e, onOpen, onLight }: { e: HistoryEntry; onOpen: () => void; onLight?: (c: Card, e: HistoryEntry) => void }) {
  const sub = e.season != null ? `Сезон ${e.season}, серия ${e.episode}` : '';
  const leftMin = Math.max(1, Math.round((e.duration - e.position) / 60));
  return (
    <button type="button" class="wide" data-f data-k={'h' + refKey(e.card)} onClick={onOpen} onFocus={onLight && (() => onLight(e.card, e))} aria-label={`Продолжить: ${e.card.title} ${sub}`}>
      <span class="wide-art"><Img src={e.card.backdrop || e.card.poster} fallback={<b>{e.card.title}</b>} /><span class="wide-play"><Icon n="play" /></span><Bar v={pct(e)} /></span>
      <span class="cap"><b>{e.card.title}</b><small>{(sub ? sub + ', ' : '') + 'ещё ' + mins(leftMin)}</small></span>
    </button>
  );
}

/** Mounts children only near the viewport of the closest vertical scroller. Height is reserved by CSS. */
export function Near({ children, cls, eager }: { children: () => ComponentChildren; cls?: string; eager?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const [near, set] = useState(!!eager);
  useEffect(() => {
    const el = ref.current!;
    const io = new IntersectionObserver((es) => { if (!el.offsetParent) return; const v = es[es.length - 1].isIntersecting; if (v || !el.contains(document.activeElement)) set(v); },
      { root: el.closest('[data-scroll="y"]'), rootMargin: '110% 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return <div ref={ref} class={cls} data-snap>{near && children()}</div>;
}

export interface RowProps<T> { id: string; title: string; items: T[]; render: (t: T, i: number) => ComponentChildren; keyOf: (t: T) => string; onAll?: () => void; kind?: string; note?: string; tail?: ComponentChildren }
/** Horizontal strip that renders only the visible window plus a margin. */
export function Strip<T>({ id, title, items, render, keyOf, onAll, kind = 'k-poster', note, tail }: RowProps<T>) {
  const ref = useRef<HTMLDivElement>(null), step = useRef(0);
  const [win, setWin] = useState([0, ui.tv ? 12 : 14]);
  const [edge, setEdge] = useState([true, false]);
  const upd = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    if (!step.current) { const it = el.querySelector<HTMLElement>('.it'); if (it) step.current = it.getBoundingClientRect().width; }
    const w = step.current || 200, a = Math.max(0, Math.floor(el.scrollLeft / w / 2) * 2 - 4), b = Math.ceil((el.scrollLeft + el.clientWidth) / w / 2) * 2 + 5;
    setWin((o) => (o[0] === a && o[1] === b ? o : [a, b]));
    const l = el.scrollLeft < 4, r = el.scrollLeft + el.clientWidth > el.scrollWidth - 4;
    setEdge((o) => (o[0] === l && o[1] === r ? o : [l, r]));
  }, []);
  useLayoutEffect(upd, [items.length]);
  useEffect(() => { const f = () => { step.current = 0; upd(); }; window.addEventListener('resize', f); return () => window.removeEventListener('resize', f); }, []);
  const [a, b] = win, end = Math.min(items.length, b), st = step.current;
  const page = (d: number) => { const el = ref.current!; el.scrollBy({ left: d * el.clientWidth * 0.8, behavior: 'smooth' }); };
  return (
    <section class={cx('strip', kind)} aria-label={title}>
      <header class="strip-h"><h2>{title}</h2>{note && <small>{note}</small>}
        {onAll && !ui.tv && <button type="button" class="link" data-f data-k={'all' + id} onClick={onAll} aria-label={'Показать все: ' + title}>Все</button>}</header>
      <div class="strip-w">
        <div class="strip-s" ref={ref} data-scroll="x" data-group data-mem data-lock="r" onScroll={upd}>
          <div class="strip-i">
            {a > 0 && <div style={{ flex: '0 0 auto', width: a * st + 'px' }} />}
            {items.slice(a, end).map((t, i) => <div class="it" key={keyOf(t)}>{render(t, a + i)}</div>)}
            {end < items.length && <div style={{ flex: '0 0 auto', width: (items.length - end) * st + 'px' }} />}
            {end >= items.length && tail}
            {onAll && end >= items.length && <div class="it"><button type="button" class="more" data-f data-k={'more' + id} onClick={onAll}><span class="more-b"><Icon n="grid" /><b>Все</b></span></button></div>}
          </div>
        </div>
        {!edge[0] && <button type="button" class="pg pg-l" tabIndex={-1} aria-hidden="true" onClick={() => page(-1)}><Icon n="back" /></button>}
        {!edge[1] && <button type="button" class="pg pg-r" tabIndex={-1} aria-hidden="true" onClick={() => page(1)}><Icon n="next" /></button>}
      </div>
    </section>
  );
}
export const PosterStrip = ({ id, title, items, onAll, onLight, note }: { id: string; title: string; items: Card[]; onAll?: () => void; onLight?: (c: Card) => void; note?: string }) =>
  <Strip id={id} title={title} items={items} note={note} onAll={onAll} keyOf={refKey} render={(c) => <PosterCard card={c} onLight={onLight} />} />;

/** Vertical windowed grid. All cells must share one height. */
export function VGrid<T>({ items, render, keyOf, min, cls, onEnd, busy }: { items: T[]; render: (t: T, i: number) => ComponentChildren; keyOf: (t: T) => string; min: number; cls?: string; onEnd?: () => void; busy?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const [g, setG] = useState({ cols: 0, rowH: 0, a: 0, b: 6 });
  const upd = useCallback(() => {
    const el = ref.current;
    if (!el || !el.clientWidth) return;
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize), gap = parseFloat(getComputedStyle(el).columnGap) || 16;
    const cols = Math.max(1, Math.floor((el.clientWidth + gap) / (min * rem + gap)));
    const c = el.querySelector<HTMLElement>('.cell'), rowH = c ? c.offsetHeight + parseFloat(getComputedStyle(el).rowGap || '0') : 0;
    const sc = el.closest<HTMLElement>('[data-scroll="y"]')!;
    const top = sc.getBoundingClientRect().top - el.getBoundingClientRect().top;
    const h = rowH || 300, a = Math.max(0, Math.floor(top / h) - 1), b = Math.ceil((top + sc.clientHeight) / h) + 2;
    setG((o) => (o.cols === cols && Math.abs(o.rowH - rowH) < 1 && o.a === a && o.b === b ? o : { cols, rowH, a, b }));
  }, [min]);
  useLayoutEffect(upd);
  useEffect(() => {
    const sc = ref.current!.closest('[data-scroll="y"]')!;
    let r = 0; const f = () => { if (!r) r = requestAnimationFrame(() => { r = 0; upd(); }); };
    sc.addEventListener('scroll', f, { passive: true }); window.addEventListener('resize', f);
    return () => { sc.removeEventListener('scroll', f); window.removeEventListener('resize', f); cancelAnimationFrame(r); };
  }, [upd]);
  const cols = g.cols || 1, rows = Math.ceil(items.length / cols), a = Math.min(g.a, Math.max(0, rows - 1)), b = Math.min(rows, g.b);
  useEffect(() => { if (onEnd && !busy && g.cols && b >= rows - 1) onEnd(); }, [b, rows, busy, g.cols]);
  return (
    <div ref={ref} class={cx('vgrid', cls)} data-group data-mem style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, paddingTop: a * g.rowH + 'px', paddingBottom: Math.max(0, rows - b) * g.rowH + 'px' }}>
      {items.slice(a * cols, b * cols).map((t, i) => <div class="cell" key={keyOf(t)}>{render(t, a * cols + i)}</div>)}
    </div>
  );
}

export function SkeletonStrip({ kind = 'k-poster' }: { kind?: string }) {
  return <section class={cx('strip', 'skel', kind)} aria-hidden="true"><header class="strip-h"><i class="sk sk-t" /></header><div class="strip-w"><div class="strip-s"><div class="strip-i">{[1, 2, 3, 4, 5, 6, 7, 8, 9].map((i) => <div class="it" key={i}><i class="sk sk-p" /></div>)}</div></div></div></section>;
}
export function Loading({ text = 'Загружаем' }: { text?: string }) { return <div class="state" role="status"><Lamp cls="breathe" /><p>{text}</p></div>; }
export function Empty({ title, text, children, icon }: { title: string; text?: ComponentChildren; children?: ComponentChildren; icon?: string }) {
  return <div class="state">{icon ? <span class="state-i"><Icon n={icon} /></span> : <Lamp lit={0} />}<h2>{title}</h2>{text && <p>{text}</p>}{children && <div class="acts">{children}</div>}</div>;
}
export function Fail({ title, error, onRetry, children }: { title: string; error: string; onRetry?: () => void; children?: ComponentChildren }) {
  return <div class="state" role="alert"><Lamp lit={0} /><h2>{title}</h2><p>{error}</p><div class="acts">{onRetry && <Btn icon="refresh" kind="primary" af onClick={onRetry}>Повторить</Btn>}{children}</div></div>;
}

export function Modal({ children, onClose, cls, label }: { children: ComponentChildren; onClose: () => void; cls?: string; label: string }) {
  const ref = useRef<HTMLDivElement>(null), cb = useRef(onClose);
  cb.current = onClose;
  useLayoutEffect(() => pushModal(ref.current!, () => cb.current()), []);
  return createPortal(
    <div class="veil" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={ref} class={cx('modal', cls)} role="dialog" aria-modal="true" aria-label={label} data-modal data-scroll="y">{children}</div>
    </div>, document.getElementById('overlay')!);
}
export interface Opt { v: string; label: string; note?: string }
export function pickOne(title: string, opts: Opt[], value: string, onPick: (v: string) => void) {
  dialog((close) => (
    <Modal onClose={close} label={title} cls="sheet">
      <h2>{title}</h2>
      <div class="opts" role="listbox">
        {opts.map((o) => <button type="button" key={o.v} role="option" aria-selected={o.v === value} data-f data-af={o.v === value ? '' : undefined} class={cx('opt', o.v === value && 'on')}
          onClick={() => { close(); onPick(o.v); }}><span>{o.label}{o.note && <small>{o.note}</small>}</span>{o.v === value && <Icon n="check" />}</button>)}
      </div>
    </Modal>
  ));
}
/** Several values at once; value is a comma-separated list, '' means any. Each press applies at once. */
export function pickMany(title: string, opts: Opt[], value: string, onPick: (v: string) => void) {
  dialog((close) => <ManySheet title={title} opts={opts} value={value} onPick={onPick} close={close} />);
}
function ManySheet({ title, opts, value, onPick, close }: { title: string; opts: Opt[]; value: string; onPick: (v: string) => void; close: () => void }) {
  const [sel, setSel] = useState(value ? value.split(',') : []);
  const toggle = (v: string) => {
    const next = !v ? [] : sel.indexOf(v) >= 0 ? sel.filter((x) => x !== v) : sel.concat(v);
    const ordered = opts.map((o) => o.v).filter((x) => x && next.indexOf(x) >= 0);
    setSel(ordered); onPick(ordered.join(','));
  };
  const on = (v: string) => (v ? sel.indexOf(v) >= 0 : !sel.length);
  return (
    <Modal onClose={close} label={title} cls="sheet">
      <h2>{title}</h2>
      <p class="muted">Можно выбрать несколько</p>
      <div class="opts" role="listbox" aria-multiselectable="true">
        {opts.map((o, i) => <button type="button" key={o.v} role="option" aria-selected={on(o.v)} data-f data-af={i === 0 ? '' : undefined} class={cx('opt', on(o.v) && 'on')}
          onClick={() => toggle(o.v)}><span>{o.label}{o.note && <small>{o.note}</small>}</span>{on(o.v) && <Icon n="check" />}</button>)}
      </div>
      <div class="acts"><Btn kind="primary" onClick={close}>Готово</Btn></div>
    </Modal>
  );
}
export function PickMany({ title, opts, value, onPick, k }: { title: string; opts: Opt[]; value: string; onPick: (v: string) => void; k?: string }) {
  const sel = value ? value.split(',') : [];
  const label = !sel.length ? (opts[0] ? opts[0].label : '—') : opts.filter((o) => o.v && sel.indexOf(o.v) >= 0).map((o) => o.label).join(', ') || value;
  return <button type="button" class={cx('pick', sel.length > 0 && 'on')} data-f data-k={k || 'pick' + title} aria-haspopup="listbox" onClick={() => pickMany(title, opts, value, onPick)}><small>{title}</small><b>{label}</b><Icon n="down" /></button>;
}
export function Pick({ title, opts, value, onPick, k, def = '' }: { title: string; opts: Opt[]; value: string; onPick: (v: string) => void; k?: string; def?: string }) {
  const cur = opts.filter((o) => o.v === value)[0];
  return <button type="button" class={cx('pick', value !== def && 'on')} data-f data-k={k || 'pick' + title} aria-haspopup="listbox" onClick={() => pickOne(title, opts, value, onPick)}><small>{title}</small><b>{cur ? cur.label : value || '—'}</b><Icon n="down" /></button>;
}
export function confirm(title: string, text: string, actions: { label: string; kind?: 'primary' | 'soft' | 'danger'; run: () => void }[]) {
  dialog((close) => (
    <Modal onClose={close} label={title}>
      <h2>{title}</h2><p>{text}</p>
      <div class="acts col" data-group>
        {actions.map((a) => <Btn key={a.label} kind={a.kind || 'soft'} onClick={() => { close(); a.run(); }}>{a.label}</Btn>)}
        <Btn kind="plain" af onClick={close}>Отмена</Btn>
      </div>
    </Modal>
  ));
}

export interface FieldProps { label: string; value: string; onCommit: (v: string) => void; onInput?: (v: string) => void; secret?: boolean; hint?: string; placeholder?: string; mode?: 'url' | 'numeric' | 'text' | 'search'; k?: string; af?: boolean; bare?: boolean }
/** On TV the wrapper takes D-pad focus and Enter opens the keyboard, so passing by never pops up the IME. */
export function Field({ label, value, onCommit, onInput, secret, hint, placeholder, mode = 'text', k, af, bare }: FieldProps) {
  const [v, set] = useState(value), [show, setShow] = useState(false);
  const inp = useRef<HTMLInputElement>(null), focused = useRef(false);
  useEffect(() => { if (!focused.current) set(value); }, [value]);
  const commit = () => { focused.current = false; if (v !== value) onCommit(v.trim()); };
  const id = useMemo(() => 'f' + Math.random().toString(36).slice(2, 8), []);
  const input = (
    <input id={id} ref={inp} value={v} type={(secret && !show ? 'password' : 'text') as 'text'} inputMode={mode} placeholder={placeholder} autocomplete="off" autocapitalize="off" spellcheck={false} aria-label={label}
      {...(ui.tv ? { tabIndex: -1 } : { 'data-f': '', 'data-k': k || label, 'data-af': af ? '' : undefined })}
      onFocus={() => { focused.current = true; }} onBlur={commit}
      onInput={(e) => { const x = (e.target as HTMLInputElement).value; set(x); if (onInput) onInput(x); }}
      onKeyDown={(e) => { if (e.keyCode === 13) { e.preventDefault(); e.stopPropagation(); const w = inp.current!.closest<HTMLElement>('[data-field]'); if (w) w.focus(); else inp.current!.blur(); if (v === value) onCommit(v.trim()); } }} />
  );
  return (
    <div class={cx('field', bare && 'field-bare')}>
      {!bare && <label for={id}>{label}</label>}
      <div class="field-r">
        {ui.tv ? <div class="inp" role="button" tabIndex={-1} data-f data-field data-k={k || label} data-af={af ? '' : undefined} aria-label={label + (v && !secret ? ': ' + v : '')} onClick={() => inp.current!.focus()}>{mode === 'search' && <Icon n="search" />}{input}</div>
          : <div class="inp">{mode === 'search' && <Icon n="search" />}{input}</div>}
        {secret && !ui.tv && v && <Btn small kind="plain" onClick={() => setShow(!show)}>{show ? 'Скрыть' : 'Показать'}</Btn>}
      </div>
      {hint && <small class="hint">{hint}</small>}
    </div>
  );
}

export function TestBtn({ run, label = 'Проверить', k, ask }: { ask?: [string, string, string]; run: () => Promise<TestResult>; label?: string; k?: string }) {
  const [st, set] = useState<{ busy?: boolean; r?: TestResult }>({});
  const go = () => { set({ busy: true }); run().then((r) => set({ r }), (e) => set({ r: { ok: false, message: String((e && e.message) || e) } })); };
  return (
    <span class="test">
      <Btn small k={k} busy={st.busy} onClick={() => (ask ? confirm(ask[0], ask[1], [{ label: ask[2], kind: 'primary', run: go }]) : go())}>{label}</Btn>
      {st.r && <span class={cx('res', st.r.ok ? 'ok' : 'bad')} role="status"><Icon n={st.r.ok ? 'check' : 'warn'} />{st.r.ok ? st.r.info : st.r.message}</span>}
    </span>
  );
}
export function Tabs({ value, opts, onPick, label }: { value: string; opts: { v: string; label: string }[]; onPick: (v: string) => void; label: string }) {
  return <div class="tabs" role="tablist" aria-label={label} data-group data-mem data-scroll="x">{opts.map((o) => <button type="button" role="tab" key={o.v} data-f data-k={'t' + o.v} data-current={o.v === value ? '' : undefined} aria-selected={o.v === value} class={cx('tab', o.v === value && 'on')} onClick={() => onPick(o.v)}>{o.label}</button>)}</div>;
}
export function Screen({ children, cls }: { children: ComponentChildren; cls?: string }) {
  const active = useActive();
  return <main class={cx('screen', cls)} data-screen={active ? 'active' : 'bg'} data-scroll="y" hidden={!active}>{children}</main>;
}
export function Head({ title, sub, children }: { title: string; sub?: ComponentChildren; children?: ComponentChildren }) {
  return <header class="head">{router.depth() > 1 && !ui.tv && <Btn kind="plain" icon="back" k="back" label="Назад" onClick={() => router.back()} />}<div class="head-t"><h1>{title}</h1>{sub && <p>{sub}</p>}</div>{children}</header>;
}
export type { JSX };
