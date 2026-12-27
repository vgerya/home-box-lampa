import { useMemo, useState } from 'preact/hooks';
import type { Channel } from '../../core/types';
import { Btn, Empty, Fail, Field, Head, Img, Pick, Screen, SkeletonStrip, VGrid } from '../components';
import { playLive } from '../play';
import { router } from '../router';
import { core, ui, useQuery, useSettings } from '../store';
import { plural } from '../util';

export function Channels() {
  const set = useSettings();
  const q = useQuery(set.playlists.length ? 'ch' + set.playlists.map((p) => p.url).join('|') : null, () => core.channels.list(), 1800000);
  const [group, setGroup] = useState(''), [text, setText] = useState('');
  const all = q.data || [];
  const groups = useMemo(() => { const n: Record<string, number> = {}, o: string[] = []; all.forEach((c) => { const g = c.group || 'Без группы'; if (!n[g]) { n[g] = 0; o.push(g); } n[g]++; }); return o.map((g) => ({ v: g, label: g, note: plural(n[g], 'канал', 'канала', 'каналов') })); }, [q.data]);
  const list = useMemo(() => { const t = text.trim().toLowerCase(); return all.filter((c) => (!group || (c.group || 'Без группы') === group) && (!t || c.name.toLowerCase().indexOf(t) >= 0)); }, [q.data, group, text]);
  const toSet = () => router.root('settings', 'playlists');
  return (
    <Screen cls="channels"><Head title="Каналы" sub={all.length ? plural(list.length, 'канал', 'канала', 'каналов') : undefined} />
      {!set.playlists.length && <Empty icon="tv" title="Добавьте свой плейлист" text="Приложение не содержит каналов. Вставьте ссылку на плейлист M3U от вашего провайдера или с домашнего сервера, и каналы появятся здесь по группам."><Btn kind="primary" icon="plus" af onClick={toSet}>Добавить плейлист</Btn></Empty>}
      {q.loading && <><SkeletonStrip kind="k-ep" /><SkeletonStrip kind="k-ep" /></>}
      {q.error && !q.data && <Fail title="Плейлист не загрузился" error={q.error} onRetry={q.reload}><Btn icon="gear" onClick={toSet}>Плейлисты</Btn></Fail>}
      {q.data && !all.length && <Empty icon="tv" title="В плейлисте нет каналов" text="Файл открылся, но каналов в нём не нашлось. Проверьте, что это M3U."><Btn kind="primary" af onClick={toSet}>Плейлисты</Btn></Empty>}
      {all.length > 0 && <div class="filters">
        <Pick title="Группа" value={group} onPick={setGroup} opts={[{ v: '', label: 'Все', note: plural(all.length, 'канал', 'канала', 'каналов') }].concat(groups)} />
        <div class="f-find"><Field bare label="Найти канал" mode="search" placeholder="Найти канал" value={text} onInput={setText} onCommit={setText} /></div>
      </div>}
      {all.length > 0 && !list.length && <Empty icon="search" title="Такого канала нет"><Btn kind="primary" onClick={() => { setText(''); setGroup(''); }}>Показать все</Btn></Empty>}
      {list.length > 0 && <VGrid key={group + '|' + text} cls="ch-grid" items={list} min={ui.tv ? 14.5 : ui.layout === 'phone' ? 20 : 17} keyOf={(c: Channel) => c.id} render={(c, i) => (
        <button type="button" class="ch" data-f data-k={'c' + c.id} data-af={i === 0 ? '' : undefined} onClick={() => playLive(c.url, c.name, c.logo)}><span class="ch-l"><Img src={c.logo} fallback={<b>{c.name.slice(0, 1)}</b>} /></span><span class="ch-n"><b>{c.name}</b>{!group && c.group && <small>{c.group}</small>}</span></button>)} />}
      <div class="home-end" />
    </Screen>
  );
}
