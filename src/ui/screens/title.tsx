import { useEffect, useMemo, useState } from 'preact/hooks';
import type { Card, Details, Episode, MediaRef, PersonRef, Trailer } from '../../core/types';
import { Bar, Btn, Fail, Img, Modal, PosterStrip, Screen, SkeletonStrip, Strip, Tabs } from '../components';
import { Icon } from '../icons';
import { Backdrop } from '../light';
import { isDirect, magnetOf, needTorrserver, resume } from '../play';
import { router } from '../router';
import { core, dialog, ui, useCore, useQuery } from '../store';
import { cardOf, cx, date, left, mins, pct, refKey, sameRef, score, watched } from '../util';

export function openTrailer(list: Trailer[]) {
  if (core.platform.id === 'tizen') { core.platform.openExternal('https://www.youtube.com/watch?v=' + encodeURIComponent(list[0].youtubeId)); return; }
  dialog((close) => <TrailerBox list={list} close={close} />);
}
function TrailerBox({ list, close }: { list: Trailer[]; close: () => void }) {
  const [i, set] = useState(0);
  const id = encodeURIComponent(list[i].youtubeId);
  return (
    <Modal onClose={close} label="Трейлер" cls="video">
      <iframe src={`https://www.youtube-nocookie.com/embed/${id}?autoplay=1&rel=0`} title={list[i].name} allow="autoplay; encrypted-media; fullscreen; picture-in-picture" allowFullScreen referrerpolicy="strict-origin-when-cross-origin" />
      <div class="acts">{list.length > 1 && <Btn icon="next" onClick={() => set((i + 1) % list.length)}>Следующий ролик</Btn>}<Btn icon="external" onClick={() => core.platform.openExternal('https://www.youtube.com/watch?v=' + id)}>Открыть на YouTube</Btn><Btn kind="plain" af onClick={close}>Закрыть</Btn></div>
    </Modal>
  );
}

export function Title({ mref, card }: { mref: MediaRef; card?: Card }) {
  useCore('library');
  const q = useQuery('d' + refKey(mref), () => core.catalog.details(mref));
  const d = q.data, base: Card | undefined = d || card;
  const imdbId = (d && d.imdbId) || undefined;
  const im = useQuery(d && !d.imdbRating && imdbId ? 'imdb' + imdbId : null, () => core.catalog.imdbRating(imdbId!));
  if (!base) return <Screen cls="details">{q.error ? <Fail title="Карточка не открылась" error={q.error} onRetry={q.reload}><Btn onClick={() => router.back()}>Назад</Btn></Fail> : <><div class="d-top"><div class="d-info"><i class="sk sk-h" /><i class="sk sk-l" /><i class="sk sk-l" /></div></div><SkeletonStrip /></>}</Screen>;
  const c = cardOf(base), hist = core.library.history().filter((h) => sameRef(h.card, c));
  const cont = core.library.continueWatching().filter((h) => sameRef(h.card, c))[0];
  const fav = core.library.has('favorite', c), later = core.library.has('later', c);
  const next = nextEpisode(d, hist), phone = ui.layout === 'phone';
  const watch = () => (cont ? resume(cont) : router.push({ name: 'torrents', card: c, season: next && next.s, episode: next && next.e }));
  const imdb = (d && d.imdbRating) || (im.data && im.data.rating) || 0;
  const people: PersonRef[] = d ? d.directors.map((p): PersonRef => ({ ...p, role: d.type === 'tv' ? 'Создатель' : 'Режиссёр' })).concat(d.cast.map((p) => ({ ...p }))) : [];
  const facts = d ? [d.year, d.type === 'tv' ? null : mins(d.runtime), d.countries.slice(0, 2).join(', '), d.ageRating].filter(Boolean) : [c.year].filter(Boolean);
  return (
    <Screen cls="details">
      <Backdrop card={c} />
      <div class="d-top">
        {!ui.tv && <Btn cls="d-back" kind="plain" icon="back" k="back" label="Назад" onClick={() => router.back()} />}
        <div class="d-poster"><Img src={c.poster} fallback={<b>{c.title}</b>} /></div>
        <div class="d-info">
          <div class="d-name">
          <h1 class={cx('title', c.title.length > (phone ? 12 : 26) && 'title-l', phone && c.title.length > 30 && 'title-xl')}>{c.title}</h1>
          {c.originalTitle && c.originalTitle !== c.title && <p class="d-orig">{c.originalTitle}</p>}
          <div class="meta">
            {!!imdb && <span class="rate"><i class="src">IMDb</i>{score(imdb)}</span>}
            {!!c.rating && <span class="rate"><i class="src">TMDB</i>{score(c.rating)}</span>}
            {facts.map((f) => <span key={String(f)}>{f}</span>)}
            {d && d.type === 'tv' && d.status && <span>{d.status}</span>}
          </div>
          {d && d.genres.length > 0 && <p class="d-genres">{d.genres.join(', ')}</p>}
          </div>
          <div class="acts" data-group data-mem>
            <Btn kind="primary" icon="play" k="watch" af onClick={watch}>{cont ? (cont.season != null ? `Продолжить ${cont.season}×${cont.episode}` : 'Продолжить') : next && hist.length ? `Смотреть ${next.s}×${next.e}` : 'Смотреть'}</Btn>
            {cont && <Btn icon="list" k="torr" onClick={() => router.push({ name: 'torrents', card: c, season: cont.season, episode: cont.episode })}>Торренты</Btn>}
            <Btn icon="download" k="dl" onClick={() => router.push({ name: 'torrents', card: c, season: next && next.s, mode: 'download' })}>Скачать</Btn>
            {d && d.trailers.length > 0 && <Btn icon="film" k="tr" onClick={() => openTrailer(d.trailers)}>Трейлер</Btn>}
            <Btn icon="heart" k="fav" pressed={fav} label={fav ? 'Убрать из избранного' : 'В избранное'} onClick={() => core.library.toggle('favorite', c)}>{phone && 'Избранное'}</Btn>
            <Btn icon="clock" k="later" pressed={later} label={later ? 'Убрать из «Позже»' : 'Посмотреть позже'} onClick={() => core.library.toggle('later', c)}>{phone && 'Позже'}</Btn>
          </div>
          {cont && <div class="d-cont"><Bar v={pct(cont)} /><small>{cont.season != null ? `Сезон ${cont.season}, серия ${cont.episode}, ` : ''}{left(cont)}</small></div>}
          {(d ? d.overview : c.overview) && <button type="button" class="d-ov" data-f data-k="ov" aria-label="Описание полностью" onClick={() => dialog((close) => <Modal onClose={close} label="Описание"><h2>{c.title}</h2>{d && d.tagline && <p class="tagline">{d.tagline}</p>}<p class="long">{(d || c).overview}</p><div class="acts"><Btn af onClick={close}>Закрыть</Btn></div></Modal>)}><span>{(d || c).overview}</span></button>}
          {d && d.directors.length > 0 && <p class="d-dir"><span>{d.type === 'tv' ? 'Создатели' : 'Режиссёр'}</span> {d.directors.map((x) => x.name).join(', ')}</p>}
        </div>
      </div>
      {q.error && !d && <Fail title="Подробности не загрузились" error={q.error} onRetry={q.reload} />}
      {!d && !q.error && <SkeletonStrip kind="k-ep" />}
      {d && d.seasons.length > 0 && <Seasons d={d} start={(cont && cont.season) || (next && next.s) || d.seasons[0].number} />}
      {people.length > 0 && <Strip id="people" title={d!.type === 'tv' ? 'Создатели и актёры' : 'Режиссёр и актёры'} kind="k-person" items={people} keyOf={(p) => p.id + (p.role || '')} render={(p) => <PersonCard p={p} />} />}
      {d && d.collection && d.collection.parts.length > 1 && <PosterStrip id="col" title="Другие части" note={d.collection.name} items={d.collection.parts.filter((x) => !sameRef(x, c))} />}
      {d && d.similar.length > 0 && <PosterStrip id="sim" title="Похожие" items={d.similar} />}
      <div class="home-end" />
    </Screen>
  );
}
export function PersonCard({ p }: { p: PersonRef }) {
  return <button type="button" class="person" data-f data-k={'p' + p.id + (p.role || '')} onClick={() => (core.catalog.source() === 'tmdb' ? router.push({ name: 'person', person: p }) : needKey())}><span class="person-a"><Img src={p.photo} fallback={<Icon n="person" />} /></span><span class="cap"><b>{p.name}</b><small>{p.role}</small></span></button>;
}
function needKey() {
  dialog((close) => <Modal onClose={close} label="Нужен ключ TMDB"><h2>Фильмография появится с ключом TMDB</h2><p>Сейчас работает упрощённый каталог, в нём нет страниц актёров и режиссёров. Ключ бесплатный, вводится один раз.</p><div class="acts"><Btn kind="primary" af icon="key" onClick={() => { close(); router.push({ name: 'settings', section: 'catalog' }); }}>Ввести ключ</Btn><Btn kind="plain" onClick={close}>Закрыть</Btn></div></Modal>);
}
function nextEpisode(d: Details | undefined, hist: ReturnType<typeof core.library.history>): { s: number; e: number } | undefined {
  if (!d || d.type !== 'tv' || !d.seasons.length) return undefined;
  const h = hist.filter((x) => x.season != null)[0];
  const real = d.seasons.filter((s) => s.number > 0), f = real[0] || d.seasons[0];
  if (!h) return { s: f.number, e: 1 };
  if (!watched(h)) return { s: h.season!, e: h.episode || 1 };
  const s = d.seasons.filter((x) => x.number === h.season)[0];
  if (s && (h.episode || 0) < s.episodeCount) return { s: s.number, e: (h.episode || 0) + 1 };
  const n = real.filter((x) => x.number === (h.season || 0) + 1)[0];
  return n ? { s: n.number, e: 1 } : { s: h.season!, e: h.episode || 1 };
}

function Seasons({ d, start }: { d: Details; start: number }) {
  const [s, set] = useState(start);
  const q = useQuery('e' + refKey(d) + s, () => core.catalog.episodes(d, s));
  const seasons = useMemo(() => d.seasons.filter((x) => x.number > 0).concat(d.seasons.filter((x) => x.number === 0)), [d]);
  const c = cardOf(d);
  useEffect(() => { if (!d.seasons.some((x) => x.number === s)) set(d.seasons[0].number); }, [d]);
  const open = (e: Episode) => {
    // An earlier torrent of the same season most likely holds this episode too.
    const h = core.library.history().filter((x) => sameRef(x.card, d) && x.season === e.season && magnetOf(x) && !isDirect(x.link));
    const own = h.filter((x) => x.episode === e.number)[0];
    if (own && !watched(own)) resume(own);
    else if (h[0]) { if (!needTorrserver()) router.push({ name: 'files', title: h[0].torrentTitle || d.title, link: magnetOf(h[0]), card: c, season: e.season, episode: e.number }); }
    else router.push({ name: 'torrents', card: c, season: e.season, episode: e.number });
  };
  return (
    <div class="seasons" data-snap>
      <Tabs label="Сезоны" value={String(s)} onPick={(v) => set(+v)} opts={seasons.map((x) => ({ v: String(x.number), label: x.number === 0 ? 'Спецвыпуски' : 'Сезон ' + x.number }))} />
      {q.loading && <SkeletonStrip kind="k-ep" />}
      {q.error && <Fail title="Список серий не загрузился" error={q.error} onRetry={q.reload} />}
      {q.data && <Strip key={s} id={'ep' + s} title={`Серии, ${q.data.length}`} kind="k-ep" items={q.data} keyOf={(e) => 'e' + e.season + '-' + e.number} render={(e) => <EpisodeCard d={d} e={e} onOpen={() => open(e)} />} />}
    </div>
  );
}
function EpisodeCard({ d, e, onOpen }: { d: Details; e: Episode; onOpen: () => void }) {
  const p = core.library.progress(d, e.season, e.number), w = watched(p);
  const soon = !!e.airDate && +new Date(e.airDate) > Date.now();
  return (
    <button type="button" class={cx('wide ep', w && 'seen', soon && 'soon')} data-f data-k={'ep' + e.season + '-' + e.number} onClick={onOpen} aria-label={`Серия ${e.number}: ${e.title}${w ? ', просмотрена' : ''}`}>
      <span class="wide-art"><Img src={e.still} fallback={<b class="ep-n">{e.number}</b>} />{w && <span class="seen-m"><Icon n="check" /></span>}{p && !w && <Bar v={pct(p)} />}</span>
      <span class="cap"><b>{e.number}. {e.title}</b><small>{soon ? 'Выйдет ' + date(e.airDate) : [mins(e.runtime), date(e.airDate)].filter(Boolean).join(', ')}</small></span>
    </button>
  );
}
