import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { Card, TorrFile, TorrStatus } from '../../core/types';
import { Bar, Btn, Empty, Fail, Head, Screen, Tabs } from '../components';
import { Icon, Lamp } from '../icons';
import { setLight } from '../light';
import { playFile } from '../play';
import { router } from '../router';
import { core, useActive, useCore } from '../store';
import { Failover, ServerSwitch, useActiveId } from '../servers';
import { clock, cx, errText, isAbort, pct, size, speed, videos, watched } from '../util';

export function Files({ title, link, hash: h0, card, season, episode, fileIndex }: { title: string; link?: string; hash?: string; card?: Card; season?: number; episode?: number; fileIndex?: number }) {
  useCore('library');
  const active = useActive(), auto = useRef(false);
  // another server does not have this torrent yet: it is added there by its link, or by the hash as a magnet
  const sid = useActiveId(), first = useRef(sid);
  const [st, setSt] = useState<TorrStatus | null>(null), [hash, setHash] = useState(''), [ready, setReady] = useState(false), [err, setErr] = useState(''), [n, retry] = useState(0), [slow, setSlow] = useState(false);
  useEffect(() => { if (active) setLight(card); }, [active]);
  useEffect(() => {
    const ac = new AbortController(), tm = window.setTimeout(() => setSlow(true), 20000);
    setErr(''); setReady(false); setSlow(false);
    (async () => {
      const lk = link || (h0 ? 'magnet:?xt=urn:btih:' + h0 : '');
      const h = h0 && !link && sid === first.current ? h0 : await core.torrserver.add(lk, { title: card ? card.title : title, poster: card && card.poster, card, save: true });
      if (ac.signal.aborted) return;
      setHash(h);
      const s = await core.torrserver.waitFiles(h, (x) => { if (!ac.signal.aborted) setSt(x); }, ac.signal);
      if (!ac.signal.aborted) { setSt(s); setReady(true); clearTimeout(tm); }
    })().catch((e) => { clearTimeout(tm); if (!ac.signal.aborted && !isAbort(e)) setErr(errText(e)); });
    return () => { ac.abort(); clearTimeout(tm); };
  }, [n, sid]);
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
  const head = <Head title={card ? card.title : title} sub={ready && title !== (card && card.title) ? title : undefined}><ServerSwitch /></Head>;
  if (err) return <Screen>{head}<Fail title="Торрент не открылся" error={err} onRetry={() => retry(n + 1)}><Failover onSwitched={() => undefined} /><Btn icon="gear" onClick={() => router.push({ name: 'settings', section: 'connect' })}>Проверить TorrServer</Btn></Fail></Screen>;
  if (!ready) return (
    <Screen>{head}
      <div class="state" role="status"><Lamp cls="big breathe" lit={st ? 0.6 : 0.3} /><h2>{st ? 'Получаем список файлов' : 'Открываем торрент'}</h2>
        <p>{st ? `Пиров: ${st.peers}, раздают: ${st.seeds}, скорость ${speed(st.downSpeed)}` : 'TorrServer подключается к участникам'}</p>
        {slow && <p>Дольше обычного. Возможно, его сейчас никто не раздаёт, попробуйте вариант с большим числом раздающих.</p>}
        <div class="acts"><Btn af onClick={() => router.back()}>{slow ? 'К другим торрентам' : 'Отмена'}</Btn></div></div></Screen>
  );
  return (
    <Screen cls="files">
      {head}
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
