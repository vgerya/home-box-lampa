import { useEffect, useRef, useState } from 'preact/hooks';
import { Btn, Empty, Fail, Field, PosterCard, Screen, Strip, VGrid } from '../components';
import { Icon } from '../icons';
import { core, ui, useActive, useQuery } from '../store';
import { lsGet, lsSet, refKey } from '../util';
import { POSTER_MIN, SkGrid } from './catalog';
import { PersonCard } from './title';

const KEY = 'hb.searches';
const recent = (): string[] => { try { const a = JSON.parse(lsGet(KEY) || '[]'); return Array.isArray(a) ? a.filter((x) => typeof x === 'string').slice(0, 10) : []; } catch { return []; } };

export function Search() {
  const [text, setText] = useState(''), [q, setQ] = useState(''), [hist, setHist] = useState(recent);
  const t = useRef(0), active = useActive();
  const res = useQuery(q ? 's' + q.toLowerCase() : null, () => core.catalog.search(q));
  const remember = (s: string) => { if (s.length < 2) return; const n = [s].concat(recent().filter((x) => x.toLowerCase() !== s.toLowerCase())).slice(0, 10); lsSet(KEY, JSON.stringify(n)); setHist(n); };
  const type = (s: string) => { setText(s); clearTimeout(t.current); t.current = window.setTimeout(() => setQ(s.trim().length > 1 ? s.trim() : ''), 450); };
  const go = (s: string) => { clearTimeout(t.current); setText(s); setQ(s.trim()); remember(s.trim()); };
  useEffect(() => () => clearTimeout(t.current), []);
  // A query counts as "searched" once the person opened something from it.
  useEffect(() => { if (!active && q && res.data && (res.data.media.length || res.data.people.length)) remember(q); }, [active]);
  const d = res.data, none = d && !d.media.length && !d.people.length;
  return (
    <Screen cls="search">
      <div class="s-field"><Field bare label="Поиск" mode="search" k="q" af placeholder="Фильм, сериал, актёр или режиссёр" value={text} onInput={type} onCommit={go} />
        {text && <Btn kind="plain" icon="close" label="Очистить" k="clr" onClick={() => { setText(''); setQ(''); }} />}</div>
      {!q && hist.length > 0 && <section class="s-hist"><header><h2 class="list-h">Вы искали</h2></header><div class="chips" data-group data-mem>{hist.map((h) => <button type="button" class="chip" key={h} data-f data-k={'h' + h} onClick={() => go(h)}><Icon n="clock" />{h}</button>)}<button type="button" class="chip clear" data-f data-k="hclr" onClick={() => { lsSet(KEY, '[]'); setHist([]); }}>Очистить историю</button></div><p class="s-note">Запросы хранятся только на этом устройстве.</p></section>}
      {!q && !hist.length && <Empty icon="search" title="Что будем смотреть?" text={ui.tv ? 'Нажмите ОК на строке поиска, чтобы открыть клавиатуру или голосовой ввод. Ищутся названия на русском и в оригинале, а также люди.' : 'Ищутся названия на русском и в оригинале, а также актёры и режиссёры.'} />}
      {q && res.loading && <SkGrid />}
      {q && res.error && <Fail title="Поиск не ответил" error={res.error} onRetry={res.reload} />}
      {q && none && <Empty icon="search" title="Ничего не нашлось" text={`По запросу «${q}» нет ни фильмов, ни людей. Проверьте написание или попробуйте название в оригинале.`} />}
      {q && d && d.people.length > 0 && <Strip id="sp" title="Люди" kind="k-person" items={d.people} keyOf={(p) => p.id} render={(p) => <PersonCard p={p} />} />}
      {q && d && d.media.length > 0 && <><h2 class="list-h">Фильмы и сериалы</h2><VGrid items={d.media} min={POSTER_MIN()} keyOf={refKey} render={(c) => <PosterCard card={c} />} /></>}
      <div class="home-end" />
    </Screen>
  );
}
