import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import type { Download, TorrStatus } from '../../core/types';
import { Bar, Btn, Empty, Fail, Head, Img, Loading, Screen, Tabs, confirm } from '../components';
import { needTorrserver, playLocal } from '../play';
import { focusEl } from '../nav';
import { router } from '../router';
import { ServerSwitch, offerTakeover, switchTo, useServers, useTakeover } from '../servers';
import { core, toast, ui, useActive, useSettings } from '../store';
import { cx, errText, eta, size, speed } from '../util';

/** Polls only while the screen is on top and the page is visible. */
function usePoll<T>(fn: () => Promise<T>, ms: number, on: boolean) {
  const [st, set] = useState<{ data?: T; err?: string; auth?: boolean }>({});
  const busy = useRef(false), live = useRef(true);
  const tick = useCallback(() => {
    if (busy.current) return;
    busy.current = true;
    fn().then((data) => { if (live.current) set({ data }); }, (e) => { if (live.current) set((o) => ({ data: o.data, err: errText(e), auth: !!e && (e as { code?: string }).code === 'auth' })); }).then(() => { busy.current = false; });
  }, []);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  useEffect(() => {
    if (!on) return;
    let t = 0;
    const start = () => { clearInterval(t); if (!document.hidden) { tick(); t = window.setInterval(tick, ms); } };
    start(); document.addEventListener('visibilitychange', start);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', start); };
  }, [on]);
  return { ...st, tick };
}
const goConnect = () => router.root('settings', 'connect');
/** Straight to the login field: the address is known, only the login is missing. */
const goLogin = () => { goConnect(); let n = 0; const t = window.setInterval(() => { const e = document.querySelector<HTMLElement>('[data-screen="active"] [data-k="qu"]'); if (e || ++n > 20) clearInterval(t); if (e) focusEl(e, true, true); }, 50); };
const act = (p: Promise<unknown>, tick: () => void, ok?: string) => { p.then(() => { if (ok) toast(ok); tick(); }, (e) => toast(errText(e), 'bad')); };

export function Downloads() {
  const [tab, setTab] = useState('q');
  return (
    <Screen cls="downloads"><Head title="Загрузки" />
      <Tabs label="Где искать" value={tab} onPick={setTab} opts={[{ v: 'q', label: ui.layout === 'phone' ? 'Скачанное' : 'Скачанное в qBittorrent' }, { v: 't', label: ui.layout === 'phone' ? 'В TorrServer' : 'Торренты в TorrServer' }]} />
      {tab === 'q' ? <Qbit /> : <Torr />}<div class="home-end" />
    </Screen>
  );
}
const STATE: Record<Download['state'], string> = { downloading: 'Качается', paused: 'На паузе', queued: 'В очереди', checking: 'Проверяется', done: 'Скачано', error: 'Ошибка' };
function Qbit() {
  const active = useActive(), set = useSettings();
  const { data, err, auth, tick } = usePoll(() => core.downloads.list(), 2500, active && !!set.qbitUrl);
  if (!set.qbitUrl) return <Empty icon="download" title="qBittorrent не подключён" text="После подключения торренты можно скачивать с телефона или телевизора и смотреть отсюда."><Btn kind="primary" icon="wifi" af onClick={goConnect}>Подключить</Btn></Empty>;
  if (!data) return err && auth ? <Empty icon="key" title="Нужен вход в qBittorrent" text={err}><Btn kind="primary" icon="key" k="login" af onClick={goLogin}>Ввести логин</Btn><Btn icon="refresh" onClick={tick}>Повторить</Btn></Empty> : err ? <Fail title="qBittorrent не отвечает" error={err} onRetry={tick}><Btn icon="gear" onClick={goConnect}>Подключения</Btn></Fail> : <Loading text="Спрашиваем qBittorrent" />;
  if (!data.length) return <Empty icon="download" title="Загрузок пока нет" text="Откройте фильм, выберите торрент и нажмите «Скачать»."><Btn kind="primary" af onClick={() => router.root('home')}>Выбрать фильм</Btn></Empty>;
  const watch = async (d: Download) => {
    if (d.state === 'done' && core.downloads.localFiles) { const l = await core.downloads.localFiles(d).catch(() => []); if (l.length) { playLocal(l, d); return; } }
    if (needTorrserver()) return; core.downloads.play(d).then((hash) => router.push({ name: 'files', title: d.card ? d.card.title : d.name, hash, card: d.card }), (e) => { void offerTakeover(e, () => { void watch(d); }); });
  };
  const del = (d: Download) => confirm('Удалить загрузку?', d.name, [
    { label: 'Убрать из списка, файлы оставить', run: () => act(core.downloads.remove(d.hash, false), tick, 'Убрано из списка, файлы на месте') },
    { label: `Удалить вместе с файлами, ${size(d.size * d.progress)}`, kind: 'danger', run: () => act(core.downloads.remove(d.hash, true), tick, 'Удалено вместе с файлами') }]);
  const total = data.reduce((s, d) => s + d.downSpeed, 0);
  return <>
    {err && <p class="srcerr static">Связь с qBittorrent прервалась: {err}. Показаны последние данные.</p>}
    {total > 1024 && <p class="dl-sum">Сейчас качается со скоростью <b>{speed(total)}</b></p>}
    <div class="dlist" role="list">{data.map((d) => { const run = d.state === 'downloading' || d.state === 'queued' || d.state === 'checking'; return (
      <div class="dl" role="listitem" key={d.hash}>
        <span class="dl-p"><Img src={d.card && d.card.poster} /></span>
        <div class="dl-m"><h3>{d.card ? d.card.title : d.name}</h3>{d.card && <p class="tr-t">{d.name}</p>}
          <Bar v={d.progress} />
          <div class="tr-f"><b class={cx(d.state === 'error' && 'bad', d.state === 'done' && 'ok')}>{STATE[d.state]}{d.state !== 'done' && ` ${Math.floor(d.progress * 100)} %`}</b><span>{d.state === 'done' ? size(d.size) : `${size(d.size * d.progress)} из ${size(d.size)}`}</span>
            {d.state === 'downloading' && <span>{speed(d.downSpeed)}</span>}{d.state === 'downloading' && eta(d.eta) && <span>ещё {eta(d.eta)}</span>}{d.state === 'downloading' && <span>сидов {d.seeds}, пиров {d.peers}</span>}{d.state === 'done' && d.upSpeed > 1024 && <span>раздаётся {speed(d.upSpeed)}</span>}</div></div>
        <div class="tr-a"><Btn kind="primary" icon="play" k={'w' + d.hash} onClick={() => { void watch(d); }}>Смотреть</Btn>
          {d.state !== 'done' && <Btn icon={run ? 'pause' : 'download'} k={'p' + d.hash} label={run ? 'Поставить на паузу' : 'Продолжить загрузку'} onClick={() => act(run ? core.downloads.pause(d.hash) : core.downloads.resume(d.hash), tick)} />}
          <Btn icon="trash" k={'x' + d.hash} label="Удалить" onClick={() => del(d)} /></div>
      </div>); })}</div></>;
}
function Torr() {
  const { activeId } = useServers();
  return <><div class="srv-line"><ServerSwitch /></div><TorrList key={activeId || ''} /></>;
}
function TorrList() {
  const active = useActive(), set = useSettings();
  const { data, err, tick } = usePoll<TorrStatus[]>(() => core.torrserver.list(), 5000, active && !!set.torrserverUrl), take = useTakeover(!!err);
  if (!set.torrserverUrl) return <Empty title="TorrServer не подключён" text="Здесь появятся торренты, которые вы уже открывали."><Btn kind="primary" icon="wifi" af onClick={goConnect}>Подключить</Btn></Empty>;
  if (!data) return err ? <Fail title={take.alt ? take.title : 'TorrServer не отвечает'} error={err} onRetry={tick} via={take.alt && { label: `Открыть «${take.alt.name}»`, run: () => switchTo(take.alt!) }}><Btn icon="gear" onClick={goConnect}>Подключения</Btn></Fail> : <Loading text="Спрашиваем TorrServer" />;
  if (!data.length) return <Empty title="В TorrServer пусто" text="Торрент появится здесь после первого «Смотреть»."><Btn kind="primary" af onClick={() => router.root('home')}>Выбрать фильм</Btn></Empty>;
  return <>{err && <p class="srcerr static">Связь с TorrServer прервалась: {err}. Показаны последние данные.</p>}<div class="dlist" role="list">{data.map((t) => (
    <div class="dl" role="listitem" key={t.hash}><span class="dl-p"><Img src={t.poster} /></span>
      <div class="dl-m"><h3>{t.title}</h3><div class="tr-f"><b>{size(t.size)}</b>{t.peers > 0 && <span>пиров {t.peers}</span>}{t.downSpeed > 1024 && <span>{speed(t.downSpeed)}</span>}</div></div>
      <div class="tr-a"><Btn kind="primary" icon="play" k={'w' + t.hash} onClick={() => router.push({ name: 'files', title: t.title, hash: t.hash, card: t.card })}>Смотреть</Btn>
        <Btn icon="trash" k={'x' + t.hash} label="Удалить" onClick={() => confirm('Убрать торрент из TorrServer?', t.title + '. Буфер на диске TorrServer очистится, скачанное в qBittorrent останется.', [{ label: 'Убрать', kind: 'danger', run: () => act(core.torrserver.remove(t.hash), tick, 'Торрент убран') }])} /></div>
    </div>))}</div></>;
}
