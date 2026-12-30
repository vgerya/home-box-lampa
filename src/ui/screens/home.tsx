import { ProfileButton } from './profiles';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { Card, HistoryEntry } from '../../core/types';
import { Btn, Empty, Fail, Near, PosterStrip, SkeletonStrip, Strip, WideCard, openCard } from '../components';
import { Icon, Lamp } from '../icons';
import { Backdrop } from '../light';
import { resume } from '../play';
import { router } from '../router';
import { core, ui, useActive, useCore, useQuery } from '../store';
import { clock, cx, left, lsGet, lsSet, refKey, sameRef, score } from '../util';

export function Home() {
  useCore('library');
  const active = useActive();
  const q = useQuery('home', () => core.catalog.home());
  const cont = core.library.continueWatching();
  const rows = (q.data || []).filter((r) => r.items.length);
  const [lead, setLead] = useState<{ card: Card; e?: HistoryEntry } | null>(null);
  const t = useRef(0);
  const first: { card: Card; e?: HistoryEntry } | null = ui.tv && cont.length ? { card: cont[0].card, e: cont[0] } : rows.length ? { card: rows[0].items[0] } : null;
  const cur = lead || first;
  const light = (card: Card, e?: HistoryEntry) => { clearTimeout(t.current); t.current = window.setTimeout(() => setLead({ card, e }), ui.tv ? 90 : 0); };
  useEffect(() => () => clearTimeout(t.current), []);
  const [hint, setHint] = useState(() => !lsGet('hb.tmdbhint'));
  const tip = hint && q.data && core.catalog.source() !== 'tmdb' && <div class="tip" key="tip" data-snap><Icon n="info" /><p>Каталог сейчас на английском. С бесплатным ключом TMDB появятся русские описания и страницы актёров.</p><Btn small k="tipgo" onClick={() => router.push({ name: 'settings', section: 'catalog' })}>Ввести ключ</Btn><Btn small kind="plain" k="tipno" onClick={() => { lsSet('hb.tmdbhint', '1'); setHint(false); }}>Не сейчас</Btn></div>;
  const body = (
    <>
      {cont.length > 0 && <Near cls="near-wide" eager>{() => <Strip id="cont" title="Продолжить просмотр" kind="k-wide" items={cont} keyOf={(e) => 'h' + refKey(e.card)} render={(e) => <WideCard e={e} onOpen={() => resume(e)} onLight={ui.tv ? light : undefined} />} />}</Near>}
      {q.loading && [1, 2, 3].map((i) => <SkeletonStrip key={i} />)}
      {q.error && !rows.length && <Fail title="Каталог не загрузился" error={q.error} onRetry={q.reload}><Btn icon="gear" onClick={() => router.root('settings', 'catalog')}>Настройки каталога</Btn></Fail>}
      {!q.loading && !q.error && !rows.length && <Empty title="В каталоге пусто" text="Источник ответил, но не прислал ни одного фильма."><Btn kind="primary" onClick={q.reload}>Обновить</Btn></Empty>}
      {rows.map((r, n) => [n === 1 && tip, <Near key={r.id} cls="near-poster" eager={n === 0}>{() => <PosterStrip id={r.id} title={r.title} items={r.items} onLight={ui.layout !== 'phone' ? light : undefined} onAll={() => router.push({ name: 'grid', rowId: r.id, title: r.title })} />}</Near>])}
      <div class="home-end" />
    </>
  );
  const attrs = { 'data-screen': active ? 'active' : 'bg', hidden: !active };
  if (ui.tv) return (
    <main class="screen home" {...attrs}>
      <Backdrop card={cur && cur.card} /><Stage cur={cur} />
      <div class="home-rows" data-scroll="y">{body}</div>
    </main>
  );
  return (
    <main class="screen home" {...attrs} data-scroll="y">
      {ui.layout === 'phone' && <div class="topbar"><Lamp /><b>Хоум Бокс Лампа</b><ProfileButton /><Btn kind="plain" icon="tv" label="Каналы" onClick={() => router.push({ name: 'channels' })} /><Btn kind="plain" icon="gear" label="Настройки" onClick={() => router.push({ name: 'settings' })} /></div>}
      {!(q.error && !rows.length) && <div class="hero"><Backdrop card={cur && cur.card} /><Stage cur={cur} /></div>}
      {body}
    </main>
  );
}

function Stage({ cur }: { cur: { card: Card; e?: HistoryEntry } | null }) {
  useCore('library');
  if (!cur) return <div class="stage"><i class="sk sk-h" /><i class="sk sk-l" /><i class="sk sk-l" /></div>;
  const c = cur.card, e = cur.e || core.library.continueWatching().filter((x) => sameRef(x.card, c))[0];
  const later = core.library.has('later', c);
  return (
    <div class="stage" key={refKey(c)}>
      <h1 class={cx('title', c.title.length > 26 && 'title-l')}>{c.title}</h1>
      <div class="meta">
        {!!c.rating && <span class="rate"><Icon n="star" />{score(c.rating)}</span>}
        {c.year && <span>{c.year}</span>}<span>{c.type === 'tv' ? 'Сериал' : 'Фильм'}</span>
        {c.originalTitle && c.originalTitle !== c.title && <span class="orig">{c.originalTitle}</span>}
      </div>
      {e ? <p class="ov">{e.season != null && <b>Сезон {e.season}, серия {e.episode}. </b>}Остановились на {clock(e.position)}, {left(e)}.</p> : c.overview && <p class="ov">{c.overview}</p>}
      {!ui.tv && <div class="acts" data-group>
        {e ? <Btn kind="primary" icon="play" k="play" af onClick={() => resume(e)}>Продолжить</Btn> : <Btn kind="primary" icon="play" k="play" af onClick={() => router.push({ name: 'torrents', card: c })}>Смотреть</Btn>}
        <Btn icon="info" k="more" onClick={() => openCard(c)}>Подробнее</Btn>
        <Btn icon="clock" k="later" label={later ? 'Убрать из «Позже»' : 'Посмотреть позже'} pressed={later} onClick={() => core.library.toggle('later', c)} />
      </div>}
    </div>
  );
}
