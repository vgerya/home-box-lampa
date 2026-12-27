import { useEffect, useRef, useState } from 'preact/hooks';
import type { Card, MediaType, Page } from '../../core/types';
import { Empty, Fail, Head, Pick, PosterCard, Screen, Btn, VGrid } from '../components';
import { core, ui, useQuery } from '../store';
import { errText, refKey } from '../util';

/** Endless paged list; pages are de-duplicated because upstream ranking shifts between requests. */
function usePages(key: string, load: (page: number) => Promise<Page<Card>>) {
  const [st, set] = useState<{ key: string; items: Card[]; page: number; total: number; busy: boolean; err: string }>({ key, items: [], page: 0, total: 1, busy: false, err: '' });
  const live = useRef(key); live.current = key;
  const busy = useRef('');
  const cur = st.key === key ? st : { key, items: [], page: 0, total: 1, busy: false, err: '' };
  const next = (retry?: boolean) => {
    if (busy.current === key || cur.page >= cur.total || (cur.err && !retry)) return;
    busy.current = key;
    set({ ...cur, busy: true, err: '' });
    load(cur.page + 1).then((p) => {
      if (busy.current === key) busy.current = '';
      if (live.current !== key) return;
      const seen: Record<string, 1> = {}; cur.items.forEach((c) => { seen[refKey(c)] = 1; });
      const add = p.items.filter((c) => { const k = refKey(c), n = !seen[k]; seen[k] = 1; return n; });
      set({ key, items: cur.items.concat(add), page: cur.page + 1, total: p.items.length ? p.totalPages : 0, busy: false, err: '' });
    }, (e) => { if (busy.current === key) busy.current = ''; if (live.current === key) set({ ...cur, busy: false, err: errText(e) }); });
  };
  useEffect(() => { if (!cur.page) next(true); }, [key]);
  return { ...cur, next, first: !cur.page && !cur.err };
}
export const POSTER_MIN = () => (ui.layout === 'tv' ? 7.6 : ui.layout === 'phone' ? 6.4 : 10);
function Pages({ p }: { p: ReturnType<typeof usePages> }) {
  if (p.first) return <SkGrid />;
  if (p.err && !p.items.length) return <Fail title="Список не загрузился" error={p.err} onRetry={() => p.next(true)} />;
  if (!p.items.length) return <Empty title="Ничего не нашлось" text="Попробуйте другой год или жанр." icon="search" />;
  return <><VGrid items={p.items} min={POSTER_MIN()} keyOf={refKey} render={(c, i) => <PosterCard card={c} af={i === 0} />} busy={p.busy} onEnd={() => p.next()} />
    {p.err && <div class="line-err"><span>{p.err}</span><Btn small icon="refresh" onClick={() => p.next(true)}>Повторить</Btn></div>}<div class="home-end" /></>;
}
export function SkGrid() { return <div class="vgrid skel" style={{ gridTemplateColumns: `repeat(auto-fill, minmax(${POSTER_MIN()}rem, 1fr))` }} aria-hidden="true">{Array.from({ length: ui.layout === 'phone' ? 9 : 14 }, (_, i) => <i class="sk sk-p" key={i} />)}</div>; }

export function RowGrid({ rowId, title }: { rowId: string; title: string }) {
  const p = usePages('row' + rowId, (n) => core.catalog.list(rowId, n));
  return <Screen><Head title={title} /><Pages p={p} /></Screen>;
}
export function Catalog() {
  const [type, setType] = useState<MediaType>('movie'), [genre, setGenre] = useState(''), [year, setYear] = useState(''), [sort, setSort] = useState('popular');
  const g = useQuery('genres' + type, () => core.catalog.genres(type));
  const p = usePages([type, genre, year, sort].join('|'), (page) => core.catalog.discover({ type, genre: genre ? +genre : undefined, year: year ? +year : undefined, sort: sort as 'popular', page }));
  const y = new Date().getFullYear(), years = Array.from({ length: y - 1949 }, (_, i) => String(y - i));
  return (
    <Screen>
      <Head title="Каталог" />
      <div class="filters" data-group data-mem data-scroll="x">
        <div class="seg" role="tablist" aria-label="Что показывать">{(['movie', 'tv'] as MediaType[]).map((t) => <button type="button" role="tab" key={t} data-f data-k={t} aria-selected={type === t} class={type === t ? 'on' : ''} onClick={() => { setType(t); setGenre(''); }}>{t === 'movie' ? 'Фильмы' : 'Сериалы'}</button>)}</div>
        <Pick title="Жанр" value={genre} onPick={setGenre} opts={[{ v: '', label: 'Все' }].concat((g.data || []).map((x) => ({ v: String(x.id), label: x.name[0].toUpperCase() + x.name.slice(1) })))} />
        <Pick title="Год" value={year} onPick={setYear} opts={[{ v: '', label: 'Любой' }].concat(years.map((v) => ({ v, label: v })))} />
        <Pick title="Сначала" value={sort} def="popular" onPick={setSort} opts={[{ v: 'popular', label: 'Популярные' }, { v: 'rating', label: 'С высокой оценкой' }, { v: 'new', label: 'Новые' }]} />
      </div>
      <Pages p={p} />
    </Screen>
  );
}
