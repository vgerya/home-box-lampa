import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { Card, TorrFile, TorrStatus } from '../../core/types';
import { Bar, Btn, Empty, Fail, Head, Screen, Tabs } from '../components';
import { Icon, Lamp } from '../icons';
import { setLight } from '../light';
import { magnetOf, playFile } from '../play';
import { router } from '../router';
import { ServerSwitch, switchTo, useServers, useTakeover, viaLabel } from '../servers';
import { core, useActive, useCore } from '../store';
import { clock, cx, errText, isAbort, pct, size, speed, videos, watched } from '../util';

export function Files({ title, link, hash: h0, card, season, episode, fileIndex }: { title: string; link?: string; hash?: string; card?: Card; season?: number; episode?: number; fileIndex?: number }) {
  useCore('library');
  const active = useActive(), auto = useRef(false);
  const [st, setSt] = useState<TorrStatus | null>(null), [hash, setHash] = useState(''), [ready, setReady] = useState(false), [err, setErr] = useState(''), [n, retry] = useState(0), [slow, setSlow] = useState(false);
  const { activeId } = useServers(false), server0 = useRef(activeId), take = useTakeover(!!err);
  useEffect(() => { if (active) setLight(card); }, [active]);
  useEffect(() => {
    const ac = new AbortController(), tm = window.setTimeout(() => setSlow(true), 20000);
    setErr(''); setReady(false); setSlow(false); setSt(null); auto.current = false;
    (async () => {
      const h = h0 && !link && activeId === server0.current ? h0 : await core.torrserver.add(magnetOf({ link, hash: h0 })!, // another server gets the torrent anew
        { title: card ? card.title : title, poster: card && card.poster, card, save: true });
      if (ac.signal.aborted) return;
      setHash(h);
      const s = await core.torrserver.waitFiles(h, (x) => { if (!ac.signal.aborted) setSt(x); }, ac.signal);
      if (!ac.signal.aborted) { setSt(s); setReady(true); clearTimeout(tm); }
    })().catch((e) => { clearTimeout(tm); if (!ac.signal.aborted && !isAbort(e)) setErr(errText(e)); });
    return () => { ac.abort(); clearTimeout(tm); };
  }, [n, activeId]);
  const list = useMemo(() => (ready && st ? videos(st.files) : []), [ready, st]);
  const src = { hash, link, card, title };
  useEffect(() => { if (ready && active && list.length === 1 && !auto.current) { auto.current = true; playFile(src, st!.files, list[0]); } }, [ready, active]);
  const seasons = useMemo(() => { const s: number[] = []; list.forEach((f) => { const x = f.season == null ? -1 : f.season; if (s.indexOf(x) < 0) s.push(x); }); return s; }, [list]);
  const prog = (f: TorrFile) => { const p = card && core.library.progress(card, f.season, f.episode); return p && (f.episode != null || p.fileIndex == null || p.fileIndex === f.index) ? p : undefined; };
  const want = useMemo(() => {
    const m = list.filter((f) => (episode != null ? f.episode === episode && (season == null || f.season == null || f.season === season) : fileIndex != null && f.index === fileIndex))[0];
    return m || list.filter((f) => (season == null || f.season === season) && !watched(prog(f)) && !f.viewedAt)[0] || list[0];
  }, [list]);
  const [tab, setTab] = useState<number | null>(null);
  const cur = tab != null ? tab : want ? (want.season == null ? -1 : want.season) : seasons[0];
  const shown = list.filter((f) => (f.season == null ? -1 : f.season) === cur);
  const missing = ready && episode != null && list.length > 1 && !list.some((f) => f.episode === episode && (season == null || f.season == null || f.season === season));
  const via = take.alt && { label: viaLabel(take.alt), run: () => switchTo(take.alt!) };
  if (err || (!ready && !st && via)) return <Screen><Head title={card ? card.title : title}><ServerSwitch /></Head><Fail title={via ? take.title : 'Торрент не открылся'} error={via ? take.text : err} via={via} onRetry={() => retry(n + 1)}><Btn icon="gear" onClick={() => router.push({ name: 'settings', section: 'connect' })}>Проверить TorrServer</Btn></Fail></Screen>;
  if (!ready) return (
    <Screen><Head title={card ? card.title : title}><ServerSwitch /></Head>
      <div class="state" role="status"><Lamp cls="big breathe" lit={st ? 0.6 : 0.3} /><h2>{st ? 'Получаем список файлов' : 'Открываем торрент'}</h2>
        <p>{st ? `Пиров: ${st.peers}, раздают: ${st.seeds}, скорость ${speed(st.downSpeed)}` : 'TorrServer подключается к участникам'}</p>
        {slow && <p>Дольше обычного. Возможно, его сейчас никто не раздаёт, попробуйте вариант с большим числом раздающих.</p>}
        <div class="acts"><Btn af onClick={() => router.back()}>{slow ? 'К другим торрентам' : 'Отмена'}</Btn></div></div></Screen>
  );
  return (
    <Screen cls="files">
      <Head title={card ? card.title : title} sub={title !== (card && card.title) ? title : undefined}><ServerSwitch /></Head>
      {missing && <p class="srcerr static"><Icon n="warn" />Серии {episode} в этом торренте нет. Ниже то, что в нём есть.</p>}
      {!list.length && <Empty icon="film" title="Видео в торренте нет" text="Внутри только файлы других типов. Выберите другой торрент."><Btn kind="primary" af onClick={() => router.back()}>Назад</Btn></Empty>}
      {seasons.length > 1 && <Tabs label="Сезоны" value={String(cur)} onPick={(v) => setTab(+v)} opts={seasons.map((s) => ({ v: String(s), label: s < 0 ? 'Другие видео' : s === 0 ? 'Спецвыпуски' : 'Сезон ' + s }))} />}
      <div class="flist" role="list">
        {shown.map((f) => { const p = prog(f), w = watched(p) || (!p && !!f.viewedAt); return (
          <button type="button" key={f.index} class={cx('frow', w && 'seen')} data-f data-k={'f' + f.index} data-af={want && f.index === want.index ? '' : undefined} onClick={() => playFile(src, st!.files, f)}>
            <span class="f-n">{f.episode != null ? f.episode : <Icon n="play" />}</span>
            <span class="f-m"><b>{f.episode != null ? 'Серия ' + f.episode : f.name}</b><small>{f.episode != null ? f.name : ''}</small>{p && !w && <Bar v={pct(p)} />}</span>
            <span class="f-s">{w ? <><Icon n="check" />Просмотрено</> : p ? 'с ' + clock(p.position) : ''}</span><span class="f-z">{size(f.size)}</span>
          </button>); })}
      </div>
      <div class="home-end" />
    </Screen>
  );
}
