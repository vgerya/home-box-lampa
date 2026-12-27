// Several TorrServers: health marks, the switcher for screen headers, and the offer of a working server.
import { useEffect, useRef, useState } from 'preact/hooks';
import type { ServerHealth, ServerView } from '../core/types';
import { Btn, Modal } from './components';
import { Icon } from './icons';
import { focusEl, isKb } from './nav';
import { router } from './router';
import { core, dialog, toast, useCore } from './store';
import { cx } from './util';

const FRESH = 15000;
const inflight: Record<string, Promise<ServerHealth> | undefined> = {};
/** One request per server at a time; a recent answer is reused unless forced. */
export function checkServer(id: string, force = false): Promise<ServerHealth | undefined> {
  const h = core.servers.health(id);
  if (!force && h && Date.now() - h.at < FRESH) return Promise.resolve(h);
  let p = inflight[id];
  if (!p) {
    p = core.servers.check(id);
    inflight[id] = p;
    const done = () => { inflight[id] = undefined; };
    p.then(done, done);
  }
  return p.then((x) => x, () => undefined);
}
export const isChecking = (id: string) => !!inflight[id];
export const usable = () => core.servers.list().filter((x) => x.enabled && x.url);
/** Re-renders on changes of the list and of server health. */
export function useServers(): ServerView[] { useCore('settings'); useCore('servers'); return core.servers.list(); }
export function useActiveId(): string { useCore('settings'); const a = core.servers.active(); return a ? a.id : ''; }

/** Short state for lists: "В сети, 23 мс, MatriX.137", "Не отвечает", "Неверный пароль". */
export function healthText(h: ServerHealth | undefined, checking = false): string {
  if (!h) return checking ? 'Проверяем' : 'Ещё не проверяли';
  switch (h.state) {
    case 'online': return ['В сети', h.latency ? h.latency + ' мс' : '', h.version || ''].filter(Boolean).join(', ');
    case 'offline': return 'Не отвечает';
    case 'auth': return /^Неверный пароль/.test(h.message) ? 'Неверный пароль' : 'Нужен логин и пароль';
    case 'old': return 'Старая версия' + (h.version ? ' ' + h.version : '');
    default: return 'Отвечает не TorrServer';
  }
}
export function Dot({ h }: { h?: ServerHealth }) { return <i class={cx('sdot', h && h.state)} aria-hidden="true" />; }
export function Health({ id }: { id: string }) {
  useCore('servers');
  const h = core.servers.health(id), busy = isChecking(id);
  return <span class={cx('srv-h', h && h.state === 'online' && 'ok', h && h.state !== 'online' && 'bad')} role="status" title={h && h.state !== 'online' ? h.message : undefined}><Dot h={busy && !h ? undefined : h} />{healthText(h, busy)}</span>;
}

const goServers = () => router.push({ name: 'settings', section: 'connect' });

/** Header button: the active server and its state. Hidden while there is only one server to choose from. */
export function ServerSwitch({ onPicked }: { onPicked?: () => void }) {
  const list = useServers().filter((x) => x.enabled && x.url), a = core.servers.active();
  useEffect(() => { list.forEach((x) => { void checkServer(x.id); }); }, [list.map((x) => x.id).join()]);
  if (list.length < 2 || !a) return null;
  return (
    <button type="button" class="pick srv-sw" data-f data-wait data-k="srvsw" aria-haspopup="listbox" aria-label={`Сервер ${a.name}, ${healthText(core.servers.health(a.id))}. Сменить`} onClick={() => pickServer(onPicked)}>
      <Dot h={core.servers.health(a.id)} /><small>Сервер</small><b>{a.name}</b><Icon n="down" />
    </button>
  );
}
/** Two presses from anywhere: open, choose. */
export function pickServer(onPicked?: () => void) { dialog((close) => <ServerSheet close={close} onPicked={onPicked} />); }
function ServerSheet({ close, onPicked }: { close: () => void; onPicked?: () => void }) {
  const list = useServers().filter((x) => x.enabled && x.url);
  useEffect(() => { list.forEach((x) => { void checkServer(x.id); }); }, []);
  const choose = (x: ServerView) => {
    close();
    if (x.active) return;
    core.servers.setActive(x.id);
    toast(`Теперь через «${x.name}»`);
    if (onPicked) onPicked();
  };
  return (
    <Modal onClose={close} label="Через какой TorrServer смотреть" cls="sheet">
      <h2>Через какой TorrServer смотреть</h2>
      <div class="opts" role="listbox">
        {list.map((x) => { const h = core.servers.health(x.id); return (
          <button type="button" key={x.id} role="option" aria-selected={x.active} data-f data-af={x.active ? '' : undefined} class={cx('opt', x.active && 'on')} onClick={() => choose(x)}>
            <span class="opt-l"><Dot h={h} /><span>{x.name}<small>{healthText(h, isChecking(x.id))}</small></span></span>{x.active && <Icon n="check" />}
          </button>); })}
      </div>
      <div class="acts"><Btn kind="plain" icon="gear" onClick={() => { close(); goServers(); }}>Настроить серверы</Btn></div>
    </Modal>
  );
}

/** After a failed call: for a server that does not answer, one button to go on through another one that does.
 *  Nothing is switched until the user presses it. A wrong password leads to the settings instead. */
export function Failover({ onSwitched, verb = 'Смотреть через' }: { onSwitched: () => void; verb?: string }) {
  useCore('servers'); useCore('settings');
  const a = core.servers.active(), h = a ? core.servers.health(a.id) : undefined;
  const down = !!h && h.state === 'offline';
  const [alt, setAlt] = useState<ServerView | null | undefined>(undefined);
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    setAlt(undefined);
    if (!down || !a) return;
    const ac = new AbortController();
    core.servers.alternative(a.id, ac.signal).then((r) => { if (!ac.signal.aborted) setAlt(r ? r.server : null); }, () => { if (!ac.signal.aborted) setAlt(null); });
    return () => ac.abort();
  }, [down, a && a.id]);
  // on TV the offer takes the cursor when it appears next to it: one press switches
  useEffect(() => {
    const b = ref.current && ref.current.querySelector<HTMLElement>('.btn');
    const f = document.activeElement as HTMLElement | null, box = ref.current && ref.current.closest('.acts');
    if (b && alt && isKb() && f && box && box.contains(f)) focusEl(b);
  }, [alt]);
  if (!a || !h) return null;
  if (h.state === 'auth') return <Btn icon="key" onClick={goServers}>Ввести пароль</Btn>;
  if (!down || usable().length < 2) return null;
  return (
    <span ref={ref} class="failover">
      {alt === undefined ? <span class="res" role="status"><span class="dots" aria-hidden="true"><i /><i /><i /></span>Ищем другой сервер</span>
        : alt ? <Btn kind="primary" icon="play" k={'via' + alt.id} onClick={() => { core.servers.setActive(alt.id); toast(`Теперь через «${alt.name}»`); onSwitched(); }}>{verb} «{alt.name}»</Btn>
          : <span class="res bad">Другие серверы тоже не отвечают</span>}
    </span>
  );
}

/** For actions without a screen of their own: the error with the offer of another server, or just a toast. */
export function serverTrouble(message: string, retry: () => void) {
  const a = core.servers.active(), h = a ? core.servers.health(a.id) : undefined;
  if (!a || !h || h.state !== 'offline' || usable().length < 2) { toast(message, 'bad'); return; }
  dialog((close) => (
    <Modal onClose={close} label={`«${a.name}» не отвечает`}>
      <h2>«{a.name}» не отвечает</h2><p>{message}</p>
      <div class="acts"><Failover onSwitched={() => { close(); retry(); }} /><Btn kind="plain" af onClick={close}>Закрыть</Btn></div>
    </Modal>
  ));
}
