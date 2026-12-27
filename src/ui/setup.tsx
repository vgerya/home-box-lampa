// Pieces shared by Settings and first-run setup: discovery, pairing, Google sign-in.
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import qrcode from 'qrcode-generator';
import type { DeviceCode, Found, Settings } from '../core/types';
import { sameServer } from '../core/servers';
import { Bar, Btn, Field } from './components';
import { Icon } from './icons';
import { focusEl, isKb } from './nav';
import { core, toast, ui, useCore, useSettings } from './store';
import { ago, clock, errText, isAbort } from './util';

export function Qr({ text }: { text: string }) {
  const { d, n } = useMemo(() => {
    const q = qrcode(0, 'M'); q.addData(text); q.make();
    const n = q.getModuleCount(); let d = '';
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (q.isDark(y, x)) d += `M${x} ${y}h1v1h-1z`;
    return { d, n };
  }, [text]);
  return <svg class="qr" viewBox={`-3 -3 ${n + 6} ${n + 6}`} role="img" aria-label={'QR-код: ' + text}><path fill="#fff" d={`M-3-3h${n + 6}v${n + 6}h-${n + 6}z`} /><path fill="#0a0a0b" d={d} shape-rendering="crispEdges" /></svg>;
}

const KIND: Record<Found['kind'], string> = { torrserver: 'TorrServer', jackett: 'Jackett', prowlarr: 'Prowlarr', qbittorrent: 'qBittorrent', homebox: 'Хоум Бокс' };
const norm = (u: string) => u.replace(/\/+$/, '').toLowerCase();
export function applied(f: Found, s: Settings): boolean {
  if (f.kind === 'torrserver') return s.servers.some((x) => sameServer(x.url, f.url));
  if (f.kind === 'qbittorrent') return norm(s.qbitUrl) === norm(f.url);
  return s.indexers.some((i) => norm(i.url) === norm(f.url));
}
export function apply(f: Found) {
  const s = core.settings.get();
  if (f.kind === 'torrserver') {
    // found servers join the list; the one in use changes only if there was none
    const had = core.servers.active();
    const x = core.servers.add({ url: f.url });
    toast(had ? `«${x.name}» добавлен в список серверов` : 'TorrServer подключён', 'ok');
    return;
  } else if (f.kind === 'qbittorrent') core.settings.set({ qbitUrl: f.url });
  else if (f.kind === 'jackett' || f.kind === 'prowlarr') core.settings.set({ indexers: s.indexers.concat({ id: f.kind + '-' + Date.now().toString(36), kind: f.kind, name: KIND[f.kind], url: f.url, apiKey: '', enabled: true }) });
  toast(f.kind === 'jackett' || f.kind === 'prowlarr' ? `${KIND[f.kind]} добавлен. Осталось вписать API-ключ` : `${KIND[f.kind]} подключён`, 'ok');
}
export function Discover({ only, auto, onReceive }: { only?: Found['kind'][]; auto?: boolean; onReceive?: (url: string) => void }) {
  const set = useSettings();
  const [st, setSt] = useState<{ run: boolean; done: number; total: number; found: Found[]; end: boolean; err?: string }>({ run: false, done: 0, total: 0, found: [], end: false });
  const ac = useRef<AbortController | null>(null);
  const start = () => {
    const c = new AbortController(); if (ac.current) ac.current.abort(); ac.current = c;
    setSt({ run: true, done: 0, total: 0, found: [], end: false });
    const add = (f: Found) => setSt((o) => (c.signal.aborted || o.found.some((x) => x.url === f.url && x.kind === f.kind) ? o : { ...o, found: o.found.concat(f) }));
    core.discovery.scan(add, (done, total) => { if (!c.signal.aborted) setSt((o) => ({ ...o, done, total })); }, c.signal)
      .then((all) => { if (c.signal.aborted) return; all.forEach(add); setSt((o) => ({ ...o, run: false, end: true })); }, (e) => { if (!c.signal.aborted) setSt((o) => ({ ...o, run: false, end: true, err: isAbort(e) ? undefined : errText(e) })); });
  };
  useEffect(() => { if (auto) start(); return () => { if (ac.current) ac.current.abort(); }; }, []);
  // Someone waiting on "Пропустить"/"Остановить" gets the found service under the cursor: one press connects it.
  const box = useRef<HTMLDivElement>(null), hinted = useRef(false);
  useEffect(() => {
    const a = document.activeElement as HTMLElement | null, b = box.current!.querySelector<HTMLElement>('.found .btn');
    if (b && !hinted.current && isKb() && a && (a.dataset.k === 'next' || a.dataset.k === 'scan')) { hinted.current = true; focusEl(b); }
  }, [st.found.length]);
  const list = st.found.filter((f) => !only || only.indexOf(f.kind) >= 0);
  return (
    <div class="disc" ref={box}>
      {st.run ? <div class="disc-r"><div role="status"><b>Ищем в домашней сети</b><Bar v={st.total ? st.done / st.total : 0.04} /></div><Btn small k="scan" onClick={() => { if (ac.current) ac.current.abort(); setSt((o) => ({ ...o, run: false, end: true })); }}>Остановить</Btn></div>
        : <Btn kind={list.length ? 'soft' : 'primary'} icon="wifi" k="scan" onClick={start}>{st.end ? 'Искать ещё раз' : 'Найти в сети'}</Btn>}
      {list.map((f) => { const on = f.kind !== 'homebox' && applied(f, set); return (
        <div class="found" key={f.kind + f.url}><div><b>{f.label || KIND[f.kind]}</b><small>{f.url.replace(/^https?:\/\//, '')}</small></div>
          {on ? <span class="res ok"><Icon n="check" />Подключён</span> : f.kind === 'homebox' ? onReceive && <Btn small kind="primary" k={'a' + f.url} onClick={() => onReceive(f.url)}>Взять настройки</Btn> : <Btn small kind="primary" k={'a' + f.url} onClick={() => apply(f)}>Подключить</Btn>}</div>); })}
      {st.err && <p class="res bad"><Icon n="warn" />{st.err}</p>}
      {st.end && !st.err && !list.length && <p class="muted">Ничего не нашлось. Проверьте, что служба запущена и устройства в одной сети, или введите адрес вручную.</p>}
    </div>
  );
}

function useCountdown(at?: number): number {
  const [, f] = useState(0);
  useEffect(() => { if (!at) return; const t = window.setInterval(() => f((x) => x + 1), 1000); return () => clearInterval(t); }, [at]);
  return at ? Math.max(0, Math.round((at - Date.now()) / 1000)) : 0;
}
export function PairHost() {
  const [h, set] = useState<{ code: string; expiresAt: number; stop(): void } | null>(null), [busy, setBusy] = useState(false);
  const ref = useRef(h); ref.current = h;
  const sec = useCountdown(h ? h.expiresAt : undefined);
  useEffect(() => () => { if (ref.current) ref.current.stop(); }, []);
  if (!core.pairing.canHost()) return <p class="muted">Это устройство может только получать настройки. Код показывает другое устройство, например телефон: откройте этот же раздел там.</p>;
  if (h && sec > 0) return <div class="codebox"><div><p>Введите код на другом устройстве</p><strong class="code">{h.code}</strong><p class="muted">Действует ещё {clock(sec)}. Передаются адреса, ключи и пароли, показывайте код только своим.</p><Btn small k="stop" onClick={() => { h.stop(); set(null); }}>Готово</Btn></div></div>;
  return <><Btn icon="share" k="host" busy={busy} onClick={() => { setBusy(true); core.pairing.host().then((x) => { set(x); setBusy(false); }, (e) => { setBusy(false); toast(errText(e), 'bad'); }); }}>Показать код</Btn>{h && <p class="muted">Код устарел, запросите новый.</p>}</>;
}
export function PairReceive({ url, onDone }: { url?: string; onDone?: () => void }) {
  const [code, setCode] = useState(''), [addr, setAddr] = useState(url || ''), [st, set] = useState<{ busy?: boolean; err?: string; ok?: boolean }>({}), [manual, setManual] = useState(!!url);
  useEffect(() => { if (url) { setAddr(url); setManual(true); } }, [url]);
  const go = (c: string) => { if (!c.trim()) { set({ err: 'Введите код с другого устройства.' }); return; } set({ busy: true }); core.pairing.receive(c.trim(), addr.trim() || undefined).then(() => { set({ ok: true }); toast('Настройки получены'); if (onDone) onDone(); }, (e) => { set({ err: errText(e) }); setManual(true); }); };
  return (
    <div class="pair">
      <Field label="Код с другого устройства" mode="numeric" k="code" value={code} onInput={setCode} onCommit={setCode} placeholder="000 000" />
      {manual && <Field label="Адрес того устройства, если само не нашлось" mode="url" k="paddr" value={addr} onInput={setAddr} onCommit={setAddr} placeholder="192.168.1.5" />}
      <div class="acts"><Btn kind="primary" k="recv" busy={st.busy} onClick={() => go(code)}>Получить настройки</Btn></div>
      {st.err && <p class="res bad" role="alert"><Icon n="warn" />{st.err}</p>}{st.ok && <p class="res ok"><Icon n="check" />Настройки получены</p>}
    </div>
  );
}

export function Google() {
  useCore('sync');
  const s = useSettings(), st = core.sync.status();
  const [c, setC] = useState<DeviceCode | null>(null), [busy, setBusy] = useState(false), [err, setErr] = useState(''), [own, setOwn] = useState(false);
  const ac = useRef<AbortController | null>(null), sec = useCountdown(c ? c.expiresAt : undefined);
  useEffect(() => () => { if (ac.current) ac.current.abort(); }, []);
  const stop = () => { if (ac.current) ac.current.abort(); setC(null); setBusy(false); };
  const go = () => {
    const a = new AbortController(); ac.current = a; setErr(''); setBusy(true);
    core.sync.connect((x) => { if (!a.signal.aborted) setC(x); }, a.signal).then(() => { setC(null); setBusy(false); toast('Google Диск подключён'); }, (e) => { if (a.signal.aborted || isAbort(e)) return; setC(null); setBusy(false); setErr(errText(e)); });
  };
  const fields = <><Field label="Google client ID" k="gid" value={s.googleClientId} onCommit={(v) => core.settings.set({ googleClientId: v })} hint="Тип клиента в Google Cloud: «TV and Limited Input devices»." /><Field label="Client secret" k="gsec" secret value={s.googleClientSecret} onCommit={(v) => core.settings.set({ googleClientSecret: v })} /><GoogleHelp /></>;
  if (st.state !== 'off') return (
    <div><p class={'res ' + (st.state === 'error' ? 'bad' : 'ok')}><Icon n={st.state === 'error' ? 'warn' : 'cloud'} />{st.state === 'syncing' ? 'Синхронизируем' : st.state === 'error' ? st.message || 'Синхронизация не прошла' : st.account ? 'Подключён ' + st.account : 'Google Диск подключён'}</p>
      {st.lastSync && <p class="muted">Последний обмен: {ago(st.lastSync)}</p>}
      <div class="acts"><Btn kind="primary" icon="refresh" k="sync" busy={st.state === 'syncing'} onClick={() => { core.sync.now().catch((e) => toast(errText(e), 'bad')); }}>Синхронизировать сейчас</Btn>{st.state === 'error' && <Btn k="again" onClick={go}>Войти заново</Btn>}<Btn kind="plain" k="off" onClick={() => { core.sync.disconnect().then(() => toast('Google Диск отключён. Данные на устройстве остались', 'info'), (e) => toast(errText(e), 'bad')); }}>Отключить</Btn></div></div>
  );
  if (c && sec > 0) return (
    <div class="codebox"><Qr text={c.verificationUrl} /><div><p>Наведите камеру телефона на QR-код или откройте</p><b class="url">{c.verificationUrl.replace(/^https?:\/\/(www\.)?/, '')}</b><p>и введите</p><strong class="code">{c.userCode}</strong><p class="muted">Ждём подтверждения, ещё {clock(sec)}</p><div class="acts">{!ui.tv && <Btn small kind="primary" icon="external" k="gopen" onClick={() => core.platform.openExternal(c.verificationUrl)}>Открыть страницу</Btn>}<Btn small k="cancel" onClick={stop}>Отмена</Btn></div></div></div>
  );
  return (
    <div>
      <div class="acts"><Btn kind="primary" icon="cloud" k="google" busy={busy} onClick={go}>Подключить Google Диск</Btn><Btn kind="plain" k="own" onClick={() => setOwn(!own)}>{own ? 'Скрыть ключи' : 'Свои ключи Google'}</Btn></div>
      {c && sec <= 0 && <p class="muted">Код устарел, запросите новый.</p>}
      {err && <p class="res bad" role="alert"><Icon n="warn" />{err}</p>}
      {own && fields}
    </div>
  );
}

const GC = 'https://console.cloud.google.com';
const GOOGLE_STEPS: Array<[string, string, string]> = [
  ['Создайте проект', 'Например, «Home Box Lampa». Дальше везде проверяйте, что вверху выбран он.', GC + '/projectcreate'],
  ['Включите Google Drive API', 'Кнопка Enable. Если написано API Enabled, уже включён.', GC + '/apis/library/drive.googleapis.com'],
  ['Настройте приложение', 'Get started: название, почта, тип аудитории External.', GC + '/auth/overview'],
  ['Добавьте доступ к данным', 'Add or remove scopes → вставьте https://www.googleapis.com/auth/drive.appdata → Update → Save.', GC + '/auth/scopes'],
  ['Опубликуйте приложение', 'Publish app. Без этого вход сбрасывается через 7 дней. Логотип не загружайте.', GC + '/auth/audience'],
  ['Создайте клиент', 'Create client → тип «TVs and Limited Input devices» → Create. Скопируйте Client ID и Client secret сюда.', GC + '/auth/clients'],
];
const GOOGLE_GUIDE = 'https://github.com/vgerya/home-box-lampa#readme';

/** Numbered steps with a direct link each. On TV links can't be opened, so the address is shown and a QR leads to the README guide. */
export function KeyHelp({ intro, steps, tail, k }: { intro: string; steps: Array<[string, string, string]>; tail?: string; k: string }) {
  return (
    <div class="ghelp">
      <p class="muted">{intro}</p>
      <ol>{steps.map(([t, d, url], i) => (
        <li key={i}><b>{t}.</b> {d}{ui.tv ? <span class="url"> {url.replace(/^https:\/\//, '')}</span> : <> <Btn small kind="plain" icon="external" k={k + i} onClick={() => core.platform.openExternal(url)}>Открыть</Btn></>}</li>
      ))}</ol>
      {tail && <p class="muted">{tail}</p>}
      {ui.tv && <div class="codebox"><Qr text={GOOGLE_GUIDE} /><div><p>Наведите камеру телефона, чтобы открыть инструкцию со ссылками</p></div></div>}
    </div>
  );
}
function GoogleHelp() {
  return <KeyHelp k="gh" intro="Как получить ключи (бесплатно, около 5 минут, лучше с компьютера):" steps={GOOGLE_STEPS} tail="Если пишет «не разрешает доступ к данным приложения»: проверьте тип клиента, шаги 2 и 4, и подождите 5 минут." />;
}
export const TMDB_STEPS: Array<[string, string, string]> = [
  ['Зарегистрируйтесь на TMDB', 'И подтвердите почту по ссылке из письма, иначе ключ не заработает.', 'https://www.themoviedb.org/signup'],
  ['Запросите ключ', 'Settings → API → Request an API Key → Developer. Название: Home Box Lampa, тип: Personal, описание: личное некоммерческое приложение.', 'https://www.themoviedb.org/settings/api'],
  ['Скопируйте API Key', 'Короткий ключ со страницы API. Подойдёт и длинный Read Access Token.', 'https://www.themoviedb.org/settings/api'],
];
export const OMDB_STEPS: Array<[string, string, string]> = [
  ['Закажите бесплатный ключ', 'Тариф FREE (1000 запросов в день), укажите почту.', 'https://www.omdbapi.com/apikey.aspx'],
  ['Активируйте ключ', 'В письме от OMDb будет ключ и ссылка активации. Нажмите её, иначе ключ не заработает.', 'https://mail.google.com'],
  ['Вставьте ключ сюда', 'Без ключа рейтинг IMDb всё равно показывается, но не для всех фильмов.', 'https://www.omdbapi.com'],
];
