import { useState } from 'preact/hooks';
import { Bar, Btn, Empty, Head, Img, PosterCard, Screen, Tabs, VGrid, confirm, openCard } from '../components';
import { resume } from '../play';
import { router } from '../router';
import { core, useCore } from '../store';
import { ago, left, pct, refKey, watched } from '../util';
import { POSTER_MIN } from './catalog';
import { More } from './torrents';

export function My() {
  useCore('library');
  const [tab, setTab] = useState('favorite'), [n, setN] = useState(24);
  const fav = core.library.lists('favorite'), later = core.library.lists('later'), hist = core.library.history();
  const list = tab === 'favorite' ? fav : later;
  const lab = (s: string, x: number) => s + (x ? ', ' + x : '');
  return (
    <Screen cls="my"><Head title="Моё">{tab === 'history' && hist.length > 0 && <Btn icon="trash" k="clear" onClick={() => confirm('Очистить историю?', 'Сотрутся отметки о просмотренном и места, где вы остановились. На других ваших устройствах тоже.', [{ label: 'Очистить историю', kind: 'danger', run: () => core.library.clearHistory() }])}>Очистить</Btn>}</Head>
      <Tabs label="Списки" value={tab} onPick={setTab} opts={[{ v: 'favorite', label: lab('Избранное', fav.length) }, { v: 'later', label: lab('Позже', later.length) }, { v: 'history', label: 'История' }]} />
      {tab !== 'history' && (list.length ? <VGrid key={tab} items={list} min={POSTER_MIN()} keyOf={refKey} render={(c, i) => <PosterCard card={c} af={i === 0} />} />
        : <Empty icon={tab === 'favorite' ? 'heart' : 'clock'} title={tab === 'favorite' ? 'В избранном пусто' : 'На потом ничего не отложено'} text={tab === 'favorite' ? 'Нажмите сердце в карточке фильма, и он останется здесь.' : 'Нажмите часы в карточке, чтобы вернуться к фильму позже.'}><Btn kind="primary" af onClick={() => router.root('home')}>Выбрать фильм</Btn></Empty>)}
      {tab === 'history' && (hist.length ? <><div class="dlist" role="list">{hist.slice(0, n).map((e) => { const w = watched(e); return (
        <div class="dl" role="listitem" key={refKey(e.card) + e.season + '-' + e.episode}><span class="dl-p"><Img src={e.card.poster} /></span>
          <div class="dl-m"><h3>{e.card.title}</h3><Bar v={w ? 1 : pct(e)} /><div class="tr-f">{e.season != null && <b>Сезон {e.season}, серия {e.episode}</b>}<span>{w ? 'Просмотрено' : left(e)}</span><span>{ago(e.updatedAt)}</span></div></div>
          <div class="tr-a">{!w && <Btn kind="primary" icon="play" k={'r' + refKey(e.card) + e.season + e.episode} onClick={() => resume(e)}>Продолжить</Btn>}<Btn icon="info" label="Открыть карточку" onClick={() => openCard(e.card)} />
            <Btn icon="trash" label="Убрать из истории" onClick={() => confirm('Убрать из истории?', `«${e.card.title}»: сотрутся все отметки о просмотре${e.card.type === 'tv' ? ', включая остальные серии' : ''}.`, [{ label: 'Убрать', kind: 'danger', run: () => core.library.removeHistory(e.card) }])} /></div></div>); })}</div>{hist.length > n && <More onMore={() => setN(n + 24)} />}</>
        : <Empty icon="play" title="История пуста" text="Здесь будет всё, что вы смотрели, с местом остановки."><Btn kind="primary" af onClick={() => router.root('home')}>Выбрать фильм</Btn></Empty>)}
      <div class="home-end" />
    </Screen>
  );
}
