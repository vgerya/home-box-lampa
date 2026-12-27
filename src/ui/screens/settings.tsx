import type { ComponentChildren } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import type { ServerView, Settings } from '../../core/types';
import { Btn, Field, Head, Modal, Pick, Screen, TestBtn, confirm } from '../components';
import { Icon, Lamp } from '../icons';
import { setLight } from '../light';
import { router } from '../router';
import { core, dialog, toast, ui, useActive, useQuery, useSettings } from '../store';
import { Discover, Google, KeyHelp, OMDB_STEPS, PairHost, PairReceive, Qr, TMDB_STEPS } from '../setup';
import { Q_LABEL, cx, errText } from '../util';
import { Health, checkServer, useServers } from '../servers';

const SECTIONS: { id: string; icon: string; label: string }[] = [
  { id: 'connect', icon: 'wifi', label: 'Подключения' }, { id: 'sources', icon: 'search', label: 'Источники торрентов' }, { id: 'player', icon: 'play', label: 'Просмотр' },
  { id: 'catalog', icon: 'film', label: 'Каталог' }, { id: 'playlists', icon: 'tv', label: 'Плейлисты каналов' }, { id: 'sync', icon: 'cloud', label: 'Синхронизация' }, { id: 'transfer', icon: 'share', label: 'Перенос настроек' }, { id: 'about', icon: 'info', label: 'О приложении' },
];
const save = (p: Partial<Settings>) => core.settings.set(p);
const Block = ({ title, text, children }: { title: string; text?: ComponentChildren; children: ComponentChildren }) => <section class="block"><h2>{title}</h2>{text && <p class="muted">{text}</p>}{children}</section>;

export function SettingsScreen({ section }: { section?: string }) {
  const active = useActive(), phone = ui.layout === 'phone';
  const [cur, setCur] = useState(section || 'connect');
  useEffect(() => { if (active) setLight(null); }, [active]);
  const s = SECTIONS.filter((x) => x.id === cur)[0] || SECTIONS[0];
  if (phone && !section) return (
    <Screen cls="settings"><Head title="Настройки" /><div class="s-list">{SECTIONS.map((x) => <button type="button" class="s-item" key={x.id} data-f onClick={() => router.push({ name: 'settings', section: x.id })}><Icon n={x.icon} /><span>{x.label}</span><Icon n="next" /></button>)}</div></Screen>
  );
  const panel = <div class="s-panel" data-left=".s-side" data-group data-mem data-lock="ud" key={s.id}><Panel id={s.id} /></div>;
  if (phone) return <Screen cls="settings"><Head title={s.label} />{panel}<div class="home-end" /></Screen>;
  return (
    <Screen cls="settings"><Head title="Настройки" />
      <div class="s-cols"><div class="s-side" data-right=".s-panel" data-group data-mem data-lock="ud" role="tablist" aria-label="Разделы настроек">{SECTIONS.map((x) => <button type="button" role="tab" aria-selected={x.id === s.id} class={cx('s-item', x.id === s.id && 'on')} key={x.id} data-f data-k={'s' + x.id} data-af={x.id === s.id ? '' : undefined} data-current={x.id === s.id ? '' : undefined} onFocus={ui.tv ? () => setCur(x.id) : undefined} onClick={() => setCur(x.id)}><Icon n={x.icon} /><span>{x.label}</span></button>)}</div>{panel}</div>
      <div class="home-end" />
    </Screen>
  );
}
function Panel({ id }: { id: string }) {
  switch (id) { case 'sources': return <Sources />; case 'player': return <Player />; case 'catalog': return <CatalogSet />; case 'playlists': return <Playlists />; case 'sync': return <Sync />; case 'transfer': return <Transfer />; case 'about': return <About />; default: return <Connect />; }
}

function Connect() {
  const s = useSettings();
  return <>
    <Block title="Автопоиск" text="Найдём TorrServer, qBittorrent, Jackett и Prowlarr в вашей сети."><Discover /></Block>
    <Servers />
    <Block title="qBittorrent" text="Скачивает торренты на диск. Нужен включённый веб-интерфейс.">
      <Field label="Адрес веб-интерфейса" mode="url" k="qurl" placeholder="http://192.168.1.10:8080" value={s.qbitUrl} onCommit={(v) => save({ qbitUrl: v })} />
      <div class="two"><Field label="Логин" k="qu" value={s.qbitUser} onCommit={(v) => save({ qbitUser: v })} /><Field label="Пароль" k="qp" secret value={s.qbitPass} onCommit={(v) => save({ qbitPass: v })} /></div>
      <Field label="Категория для загрузок" k="qc" value={s.qbitCategory} onCommit={(v) => save({ qbitCategory: v })} />
      <TestBtn k="qt" run={() => core.downloads.test()} />
    </Block>
    <Block title="Максимальная скорость" text="Меняет настройки самих программ: в TorrServer увеличивает кэш и число соединений, в qBittorrent снимает ограничения скорости. Действует для всех, кто ими пользуется.">
      {!s.torrserverUrl && !s.qbitUrl && <p class="muted">Сначала подключите TorrServer или qBittorrent.</p>}
      {s.torrserverUrl && <TestBtn k="b1" label={'Ускорить ' + srvName()} ask={['Ускорить TorrServer?', 'TorrServer перезапустит соединения. Если кто-то сейчас смотрит через него видео, показ прервётся.', 'Ускорить']} run={() => core.torrserver.boost()} />}{s.qbitUrl && <TestBtn k="b2" label="Ускорить qBittorrent" run={() => core.downloads.boost()} />}
    </Block>
  </>;
}
const srvName = () => { const a = core.servers.active(); return a && a.name !== 'TorrServer' ? `«${a.name}»` : 'TorrServer'; };

/** TorrServers: the list is the same on every device, which one is used and which are off is chosen here. */
function Servers() {
  const list = useServers(), [open, setOpen] = useState(''), [url, setUrl] = useState(''), [name, setName] = useState('');
  useEffect(() => { list.forEach((x) => { if (x.enabled && x.url) void checkServer(x.id); }); }, []);
  const add = () => {
    const u = url.trim();
    if (!u) { toast('Укажите адрес сервера', 'bad'); return; }
    const before = core.servers.list().length;
    const x = core.servers.add({ name, url: u });
    if (core.servers.list().length === before) { toast(`Этот сервер уже есть в списке: «${x.name}»`, 'info'); return; }
    setUrl(''); setName('');
    toast(`«${x.name}» добавлен`);
    void checkServer(x.id, true).then((h) => { if (h && h.state === 'auth') setOpen(x.id); });
  };
  return <>
    <Block title="TorrServer" text={list.length > 1 ? 'Показывает торрент сразу, не дожидаясь полной загрузки. Список серверов общий для ваших устройств, а через какой смотреть, выбирается на каждом устройстве отдельно.' : 'Показывает торрент сразу, не дожидаясь полной загрузки. Можно добавить несколько, например дома и на роутере.'}>
      {!list.length && <p class="muted">Пока ни одного. Найдите его в сети выше или впишите адрес ниже.</p>}
    </Block>
    {list.map((x) => <ServerCard key={x.id} x={x} open={open === x.id} onOpen={(v) => setOpen(v ? x.id : '')} single={list.length < 2} />)}
    <Block title={list.length ? 'Добавить ещё сервер' : 'Добавить сервер'}>
      <div class="two"><Field label="Название" k="sname" value={name} onInput={setName} onCommit={setName} placeholder="Например, Дом" /><Field label="Адрес" mode="url" k="surl" value={url} onInput={setUrl} onCommit={setUrl} placeholder="http://192.168.1.10:8090" /></div>
      <div class="acts"><Btn kind={list.length ? 'soft' : 'primary'} icon="plus" k="sadd" onClick={add}>Добавить</Btn></div>
    </Block>
  </>;
}
function ServerCard({ x, open, onOpen, single }: { x: ServerView; open: boolean; onOpen: (v: boolean) => void; single: boolean }) {
  const upd = (p: Partial<ServerView>) => core.servers.update(x.id, p);
  const [busy, setBusy] = useState(false);
  const check = () => { setBusy(true); void checkServer(x.id, true).then(() => setBusy(false)); };
  const del = () => confirm(`Удалить «${x.name}»?`, x.local ? 'Этот сервер есть только на этом устройстве.'
    : 'Сервер пропадёт из списка на всех ваших устройствах, где включена синхронизация. Если он не нужен только здесь, выключите его на этом устройстве.', [
    { label: x.local ? 'Удалить' : 'Удалить на всех устройствах', kind: 'danger', run: () => { core.servers.remove(x.id); toast(`«${x.name}» удалён`); } },
    ...(!x.local && x.enabled ? [{ label: 'Выключить только здесь', run: () => core.servers.setEnabled(x.id, false) }] : [])]);
  return (
    <section class={cx('block ix srv', !x.enabled && 'off')} aria-label={x.name}>
      <div class="ix-h"><h2>{x.name}{x.active && !single && <i class="srv-badge">Сейчас смотрим через него</i>}</h2>{x.enabled ? <Health id={x.id} /> : <span class="srv-h">Выключен здесь</span>}</div>
      <p class="muted url-t">{x.url.replace(/^https?:\/\//, '') || 'Адрес не указан'}{x.local ? ', только на этом устройстве' : ''}</p>
      <div class="acts" data-group>
        {!x.active && x.enabled && x.url && <Btn small icon="check" k={'use' + x.id} onClick={() => { core.servers.setActive(x.id); toast(`Теперь через «${x.name}»`); }}>Смотреть через него</Btn>}
        {x.enabled && <Btn small icon="refresh" busy={busy} k={'chk' + x.id} onClick={check}>Проверить</Btn>}
        <Btn small icon="sliders" pressed={open} k={'ed' + x.id} onClick={() => onOpen(!open)}>{open ? 'Свернуть' : 'Изменить'}</Btn>
        {!single || !x.enabled ? <Toggle on={x.enabled} label={`${x.name} на этом устройстве`} text={['Включён здесь', 'Выключен здесь']} k={'on' + x.id} onChange={(v) => core.servers.setEnabled(x.id, v)} /> : null}
      </div>
      {open && <div class="srv-ed">
        <Field label="Название" k={'n' + x.id} value={x.name} onCommit={(v) => upd({ name: v || 'TorrServer' })} placeholder="Например, Дом или Роутер" />
        <Field label="Адрес" mode="url" k={'u' + x.id} value={x.url} onCommit={(v) => { upd({ url: v }); if (v) void checkServer(x.id, true); }} placeholder="http://192.168.1.10:8090" />
        <div class="two"><Field label="Логин, если задан" k={'l' + x.id} value={x.user} onCommit={(v) => { upd({ user: v }); void checkServer(x.id, true); }} /><Field label="Пароль" k={'p' + x.id} secret value={x.pass} onCommit={(v) => { upd({ pass: v }); void checkServer(x.id, true); }} /></div>
        <div class="acts"><Btn small icon="trash" kind="danger" k={'del' + x.id} onClick={del}>Удалить</Btn></div>
      </div>}
    </section>
  );
}
const KINDS = { jackett: 'Jackett', prowlarr: 'Prowlarr', torrserver: 'Поиск TorrServer', archive: 'Internet Archive' };
function Sources() {
  const s = useSettings(), ix = s.indexers;
  const upd = (id: string, p: Partial<Settings['indexers'][number]>) => save({ indexers: core.settings.get().indexers.map((x) => (x.id === id ? { ...x, ...p } : x)) });
  const add = (kind: keyof typeof KINDS) => { const cur = core.settings.get().indexers; save({ indexers: cur.concat({ id: kind + '-' + Date.now().toString(36), kind, name: KINDS[kind], url: '', apiKey: '', enabled: true }) }); };
  return <>
    <Block title="Где искать торренты" text="Jackett и Prowlarr собирают результаты с трекеров, которые вы сами в них добавили. Internet Archive отдаёт фильмы, ставшие общественным достоянием.">
      <Discover only={['jackett', 'prowlarr']} />
    </Block>
    {ix.map((x) => (
      <section class="block ix" key={x.id}>
        <div class="ix-h"><h2>{x.name || KINDS[x.kind]}</h2><Toggle on={x.enabled} label={x.name} k={'on' + x.id} onChange={(v) => upd(x.id, { enabled: v })} /></div>
        {(x.kind === 'jackett' || x.kind === 'prowlarr') && <><Field label="Адрес" mode="url" k={'u' + x.id} placeholder={x.kind === 'jackett' ? 'http://192.168.1.10:9117' : 'http://192.168.1.10:9696'} value={x.url} onCommit={(v) => upd(x.id, { url: v })} />
          <Field label="API-ключ" secret k={'key' + x.id} value={x.apiKey} onCommit={(v) => upd(x.id, { apiKey: v })} hint={x.apiKey ? undefined : x.kind === 'jackett' ? 'Скопируйте с главной страницы Jackett, справа вверху. Если сервер работает без ключа, оставьте пустым.' : 'В Prowlarr: Settings, General, API Key.'} />{!x.apiKey && <KeyHelp k={'ih' + x.id} intro={x.kind === 'jackett' ? 'Где взять ключ Jackett:' : 'Где взять ключ Prowlarr:'} steps={indexerSteps(x.kind, x.url)} />}</>}
        {x.kind === 'torrserver' && <p class="muted">Использует поиск вашего TorrServer. Его нужно включить в настройках TorrServer.</p>}
        <div class="acts"><TestBtn k={'t' + x.id} run={() => core.torrents.test(x)} />{x.kind !== 'archive' && <Btn small icon="trash" k={'d' + x.id} onClick={() => confirm('Удалить источник?', x.name || KINDS[x.kind], [{ label: 'Удалить', kind: 'danger', run: () => save({ indexers: core.settings.get().indexers.filter((y) => y.id !== x.id) }) }])}>Удалить</Btn>}</div>
      </section>))}
    <Block title="Добавить источник"><div class="acts"><Btn icon="plus" k="aj" onClick={() => add('jackett')}>Jackett</Btn><Btn icon="plus" k="ap" onClick={() => add('prowlarr')}>Prowlarr</Btn>{!ix.some((x) => x.kind === 'torrserver') && <Btn icon="plus" k="at" onClick={() => add('torrserver')}>Поиск TorrServer</Btn>}{!ix.some((x) => x.kind === 'archive') && <Btn icon="plus" k="aa" onClick={() => add('archive')}>Internet Archive</Btn>}</div></Block>
  </>;
}
export function Toggle({ on, label, onChange, k, text = ['Включён', 'Выключен'] }: { on: boolean; label: string; onChange: (v: boolean) => void; k?: string; text?: [string, string] }) {
  return <button type="button" role="switch" aria-checked={on} aria-label={label} class={cx('toggle', on && 'on')} data-f data-k={k} onClick={() => onChange(!on)}><i /><span>{on ? text[0] : text[1]}</span></button>;
}
function Player() {
  const s = useSettings(), q = useQuery('players', () => core.platform.players());
  const list = q.data || [{ id: 'internal', name: 'Встроенный' }];
  return <>
    <Block title="Плеер" text="Выбор действует только на этом устройстве."><Pick title="Открывать в" value={s.player || 'internal'} def="internal" onPick={(v) => save({ player: v })} opts={list.map((p) => ({ v: p.id, label: p.name }))} /></Block>
    <Block title="Что показывать первым" text="Подходящие торренты поднимутся наверх списка, остальные никуда не денутся.">
      <Pick title="Качество" value={s.preferQuality} onPick={(v) => save({ preferQuality: v })} opts={[{ v: '', label: 'Не важно' }].concat(['2160p', '1080p', '720p', '480p'].map((v) => ({ v, label: Q_LABEL[v] })))} />
      <Field label="Озвучка" k="pv" value={s.preferVoice} onCommit={(v) => save({ preferVoice: v })} placeholder="Название студии или «дубляж»" />
    </Block>
  </>;
}
function CatalogSet() {
  const s = useSettings();
  return <>
    <Block title="Источник каталога" text={core.catalog.source() === 'tmdb' ? 'Работает TMDB: описания на русском, актёры, части и подборки.' : 'Ключа TMDB нет, работает упрощённый каталог Cinemeta: описания на английском, меньше подборок.'}>
      <Field label="Ключ TMDB" secret k="tmdb" value={s.tmdbKey} onCommit={(v) => save({ tmdbKey: v.replace(/\s+/g, '') })} hint="Подойдёт и короткий API Key, и длинный Read Access Token." /><KeyHelp k="th" intro="Как получить ключ TMDB (бесплатно, около 5 минут):" steps={TMDB_STEPS} />
      <div class="keyhelp">{ui.tv && <Qr text="https://www.themoviedb.org/settings/api" />}<div><p>Ключ бесплатный. Войдите или зарегистрируйтесь на TMDB, откройте страницу ключей и скопируйте любой из двух.</p><p><b class="url">themoviedb.org/settings/api</b></p>{ui.tv ? <p class="muted">Длинный ключ удобнее вставить на телефоне и передать сюда: «Перенос настроек».</p> : <Btn small icon="external" k="tmdbopen" onClick={() => core.platform.openExternal('https://www.themoviedb.org/settings/api')}>Открыть страницу ключей</Btn>}</div></div>
      <Field label="Прокси для TMDB" mode="url" k="tpx" value={s.tmdbProxy} onCommit={(v) => save({ tmdbProxy: v })} placeholder="https://" hint="Нужен, если TMDB не открывается у вашего провайдера." />
    </Block>
    <Block title="Рейтинг IMDb"><Field label="Ключ OMDb" secret k="omdb" value={s.omdbKey} onCommit={(v) => save({ omdbKey: v.trim() })} hint="Необязательно, но с ключом рейтинг будет у большего числа фильмов." /><KeyHelp k="oh" intro="Как получить ключ OMDb (бесплатно, 2 минуты):" steps={OMDB_STEPS} /></Block>
  </>;
}
function Playlists() {
  const s = useSettings(), [url, setUrl] = useState(''), [name, setName] = useState('');
  const add = () => { const u = url.trim(); if (!/^https?:\/\//i.test(u)) { toast('Ссылка должна начинаться с http:// или https://', 'bad'); return; } save({ playlists: core.settings.get().playlists.concat({ id: 'm' + Date.now().toString(36), name: name.trim() || u.replace(/^https?:\/\//, '').split('/')[0], url: u }) }); setUrl(''); setName(''); toast('Плейлист добавлен'); };
  return <>
    {s.playlists.map((p) => <section class="block ix" key={p.id}><div class="ix-h"><h2>{p.name}</h2><Btn small icon="trash" k={'d' + p.id} onClick={() => confirm('Удалить плейлист?', p.name, [{ label: 'Удалить', kind: 'danger', run: () => save({ playlists: core.settings.get().playlists.filter((x) => x.id !== p.id) }) }])}>Удалить</Btn></div><p class="muted url-t">{p.url}</p></section>)}
    <Block title="Добавить плейлист" text="Ссылка на M3U от провайдера или с вашего сервера. Приложение не содержит собственных каналов."><Field label="Ссылка" mode="url" k="plu" value={url} onInput={setUrl} onCommit={setUrl} placeholder="https://" /><Field label="Название" k="pln" value={name} onInput={setName} onCommit={setName} /><div class="acts"><Btn kind="primary" icon="plus" k="pla" onClick={add}>Добавить</Btn></div></Block>
  </>;
}
const Sync = () => <Block title="Google Диск" text="Избранное, история, места остановки и настройки будут одинаковыми на всех устройствах. Данные лежат в одном файле «Home Box Lampa — синхронизация» на вашем Диске. Приложение видит только файлы, которые создало само. Туда же попадают адреса, API-ключи и пароли подключённых служб, чтобы не вводить их заново."><Google /></Block>;
function Transfer() {
  const exp = () => {
    const a = document.createElement('a'), u = URL.createObjectURL(new Blob([core.settings.exportJson()], { type: 'application/json' }));
    a.href = u; a.download = 'homebox-lampa.json'; document.body.appendChild(a); a.click(); document.body.removeChild(a); setTimeout(() => URL.revokeObjectURL(u), 5000);
  };
  const imp = (t: string): boolean => { try { core.settings.importJson(t); toast('Настройки загружены'); return true; } catch (e) { toast('Файл не подошёл: ' + errText(e), 'bad'); return false; } };
  return <>
    <Block title="Передать настройки на другое устройство" text="Оба устройства должны быть в одной домашней сети. Вместе с настройками передаются пароли и API-ключи подключённых служб."><PairHost /></Block>
    <Block title="Получить по коду"><PairReceive /></Block>
    {!ui.tv && <Block title="Файл настроек" text="В файле есть ключи и пароли в открытом виде, храните его у себя."><div class="acts"><Btn icon="download" k="exp" onClick={exp}>Сохранить файл</Btn>
      <Btn icon="share" k="imp" onClick={() => { const i = document.createElement('input'); i.type = 'file'; i.accept = '.json,application/json'; i.onchange = () => { const f = i.files && i.files[0]; if (!f) return; const r = new FileReader(); r.onload = () => { imp(String(r.result)); }; r.readAsText(f); }; i.click(); }}>Загрузить из файла</Btn>
      <Btn kind="plain" k="paste" onClick={() => dialog((close) => <Paste close={close} imp={imp} />)}>Вставить текстом</Btn></div></Block>}
  </>;
}
function Paste({ close, imp }: { close: () => void; imp: (t: string) => boolean }) {
  const [t, set] = useState('');
  return <Modal onClose={close} label="Вставить настройки"><h2>Вставить настройки</h2><textarea data-f data-af class="ta" rows={6} value={t} aria-label="Текст настроек" onInput={(e) => set((e.target as HTMLTextAreaElement).value)} /><div class="acts"><Btn kind="primary" onClick={() => { if (imp(t)) close(); }}>Загрузить</Btn><Btn kind="plain" onClick={close}>Отмена</Btn></div></Modal>;
}
function About() {
  return <section class="block about"><Lamp /><div><h2>Хоум Бокс Лампа</h2><p>Версия 1.0, {core.platform.deviceName}</p>
    <p class="muted">Приложение ничего не хранит на своих серверах, их нет. Каталог, торренты и видео идут напрямую между этим устройством и службами, которые вы подключили.</p>
    <p class="muted">Данные и изображения фильмов, сериалов и людей: TMDB (themoviedb.org).</p>
    <p class="muted" lang="en">This product uses the TMDB API but is not endorsed or certified by TMDB.</p>
    <div class="acts"><Btn icon="refresh" k="ob" onClick={() => router.push({ name: 'onboarding' })}>Пройти настройку заново</Btn></div></div></section>;
}

/** Jackett and Prowlarr run at home, so the link opens the user's own server. */
function indexerSteps(kind: string, url: string): Array<[string, string, string]> {
  const base = (/^https?:\/\//i.test(url) ? url : 'http://' + (url || (kind === 'jackett' ? 'localhost:9117' : 'localhost:9696'))).replace(/\/+$/, '');
  return kind === 'jackett'
    ? [['Откройте Jackett', 'Его веб-страницу по адресу выше.', base + '/UI/Dashboard'], ['Скопируйте API Key', 'Он справа вверху главной страницы, рядом с кнопкой копирования. Публичные серверы без ключа работают и с пустым полем.', base + '/UI/Dashboard']]
    : [['Откройте Prowlarr', 'Его веб-страницу по адресу выше.', base], ['Скопируйте API Key', 'Settings → General → Security → API Key.', base + '/settings/general']];
}
