import { useEffect, useState } from 'preact/hooks';
import { Btn, Field, Screen, TestBtn } from '../components';
import { Icon, Lamp } from '../icons';
import { forgetFocus } from '../nav';
import { router } from '../router';
import { Discover, Google, PairReceive } from '../setup';
import { setMainUrl } from '../servers';
import { core, useCore, useSettings } from '../store';
import { cx, lsSet } from '../util';

export function Onboarding() {
  const [step, setStep] = useState(0), [way, setWay] = useState<'' | 'code' | 'google'>('');
  const s = useSettings(); useCore('sync');
  const go = (n: number) => { forgetFocus(); setWay(''); setStep(n); };
  const end = (to: 'home' | 'settings') => { lsSet('hb.onboarded', '1'); router.root(to); };
  useEffect(() => { const back = () => { if (way) setWay(''); else if (step) go(step - 1); }; onb.back = back; return () => { if (onb.back === back) onb.back = null; }; });
  const synced = core.sync.status().state !== 'off', own = s.indexers.some((i) => i.enabled && i.kind !== 'archive');
  const li = (ok: boolean, yes: string, no: string) => <li class={ok ? 'ok' : ''}><Icon n={ok ? 'check' : 'info'} /><span>{ok ? yes : no}</span></li>;
  return (
    <Screen cls="onb">
      <div class="onb-l"><Lamp lit={(step + 1) / 3} cls="huge" /><b class="onb-name">Хоум Бокс Лампа</b><ol class="onb-s">{['TorrServer', 'Настройки', 'Готово'].map((x, i) => <li key={x} class={cx(i === step && 'on', i < step && 'done')} aria-current={i === step ? 'step' : undefined}>{x}</li>)}</ol></div>
      <div class="onb-r" key={step}>
        {step === 0 && <><h1 class="title title-l">Подключим TorrServer</h1><p class="lead">Это программа на вашем компьютере, роутере или приставке. Она превращает торрент в видео, которое можно смотреть сразу.</p>
          <Discover auto only={['torrserver', 'homebox']} onReceive={() => { setStep(1); setWay('code'); }} />
          <Field label="Или введите адрес" mode="url" k="turl" placeholder="http://192.168.1.10:8090" value={s.torrserverUrl} onCommit={setMainUrl} />
          {s.torrserverUrl && <TestBtn k="tt" run={() => core.torrserver.test()} />}
          <div class="acts onb-n"><Btn kind={s.torrserverUrl ? 'primary' : 'soft'} k="next" af onClick={() => go(1)}>{s.torrserverUrl ? 'Дальше' : 'Пропустить'}</Btn></div></>}
        {step === 1 && <><h1 class="title title-l">Уже пользуетесь на другом устройстве?</h1><p class="lead">Заберите оттуда адреса и ключи, а избранное и историю держите общими через Google Диск.</p>
          {!way && <div class="ways"><button type="button" class="way" data-f data-af data-k="wc" onClick={() => setWay('code')}><Icon n="key" /><b>Ввести код</b><small>На другом устройстве: Настройки, Перенос настроек, Показать код</small></button><button type="button" class="way" data-f data-k="wg" onClick={() => setWay('google')}><Icon n="cloud" /><b>Google Диск</b><small>Избранное, история и настройки на всех устройствах, вместе с паролями и ключами служб</small></button></div>}
          {way === 'code' && <PairReceive onDone={() => go(2)} />}{way === 'google' && <Google />}
          <div class="acts onb-n">{way && <Btn k="wb" onClick={() => setWay('')}>Другой способ</Btn>}<Btn k="next" kind={synced ? 'primary' : 'soft'} onClick={() => go(2)}>{synced ? 'Дальше' : 'Пропустить'}</Btn><Btn kind="plain" k="back" onClick={() => go(0)}>Назад</Btn></div></>}
        {step === 2 && <><h1 class="title title-l">Можно смотреть</h1><ul class="sum">
          {li(!!s.torrserverUrl, 'TorrServer подключён', 'TorrServer пока не подключён. Каталог работает, просмотр появится после подключения')}
          {li(synced, 'Google Диск подключён', 'Избранное и история пока только на этом устройстве')}
          {li(!!s.tmdbKey, 'Каталог TMDB на русском', 'Каталог упрощённый, на английском. Для русских описаний добавьте бесплатный ключ TMDB в настройках')}
          {li(own, 'Источники торрентов подключены', 'Торренты ищутся только в Internet Archive. Добавьте свой Jackett или Prowlarr')}</ul>
          <div class="acts onb-n"><Btn kind="primary" icon="play" k="done" af onClick={() => end('home')}>На главную</Btn><Btn icon="gear" k="set" onClick={() => end('settings')}>Открыть настройки</Btn><Btn kind="plain" k="back" onClick={() => go(1)}>Назад</Btn></div></>}
      </div>
    </Screen>
  );
}
/** Hardware Back inside the wizard. */
export const onb: { back: (() => void) | null } = { back: null };
