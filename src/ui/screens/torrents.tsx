import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { Card, HistoryEntry, TorrentResult } from '../../core/types';
import { magnetHash, normHash } from '../../core/util';
import { Btn, Empty, Fail, Head, Pick, PickMany, Screen } from '../components';
import { Icon, Lamp } from '../icons';
import { setLight } from '../light';
import { needTorrserver, playDirect, sendDownload } from '../play';
import { router } from '../router';
import { ServerSwitch } from '../servers';
import { core, ui, useActive, useQuery, useSettings } from '../store';
import { Q_LABEL, ago, cx, date, hasEpisode, prefers, refKey, seasonText, size, tvWarnings } from '../util';

export function Torrents({ card, season: s0, episode, mode = 'watch' }: { card: Card; season?: number; episode?: number; mode?: 'watch' | 'download' }) {
  const set = useSettings(), active = useActive();
  const [season, setSeason] = useState(s0 != null ? String(s0) : ''), [qual, setQual] = useState(''), [voice, setVoice] = useState(''), [sort, setSort] = useState('seeds');
  const [shown, setShown] = useState(24), [errs, setErrs] = useState(false);
  const sources = set.indexers.filter((i) => i.enabled);
  const ixKey = sources.map((i) => i.id + i.url).join();
  const q = useQuery('t' + refKey(card) + season + ixKey, () => core.torrents.search({ card, season: season ? +season : undefined }), 300000);
  const det = useQuery(card.type === 'tv' ? 'd' + refKey(card) : null, () => core.catalog.details(card));
  useEffect(() => { if (active) setLight(card); }, [active]);
  useEffect(() => { setShown(24); }, [season, qual, voice, sort]);
  const res = (q.data && q.data.results) || [], errors = (q.data && q.data.errors) || [];
  const seasons = useMemo(() => {
    const n: Record<number, 1> = {};
    if (det.data) det.data.seasons.forEach((x) => { if (x.number > 0) n[x.number] = 1; });
    res.forEach((r) => r.info.seasons.forEach((x) => { n[x] = 1; }));
    return Object.keys(n).map(Number).sort((a, b) => a - b);
  }, [res, det.data]);
  const voices = useMemo(() => {
    const n: Record<string, number> = {};
    res.forEach((r) => r.info.voices.forEach((v) => { n[v] = (n[v] || 0) + 1; }));
    return Object.keys(n).sort((a, b) => (b === UA ? 1 : 0) - (a === UA ? 1 : 0) || n[b] - n[a]);
  }, [res]);
  // Releases already played on any device: history entries carry the torrent hash and sync through Google Drive.
  const seen = useMemo(() => {
    const m: Record<string, HistoryEntry> = {}, k = refKey(card);
    core.library.history().forEach((e) => { if (e.hash && refKey(e.card) === k && !m[e.hash]) m[e.hash] = e; });
    return m;
  }, [card, active]);
  const seenOf = (r: TorrentResult) => { const h = normHash(r.infoHash) || magnetHash(r.link); return h ? seen[h] : undefined; };
  const { best, rest, watched } = useMemo(() => {
    const f = res.filter((r) => (!season || !r.info.seasons.length || r.info.seasons.indexOf(+season) >= 0) && (!qual || qual.split(',').indexOf(r.info.quality || '') >= 0) && (!voice || r.info.voices.indexOf(voice) >= 0));
    const by = (a: TorrentResult, b: TorrentResult) => (sort === 'size' ? b.size - a.size : sort === 'date' ? +new Date(b.date || 0) - +new Date(a.date || 0) : alive(b) - alive(a));
    f.sort((a, b) => (episode != null ? +hasEpisode(b.info, +season || undefined, episode) - +hasEpisode(a.info, +season || undefined, episode) : 0) || by(a, b));
    const p = (r: TorrentResult) => prefers(r, set.preferQuality, set.preferVoice);
    const w = f.filter((r) => !!seenOf(r)).sort((a, b) => seenOf(b)!.updatedAt - seenOf(a)!.updatedAt), left = f.filter((r) => !seenOf(r));
    return { watched: w, best: left.filter(p), rest: left.filter((r) => !p(r)) };
  }, [res, season, qual, voice, sort, set.preferQuality, set.preferVoice, seen]);
  const total = watched.length + best.length + rest.length;
  const row = (r: TorrentResult, i: number) => <TorrentRow key={r.key} r={r} seen={seenOf(r)} card={card} season={season ? +season : undefined} episode={episode} dl={mode === 'download'} af={i === 0} />;
  return (
    <Screen cls="torrents">
      <Head title={mode === 'download' ? 'Что скачать' : 'Торренты'} sub={<>{card.title}{card.year ? `, ${card.year}` : ''}{episode != null && `, серия ${episode}`}</>}>{mode !== 'download' && <ServerSwitch />}</Head>
      {(res.length > 0 || (q.data && season)) && <div class="filters" data-group data-mem data-scroll="x">
        {card.type === 'tv' && <Pick title="Сезон" value={season} onPick={setSeason} opts={[{ v: '', label: 'Все' }].concat(seasons.map((x) => ({ v: String(x), label: String(x) })))} />}
        <PickMany title="Качество" value={qual} onPick={setQual} opts={[{ v: '', label: 'Любое' }].concat(['2160p', '1080p', '720p', '480p'].filter((x) => qual.split(',').indexOf(x) >= 0 || res.some((r) => r.info.quality === x)).map((x) => ({ v: x, label: Q_LABEL[x] })))} />
        <Pick title="Озвучка" value={voice} onPick={setVoice} opts={[{ v: '', label: 'Любая' }].concat(voices.map((x) => ({ v: x, label: x === UA ? 'Украинская' : x })))} />
        <Pick title="Сначала" value={sort} def="seeds" onPick={setSort} opts={[{ v: 'seeds', label: 'Больше раздающих' }, { v: 'size', label: 'Больше размер' }, { v: 'date', label: 'Новые' }]} />
        <Btn kind="plain" icon="refresh" label="Искать заново" onClick={q.reload} />
      </div>}
      {errors.length > 0 && <button type="button" class="srcerr" data-f data-k="errs" aria-expanded={errs} onClick={() => setErrs(!errs)}><Icon n="warn" /><span>{errs ? errors.map((e) => `${e.source}: ${e.message}`).join('. ') : 'Не ответили: ' + errors.map((e) => e.source).join(', ')}</span></button>}
      {q.loading && <div class="searching" role="status"><Lamp cls="breathe" /><p>{sources.length ? 'Ищем: ' + sources.map((s) => s.name).join(', ') : 'Ищем торренты'}</p></div>}
      {q.error && !q.data && <Fail title="Поиск не удался" error={q.error} onRetry={q.reload}><Btn icon="gear" onClick={toSources}>Источники торрентов</Btn></Fail>}
      {q.data && !res.length && <Empty icon="search" title="Торрентов не нашлось" text={sources.length ? 'Подключённые источники ничего не вернули. Добавьте свой Jackett или Prowlarr, чтобы искать шире.' : 'Ни один источник не включён. Подключите свой Jackett или Prowlarr.'}><Btn kind="primary" icon="gear" af onClick={toSources}>Источники торрентов</Btn><Btn icon="refresh" onClick={q.reload}>Повторить</Btn></Empty>}
      {res.length > 0 && !total && <Empty icon="sliders" title="Под фильтры ничего не подошло" text={`Всего найдено торрентов: ${res.length}.`}><Btn kind="primary" onClick={() => { setQual(''); setVoice(''); setSeason(''); }}>Сбросить фильтры</Btn></Empty>}
      {watched.length > 0 && <><h2 class="list-h">Вы уже смотрели</h2><div class="tlist" role="list">{watched.map(row)}</div></>}
      {best.length > 0 && <><h2 class="list-h">Как вы любите <small>{[Q_LABEL[set.preferQuality], set.preferVoice].filter(Boolean).join(', ')}</small></h2><div class="tlist" role="list">{best.slice(0, shown).map((r, i) => row(r, watched.length ? 1 : i))}</div></>}
      {rest.length > 0 && <>{best.length > 0 && <h2 class="list-h">Остальные</h2>}<div class="tlist" role="list">{rest.slice(0, Math.max(0, shown - best.length)).map((r, i) => row(r, best.length || watched.length ? 1 : i))}</div></>}
      {total > shown && <More onMore={() => setShown(shown + 24)} />}
      <div class="home-end" />
    </Screen>
  );
}
/** The Archive does not report seeders, so its releases rank as moderately alive, not dead. */
const alive = (r: TorrentResult) => (r.webSeed && !r.seeders ? 5 : r.seeders);
const toSources = () => router.push({ name: 'settings', section: 'sources' });
export function More({ onMore }: { onMore: () => void }) {
  const ref = useRef<HTMLDivElement>(null), cb = useRef(onMore);
  cb.current = onMore;
  useEffect(() => { const io = new IntersectionObserver((e) => { if (e[0].isIntersecting) cb.current(); }, { root: ref.current!.closest('[data-scroll="y"]'), rootMargin: '100% 0px' }); io.observe(ref.current!); return () => io.disconnect(); });
  return <div ref={ref} class="more-line" />;
}

/** Ukrainian audio gets its own flag-coloured badge so it is visible at a glance. */
const UA = 'Украинский';

function TorrentRow({ r, seen, card, season, episode, dl, af }: { r: TorrentResult; seen?: HistoryEntry; card: Card; season?: number; episode?: number; dl: boolean; af: boolean }) {
  const [st, setSt] = useState<'' | 'busy' | 'ok'>(''), [w, setW] = useState(false);
  const i = r.info, st2 = seasonText(i), warn = core.platform.id === 'tizen' ? tvWarnings(i) : [];
  const direct = !!r.webSeed && !!core.torrents.directPlay;
  const watch = () => { if (direct) { setW(true); void playDirect(r, card).then(() => setW(false)); return; } if (!needTorrserver()) router.push({ name: 'files', title: r.title, link: r.link, card, season, episode }); };
  const load = () => { setSt('busy'); sendDownload(r.link, card).then((ok) => setSt(ok ? 'ok' : '')); };
  const ua = i.voices.indexOf(UA) >= 0, rest = i.voices.filter((v) => v !== UA);
  const lead = [st2].filter(Boolean);
  return (
    <div class={cx('tr', seen && 'seen')} role="listitem">
      <div class={cx('tr-q', i.quality === '2160p' && 'uhd')}>{(i.quality && Q_LABEL[i.quality]) || '?'}<small>{[i.source].filter(Boolean).join('')}</small></div>
      <div class="tr-m">
        <h3>{lead.length ? lead.map((x, n) => <span key={n} class={n || !st2 ? 'v' : 's'}>{x}</span>) : <span class="v">{r.title}</span>}</h3>
        {(ua || rest.length > 0) && <p class="tr-v">{ua && <span class="ua" aria-label="Украинская озвучка"><i />Українська</span>}{rest.map((v) => <span key={v}>{v}</span>)}</p>}
        {seen && <p class="tr-seen"><Icon n="check" />{seenText(seen)}</p>}
        {lead.length > 0 && <p class="tr-t">{r.title}</p>}
        <div class="tr-f">
          <b>{size(r.size)}</b>
          {r.webSeed && !r.seeders ? <span class="seeds">напрямую с сервера</span> : <><span class={cx('seeds', r.seeders < 3 && 'low')} aria-label={'Раздают ' + r.seeders}><Icon n="up" />{r.seeders}</span><span class="peers" aria-label={'Качают ' + r.leechers}><Icon n="dn" />{r.leechers}</span></>}
          {[i.hdr, i.codec && i.codec.toUpperCase(), i.audio, i.subtitles ? 'субтитры' : ''].filter(Boolean).map((x) => <i class="tag" key={x}>{x}</i>)}
          <span>{r.tracker}</span>{r.date && <span>{date(r.date)}</span>}
        </div>
        {warn.length > 0 && <p class="tr-w"><Icon n="warn" />Может не воспроизвестись: {warn.join(', ')}</p>}
      </div>
      <div class="tr-a">
        <Btn cls="a-watch" kind={dl ? 'soft' : 'primary'} icon="play" busy={w} k={'w' + r.key} af={af && !dl} onClick={watch}>Смотреть</Btn>
        <Btn cls="a-load" kind={dl ? 'primary' : 'soft'} icon={st === 'ok' ? 'check' : 'download'} busy={st === 'busy'} k={'d' + r.key} af={af && dl} onClick={load}>{st === 'ok' ? 'Добавлено' : 'Скачать'}</Btn>
      </div>
    </div>
  );
}

function seenText(e: HistoryEntry): string {
  const where = e.episode != null ? `${e.season != null ? 'сезон ' + e.season + ', ' : ''}серия ${e.episode}` : '';
  const left = e.duration > 0 && e.position < e.duration * 0.95 ? `остановились на ${Math.round(e.position / 60)} мин` : 'досмотрели';
  return ['Смотрели ' + ago(e.updatedAt), where, left].filter(Boolean).join(' · ');
}
