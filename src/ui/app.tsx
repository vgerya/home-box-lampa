import { Component, render } from 'preact';
import type { ComponentChildren } from 'preact';
import { useEffect, useLayoutEffect, useState } from 'preact/hooks';
import type { Core } from '../core/types';
import { Btn, Modal } from './components';
import { Icon, Lamp } from './icons';
import { Room } from './light';
import { back, ensureFocus, focusBar, inBar, initNav, isSuspended, scrollTop } from './nav';
import { router } from './router';
import type { Entry, RootName } from './router';
import { Active, core, dialog, initStore, ui, useForce, useLayout, useOverlays } from './store';
import type { Layout } from './store';
import { cx, errText, lsGet } from './util';
import { Home } from './screens/home';
import { Title } from './screens/title';
import { Torrents } from './screens/torrents';
import { Catalog, RowGrid } from './screens/catalog';
import { Search } from './screens/search';
import { PersonScreen } from './screens/person';
import { Files } from './screens/files';
import { Downloads } from './screens/downloads';
import { Channels } from './screens/channels';
import { My } from './screens/my';
import { SettingsScreen } from './screens/settings';
import { Onboarding, onb } from './screens/onboarding';
import { ProfileButton, Profiles } from './screens/profiles';

function view(e: Entry) {
  switch (e.name) {
    case 'home': return <Home />;
    case 'catalog': return <Catalog />;
    case 'search': return <Search />;
    case 'channels': return <Channels />;
    case 'downloads': return <Downloads />;
    case 'my': return <My />;
    case 'settings': return <SettingsScreen section={e.section} />;
    case 'grid': return <RowGrid rowId={e.rowId} title={e.title} />;
    case 'title': return <Title mref={e.ref} card={e.card} />;
    case 'person': return <PersonScreen person={e.person} />;
    case 'torrents': return <Torrents card={e.card} season={e.season} episode={e.episode} mode={e.mode} />;
    case 'files': return <Files {...e} />;
    case 'onboarding': return <Onboarding />;
    case 'profiles': return <Profiles start={e.start} />;
  }
}
const NAV: { n: RootName; icon: string; label: string }[] = [
  { n: 'search', icon: 'search', label: 'Поиск' }, { n: 'home', icon: 'home', label: 'Главная' }, { n: 'catalog', icon: 'grid', label: 'Каталог' },
  { n: 'channels', icon: 'tv', label: 'Каналы' }, { n: 'downloads', icon: 'download', label: 'Загрузки' }, { n: 'my', icon: 'bookmark', label: 'Моё' }, { n: 'settings', icon: 'gear', label: 'Настройки' },
];
const TABS = ['home', 'catalog', 'search', 'downloads', 'my'];

function Bar({ cur, root, layout }: { cur: string; root: boolean; layout: Layout }) {
  if (cur === 'onboarding' || cur === 'profiles' || (!root && layout !== 'desk')) return null;
  const phone = layout === 'phone';
  const items = phone ? TABS.map((t) => NAV.filter((n) => n.n === t)[0]) : NAV;
  const [shut, setShut] = useState(false);
  return (
    <nav class={phone ? 'tabbar' : cx('rail', shut && 'shut')} onMouseLeave={() => setShut(false)} data-bar={phone ? 'down' : 'left'} data-group data-mem data-lock={phone ? '' : 'ud'} aria-label="Разделы">
      {!phone && <div class="rail-logo"><Lamp /><b>Хоум Бокс<br />Лампа</b></div>}
      {!phone && <ProfileButton rail />}
      {items.map((i) => (
        <button type="button" key={i.n} data-f data-k={'nav' + i.n} data-current={i.n === cur ? '' : undefined} aria-current={i.n === cur ? 'page' : undefined} class={cx('nav-i', i.n === cur && 'on')}
          onClick={() => { if (root && i.n === cur) { scrollTop(); return; } router.root(i.n); if (ui.tv) (document.activeElement as HTMLElement).blur(); else setShut(true); }}><Icon n={i.icon} /><span>{i.label}</span></button>
      ))}
    </nav>
  );
}

class Guard extends Component<{ children: ComponentChildren }, { err?: string }> {
  state: { err?: string } = {};
  componentDidCatch(e: unknown) { console.error(e); this.setState({ err: errText(e) }); }
  render() {
    return this.state.err ? <main class="screen" data-screen="active"><div class="state" role="alert"><Lamp lit={0} /><h2>Экран сломался</h2><p>{this.state.err}</p><div class="acts"><Btn kind="primary" af onClick={() => { this.setState({ err: undefined }); router.root('home'); }}>На главную</Btn></div></div></main> : this.props.children;
  }
}

function App() {
  const force = useForce(), layout = useLayout();
  useEffect(() => router.sub(force), []);
  const cur = router.current(), list = router.mounted();
  useLayoutEffect(() => { ensureFocus(); }, [cur.key]);
  // a cached root (below) is active only when it is the top of the stack
  const o = useOverlays(), root = NAV.some((n) => n.n === cur.name) && router.depth() === 1;
  const bar = NAV.some((n) => n.n === cur.name) ? cur.name : router.rootName();
  return (
    <div class={cx('app', !root && 'deep', (cur.name === 'onboarding' || cur.name === 'profiles') && 'bare', (cur.name === 'home' || cur.name === 'title') && 'pic')} key={layout}>
      <Room />
      {list.map((e) => <Active.Provider key={e.key} value={e.key === cur.key}><Guard>{view(e)}</Guard></Active.Provider>)}
      <Bar cur={cur.name === 'onboarding' || cur.name === 'profiles' ? cur.name : bar} root={root} layout={layout} />
      {o.dialogs.map((d) => <div key={d.id}>{d.node(d.close)}</div>)}
      <div class="toasts" role="status" aria-live="polite">{o.toasts.map((t) => <div key={t.id} class={cx('toast', t.kind)}><Icon n={t.kind === 'bad' ? 'warn' : 'check'} />{t.text}</div>)}</div>
    </div>
  );
}

function onBack(): boolean {
  if (router.back()) return true;
  const n = router.current().name;
  if (n === 'onboarding') { if (onb.back) onb.back(); return true; }
  if (ui.tv && !inBar()) { scrollTop(); return focusBar(); }
  if (n !== 'home') { router.root('home'); return true; }
  if (!ui.tv) return false;
  dialog((close) => <Modal onClose={close} label="Выход"><h2>Закрыть Хоум Бокс?</h2><div class="acts"><Btn kind="primary" onClick={() => core.platform.exit()}>Закрыть</Btn><Btn af onClick={close}>Остаться</Btn></div></Modal>);
  return true;
}

export function mount(c: Core, el: HTMLElement, o: { layout?: Layout } = {}) {
  initStore(c, o.layout);
  const id = c.platform.id;
  const fresh = !lsGet('hb.onboarded') && !c.settings.get().torrserverUrl;
  // «Кто смотрит?» first, like Netflix, once a second profile exists
  router.init(fresh ? { name: 'onboarding' } : c.profiles.list().length > 1 ? { name: 'profiles', start: true } : { name: 'home' }, { keepRoots: ui.tv ? 2 : 4, browserHistory: id === 'web' });
  initNav({ tv: ui.tv, onBack, exit: () => { if (id === 'android') c.platform.exit(); } });
  c.platform.onBack(() => (isSuspended() ? true : back()));
  render(<App />, el);
}
