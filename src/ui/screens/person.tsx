import { useState } from 'preact/hooks';
import type { Card, PersonRef } from '../../core/types';
import { Btn, Fail, Img, Modal, PosterCard, Screen, Tabs, VGrid } from '../components';
import { Icon } from '../icons';
import { router } from '../router';
import { core, dialog, ui, useQuery } from '../store';
import { date, plural, refKey } from '../util';
import { POSTER_MIN, SkGrid } from './catalog';

export function PersonScreen({ person }: { person: PersonRef }) {
  const q = useQuery('p' + person.id, () => core.catalog.person(person.id));
  const p = q.data;
  const [tab, setTab] = useState('');
  const acted = (p && p.actedIn) || [], directed = (p && p.directed) || [];
  const cur = tab || (directed.length > acted.length ? 'd' : 'a');
  const list: Card[] = cur === 'a' ? acted : directed;
  const born = p && date(p.birthday);
  return (
    <Screen cls="pscreen">
      <div class="p-top">
        {!ui.tv && <Btn kind="plain" icon="back" k="back" label="Назад" onClick={() => router.back()} />}
        <div class="p-photo"><Img src={(p && p.photo) || person.photo} fallback={<Icon n="person" />} /></div>
        <div class="p-info">
          <h1 class="title title-l">{(p && p.name) || person.name}</h1>
          {born && <p class="d-orig">Дата рождения: {born}</p>}
          {p && p.biography && <button type="button" class="d-ov" data-f data-af data-k="bio" aria-label="Биография полностью" onClick={() => dialog((close) => <Modal onClose={close} label="Биография"><h2>{p.name}</h2><p class="long">{p.biography}</p><div class="acts"><Btn af onClick={close}>Закрыть</Btn></div></Modal>)}><span>{p.biography}</span></button>}
          {!p && !q.error && <><i class="sk sk-l" /><i class="sk sk-l" /></>}
        </div>
      </div>
      {q.error && !p && <Fail title="Фильмография не загрузилась" error={q.error} onRetry={q.reload} />}
      {!p && !q.error && <SkGrid />}
      {p && <>
        {acted.length > 0 && directed.length > 0 ? <Tabs label="Фильмография" value={cur} onPick={setTab} opts={[{ v: 'a', label: `Роли, ${acted.length}` }, { v: 'd', label: `Режиссёр, ${directed.length}` }]} />
          : list.length > 0 && <h2 class="list-h">{cur === 'a' ? 'Роли' : 'Режиссёр'} <small>{plural(list.length, 'работа', 'работы', 'работ')}</small></h2>}
        {list.length ? <VGrid key={cur} items={list} min={POSTER_MIN()} keyOf={refKey} render={(c, i) => <PosterCard card={c} af={i === 0 && !p.biography} />} /> : <p class="none">В каталоге нет работ этого человека.</p>}
      </>}
      <div class="home-end" />
    </Screen>
  );
}
