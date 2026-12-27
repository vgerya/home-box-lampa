// Several TorrServers: shared health state, compact switcher, "watch through another one" offers, settings list.
import { useEffect, useState } from 'preact/hooks';
import type { TorrServerEntry, TorrServerHealth } from '../core/types';
import { Btn, Field, Modal, confirm } from './components';
import { Icon } from './icons';
import { core, dialog, toast, ui, useActive, useForce, useSettings } from './store';
import { cx, errText } from './util';

const hostOf = (u: string) => u.replace(/^https?:\/\//i, '').replace(/[:/].*$/, '');
export const normUrl = (u: string) => u.trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '').toLowerCase();

let state: Record<string, TorrServerHealth> = {}, sig = '', at = 0, pending: Promise<void> | null = null;
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());
const signature = () => core.torrserver.servers().items.map((s) => [s.id, s.url, s.user, s.pass].join(' ')).join('|');
/** One request for all watchers. A changed list makes earlier answers void. */
export function checkServers(force = false): Promise<void> {
  const now = signature();
  if (now !== sig) { sig = now; state = {}; at = 0; pending = null; }
  if (!now) return Promise.resolve();
  if (pending) return pending;
  if (!force && Date.now() - at < 15000) return Promise.resolve();
  const p: Promise<void> = core.torrserver.health().then((l) => { if (pending !== p) return; state = {}; l.forEach((h) => { state[h.id] = h; }); at = Date.now(); }, () => {}).then(() => { if (pending === p) { pending = null; emit(); } });
  pending = p; emit();
  return p;
}
export function useServers(watch = true) {
  useSettings();
  const f = useForce(), active = useActive() && watch, { items, activeId } = core.torrserver.servers(), key = signature();
  useEffect(() => { subs.add(f); return () => { subs.delete(f); }; }, []);
  useEffect(() => {
    if (!active) return;
    const tick = () => { if (!document.hidden) void checkServers(); };
    tick();
    const t = window.setInterval(tick, 20000);
    return () => clearInterval(t);
  }, [active, key]);
  const fresh = key === sig ? state : {}, cur = items.filter((s) => s.id === activeId)[0];
  const alt = items.filter((s) => s.id !== activeId && fresh[s.id] && fresh[s.id].online).sort((a, b) => (fresh[a.id].latencyMs || 0) - (fresh[b.id].latencyMs || 0))[0];
  return { items, activeId, cur, health: fresh, busy: !!pending, down: !!cur && !!fresh[cur.id] && !fresh[cur.id].online, alt };
}
const denied = (h?: TorrServerHealth) => !!h && !h.online && /парол|логин/i.test(h.message || '');
const stateText = (h?: TorrServerHealth) => denied(h) ? 'не подошёл пароль' : (!h ? 'проверяем' : h.online ? (h.latencyMs != null ? Math.round(h.latencyMs) + ' мс' : 'в сети') : 'не отвечает');
const Dot = ({ h }: { h?: TorrServerHealth }) => <i class={cx('dot', h && (h.online ? 'on' : 'off'))} aria-hidden="true" />;

export function switchTo(s: TorrServerEntry) { core.torrserver.useServer(s.id); toast(`Теперь через «${s.name}»`); }

/** Shown only when there is a choice. OK opens the list with an online alternative already focused, second OK switches. */
export function ServerSwitch() {
  const { items, cur, health } = useServers();
  if (items.length < 2) return null;
  const h = cur && health[cur.id];
  return (
    <button type="button" class="pick srv" data-f data-k="srv" aria-haspopup="listbox" aria-label={`TorrServer: ${cur ? cur.name + ', ' + stateText(h) : 'не выбран'}. Сменить`} onClick={() => dialog((close) => <ServerList close={close} />)}>
      <Dot h={h} /><b>{cur ? cur.name : 'Выбрать сервер'}</b><small>{cur && stateText(h)}</small><Icon n="down" />
    </button>
  );
}
function ServerList({ close }: { close: () => void }) {
  const { items, activeId, health, alt } = useServers();
  const [first] = useState(() => (alt || items.filter((s) => s.id !== activeId)[0] || items[0]).id);
  return (
    <Modal onClose={close} label="Через какой TorrServer смотреть" cls="sheet">
      <h2>Через какой TorrServer смотреть</h2>
      <div class="opts" role="listbox">{items.map((s) => <button type="button" key={s.id} role="option" aria-selected={s.id === activeId} data-f data-k={'o' + s.id} data-af={s.id === first ? '' : undefined} class={cx('opt', s.id === activeId && 'on')}
        onClick={() => { close(); if (s.id !== activeId) switchTo(s); }}><Dot h={health[s.id]} /><span class="opt-t">{s.name}<small>{hostOf(s.url)}, {stateText(health[s.id])}</small></span>{s.id === activeId && <Icon n="check" />}</button>)}</div>
    </Modal>
  );
}

/** After a failure: tells whether the active server is to blame and which one could take over. Never switches by itself. */
export function useTakeover(failed: boolean) {
  const s = useServers();
  useEffect(() => { if (failed) void checkServers(true); }, [failed]);
  const name = s.cur ? s.cur.name : 'TorrServer', h = s.cur && s.health[s.cur.id], alt = s.down ? s.alt : undefined;
  return { alt, title: denied(h) ? `«${name}» не принял логин или пароль` : `«${name}» не отвечает`, text: alt ? `«${alt.name}» сейчас в сети, можно продолжить через него.` : '' };
}
export async function canTakeover(): Promise<boolean> {
  await checkServers(true);
  const { items, activeId } = core.torrserver.servers();
  return !!activeId && !!state[activeId] && !state[activeId].online && items.some((s) => s.id !== activeId && state[s.id] && state[s.id].online);
}
export const viaLabel = (s: TorrServerEntry) => `Смотреть через «${s.name}»`;
/** For one-off actions: offers the other server and repeats the action through it. */
export async function offerTakeover(e: unknown, retry: () => void) {
  await checkServers(true);
  const { items, activeId } = core.torrserver.servers(), cur = items.filter((s) => s.id === activeId)[0];
  const alt = items.filter((s) => s.id !== activeId && state[s.id] && state[s.id].online)[0];
  if (!cur || !alt || !state[cur.id] || state[cur.id].online) { toast(errText(e), 'bad'); return; }
  dialog((close) => (
    <Modal onClose={close} label="Сервер недоступен"><h2>{denied(state[cur.id]) ? `«${cur.name}» не принял логин или пароль` : `«${cur.name}» не отвечает`}</h2><p>«{alt.name}» сейчас в сети, можно продолжить через него.</p>
      <div class="acts"><Btn kind="primary" icon="play" af onClick={() => { close(); switchTo(alt); retry(); }}>{viaLabel(alt)}</Btn><Btn kind="plain" onClick={close}>Закрыть</Btn></div></Modal>
  ));
}

export function addServer(url: string, name?: string): TorrServerEntry {
  const { items, activeId } = core.torrserver.servers();
  const s = core.torrserver.saveServer({ name: name || (items.length ? 'TorrServer ' + hostOf(url) : 'TorrServer'), url });
  if (!activeId) core.torrserver.useServer(s.id);
  return s;
}
/** Single address field of the first-run wizard: edits the active server or creates the first one. */
export function setMainUrl(url: string) {
  const { items, activeId } = core.torrserver.servers(), cur = items.filter((s) => s.id === activeId)[0];
  // an empty field disconnects this device only, the entry stays in the shared list
  if (!url) core.settings.set({ torrserverUrl: '' });
  else if (cur) core.torrserver.saveServer({ ...cur, url }); else addServer(url);
}

function EditServer({ s, close }: { s?: TorrServerEntry; close: () => void }) {
  const [v, set] = useState({ name: s ? s.name : '', url: s ? s.url : '', user: (s && s.user) || '', pass: (s && s.pass) || '' }), [err, setErr] = useState('');
  const put = (k: 'name' | 'url' | 'user' | 'pass') => (x: string) => set((o) => ({ ...o, [k]: x }));
  const save = () => {
    const url = v.url.trim();
    if (!url) { setErr('Введите адрес, например 192.168.1.10:8090.'); return; }
    if (core.torrserver.servers().items.some((x) => normUrl(x.url) === normUrl(url) && (!s || x.id !== s.id))) { setErr('Сервер с таким адресом уже есть в списке.'); return; }
    try {
      if (s) core.torrserver.saveServer({ id: s.id, name: v.name.trim() || s.name, url, user: v.user.trim(), pass: v.pass });
      else { const n = addServer(url, v.name.trim()); if (v.user || v.pass) core.torrserver.saveServer({ ...n, user: v.user.trim(), pass: v.pass }); }
    } catch (e) { setErr(errText(e)); return; }
    close(); void checkServers(true); toast(s ? 'Сервер сохранён' : 'Сервер добавлен');
  };
  return (
    <Modal onClose={close} label={s ? 'Изменить сервер' : 'Новый TorrServer'}>
      <h2>{s ? 'Изменить сервер' : 'Новый TorrServer'}</h2>
      <Field label="Адрес" mode="url" k="eurl" af placeholder="http://192.168.1.10:8090" value={v.url} onInput={put('url')} onCommit={put('url')} />
      {err && <p class="res bad" role="alert"><Icon n="warn" />{err}</p>}
      <Field label="Название" k="ename" placeholder="Например, Компьютер" value={v.name} onInput={put('name')} onCommit={put('name')} />
      <div class="two"><Field label="Логин, если задан" k="euser" value={v.user} onInput={put('user')} onCommit={put('user')} /><Field label="Пароль" secret k="epass" value={v.pass} onInput={put('pass')} onCommit={put('pass')} /></div>
      <div class="acts"><Btn kind="primary" k="esave" onClick={save}>{s ? 'Сохранить' : 'Добавить'}</Btn><Btn kind="plain" onClick={close}>Отмена</Btn></div>
    </Modal>
  );
}
export function ServersPanel() {
  const { items, activeId, health, busy } = useServers();
  const edit = (s?: TorrServerEntry) => dialog((close) => <EditServer s={s} close={close} />);
  const del = (s: TorrServerEntry) => confirm('Удалить сервер из списка?', `«${s.name}», ${hostOf(s.url)}. Он удалится на всех ваших устройствах с синхронизацией. Сама программа и её торренты останутся.`,
    [{ label: 'Удалить на всех устройствах', kind: 'danger' as const, run: () => core.torrserver.removeServer(s.id) }].concat(s.id === activeId ? [{ label: 'Отключить только на этом', kind: 'soft' as never, run: () => { core.settings.set({ torrserverUrl: '' }); toast('Отключён на этом устройстве', 'info'); } }] : []));
  return (
    <div class="srvs">
      {items.map((s) => { const h = health[s.id], on = s.id === activeId; return (
        <div data-line class={cx('found srv-row', on && 'cur')} key={s.id}>
          <Dot h={h} />
          <div class="srv-m"><b>{s.name}</b><small>{s.url.replace(/^https?:\/\//i, '')}</small><small class={h ? (h.online ? 'ok' : 'bad') : ''}>{h && h.online ? ['В сети', h.latencyMs != null && Math.round(h.latencyMs) + ' мс', h.version].filter(Boolean).join(', ') : h ? h.message || 'Не отвечает' : 'Проверяем'}</small></div>
          <div class="srv-a">{on ? <span class="res ok"><Icon n="check" />Выбран</span> : <Btn small k={'u' + s.id} onClick={() => switchTo(s)}>Выбрать</Btn>}
            <Btn small icon="sliders" k={'e' + s.id} label={'Изменить: ' + s.name} onClick={() => edit(s)} /><Btn small icon="trash" k={'x' + s.id} label={'Удалить: ' + s.name} onClick={() => del(s)} /></div>
        </div>); })}
      <div class="acts"><Btn icon="plus" k="sadd" onClick={() => edit()}>Добавить сервер</Btn>{items.length > 0 && <Btn kind="plain" icon="refresh" k="scheck" busy={busy} onClick={() => { void checkServers(true); }}>Проверить связь</Btn>}</div>
      {items.length > 1 && <p class="muted">Список общий для ваших устройств, а выбранный сервер у {ui.tv ? 'телевизора' : 'каждого устройства'} свой.</p>}
    </div>
  );
}
