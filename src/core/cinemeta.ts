import type { Card, Details, Episode, MediaRef, MediaType, Page, Row, SearchResult, SeasonInfo } from './types';
import { type Http, isOk, parseJson } from './http';
import { Cache, CoreError, arr, imdbOf, limiter, num, settle, str } from './util';

const BASE = 'https://v3-cinemeta.strem.io';
const MIN = 60000;
const PAGE = 50; // Cinemeta returns about 50 titles per request
const GENRES: [string, string][] = [
  ['Action', 'Боевик'], ['Adventure', 'Приключения'], ['Animation', 'Мультфильм'], ['Biography', 'Биография'], ['Comedy', 'Комедия'],
  ['Crime', 'Криминал'], ['Documentary', 'Документальный'], ['Drama', 'Драма'], ['Family', 'Семейный'], ['Fantasy', 'Фэнтези'],
  ['History', 'История'], ['Horror', 'Ужасы'], ['Mystery', 'Детектив'], ['Romance', 'Мелодрама'], ['Sci-Fi', 'Фантастика'],
  ['Sport', 'Спорт'], ['Thriller', 'Триллер'], ['War', 'Военный'], ['Western', 'Вестерн'],
  ['Reality-TV', 'Реалити-шоу'], ['Talk-Show', 'Ток-шоу'], ['Game-Show', 'Телеигра'],
];
const RU: Record<string, string> = { Music: 'Музыка', Musical: 'Мюзикл', Short: 'Короткометражка', News: 'Новости', 'Film-Noir': 'Нуар' };
GENRES.forEach(([e, r]) => { RU[e] = r; });

export const NEEDS_KEY = 'Для страниц актёров и режиссёров нужен бесплатный ключ TMDB. Добавьте его в настройках';

export function createCinemeta(http: Http, cache: Cache) {
  const limit = limiter(4);
  const kind = (t: MediaType) => (t === 'tv' ? 'series' : 'movie');

  const get = (path: string, ttl: number): Promise<any> => cache.get('cinemeta|' + path, ttl, () => limit(async () => {
    const res = await http({ url: BASE + path, timeoutMs: 15000 }, 'Каталог Cinemeta');
    if (res.status === 404) throw new CoreError('В каталоге Cinemeta нет такой страницы', 'notfound');
    if (!isOk(res)) throw new CoreError(`Каталог Cinemeta ответил ошибкой ${res.status}`, 'http');
    return parseJson(res, 'Каталог Cinemeta');
  }));

  const card = (m: any): Card => {
    const id = str(m.imdb_id || m.id);
    const c: Card = { type: m.type === 'series' ? 'tv' : 'movie', id: 'imdb:' + id, title: str(m.name), imdbId: id };
    const y = num(str(m.releaseInfo || m.year).slice(0, 4)); if (y) c.year = y;
    if (m.poster) c.poster = str(m.poster);
    if (m.background) c.backdrop = str(m.background);
    if (m.description) c.overview = str(m.description);
    return c; // imdbRating is not TMDB's rating, so Card.rating stays empty
  };
  const cards = (j: any) => arr(j && j.metas).filter((m) => m && /^tt\d+$/.test(str(m.imdb_id || m.id)) && m.name).map(card);

  const catalog = async (type: MediaType, id: string, genre: string | undefined, page: number): Promise<Page<Card>> => {
    const extra: string[] = [];
    if (genre) extra.push('genre=' + encodeURIComponent(genre));
    if (page > 1) extra.push('skip=' + (page - 1) * PAGE);
    const items = cards(await get(`/catalog/${kind(type)}/${id}${extra.length ? '/' + extra.join('&') : ''}.json`, 60 * MIN));
    return { items, page, totalPages: items.length >= PAGE * 0.6 ? page + 1 : page }; // the total is unknown
  };

  const year = () => String(new Date().getFullYear());
  const rows: { id: string; title: string; load(p: number): Promise<Page<Card>> }[] = [
    { id: 'popular_movies', title: 'Популярные фильмы', load: (p) => catalog('movie', 'top', undefined, p) },
    { id: 'popular_tv', title: 'Популярные сериалы', load: (p) => catalog('tv', 'top', undefined, p) },
    { id: 'new_movies', title: 'Новые фильмы', load: (p) => catalog('movie', 'year', year(), p) },
    { id: 'new_series', title: 'Новые сериалы', load: (p) => catalog('tv', 'year', year(), p) },
    { id: 'top_movies', title: 'Лучшие фильмы', load: (p) => catalog('movie', 'imdbRating', undefined, p) },
    { id: 'top_tv', title: 'Лучшие сериалы', load: (p) => catalog('tv', 'imdbRating', undefined, p) },
    { id: 'cartoons', title: 'Мультфильмы', load: (p) => catalog('movie', 'top', 'Animation', p) },
  ];
  const meta = async (type: MediaType, imdb: string) => {
    const j = await get(`/meta/${kind(type)}/${encodeURIComponent(imdb)}.json`, 6 * 60 * MIN);
    if (!j || !j.meta || !j.meta.name) throw new CoreError('В каталоге Cinemeta нет данных об этом названии', 'notfound');
    return j.meta;
  };
  const needImdb = (ref: MediaRef) => {
    const id = imdbOf(ref);
    if (!id) throw new CoreError('Эта карточка сохранена из TMDB. Чтобы открыть её, добавьте ключ TMDB в настройках', 'needkey');
    return id;
  };

  return {
    rows,
    async home(): Promise<Row[]> {
      const got = await settle(rows.map((r) => r.load(1)));
      const out: Row[] = [];
      got.forEach((g, i) => { if (g.ok && g.value.items.length) out.push({ id: rows[i].id, title: rows[i].title, items: g.value.items }); });
      if (!out.length) { const bad = got.filter((g) => !g.ok)[0]; if (bad && !bad.ok) throw bad.error; }
      return out;
    },
    async discover(o: { type: MediaType; genre?: number; year?: number; sort?: string; page: number }): Promise<Page<Card>> {
      const genre = o.genre ? (GENRES[o.genre - 1] || [])[0] : undefined;
      if (o.year || (o.sort === 'new' && !genre)) {
        const p = await catalog(o.type, 'year', String(o.year || year()), o.page);
        if (!genre) return p;
        // the "year" catalog has no genre filter, so its items are matched here
        const raw = await get(`/catalog/${kind(o.type)}/year/genre=${o.year}${o.page > 1 ? '&skip=' + (o.page - 1) * PAGE : ''}.json`, 60 * MIN);
        return { ...p, items: cards({ metas: arr(raw.metas).filter((m) => arr(m.genres || m.genre).indexOf(genre) >= 0) }) };
      }
      return catalog(o.type, o.sort === 'rating' ? 'imdbRating' : 'top', genre, o.page);
    },
    genres: (type: MediaType) => GENRES.map(([, name], i) => ({ id: i + 1, name })).slice(0, type === 'tv' ? 22 : 19),
    async details(ref: MediaRef): Promise<{ details: Details; aired: [number, number][] }> {
      const m = await meta(ref.type, needImdb(ref));
      const names = (v: unknown) => (Array.isArray(v) ? v.map(str) : str(v).split(/,\s*/)).filter(Boolean);
      const people = (v: unknown, role?: string) => names(v).map((name) => (role ? { id: 'name:' + name, name, role } : { id: 'name:' + name, name }));
      const seasons: Record<number, SeasonInfo> = {};
      const aired: Record<number, number> = {};
      const now = Date.now();
      if (ref.type === 'tv') arr(m.videos).forEach((v) => {
        const n = num(v.season);
        const s = seasons[n] || (seasons[n] = { number: n, name: n ? `Сезон ${n}` : 'Спецвыпуски', episodeCount: 0 });
        s.episodeCount++;
        const d = str(v.released || v.firstAired).slice(0, 10);
        if (d && (!s.airDate || d < s.airDate)) s.airDate = d;
        if (n > 0 && d && Date.parse(d) <= now) aired[n] = Math.max(aired[n] || 0, num(v.episode || v.number));
      });
      const details: Details = {
        ...card({ ...m, type: kind(ref.type) }),
        genres: names(m.genres || m.genre).map((g) => RU[g] || g), countries: names(m.country),
        directors: people(m.director, 'Режиссёр'), cast: people(m.cast),
        trailers: arr(m.trailers).filter((t) => t && /^[\w-]{6,20}$/.test(str(t.source))).map((t) => ({ name: 'Трейлер', youtubeId: t.source })),
        seasons: Object.keys(seasons).map((k) => seasons[+k]).sort((a, b) => (a.number || 999) - (b.number || 999)),
        similar: [],
      };
      const run = num((/\d+/.exec(str(m.runtime)) || [])[0]); if (run) details.runtime = run;
      if (m.status) details.status = m.status === 'Ended' ? 'Завершён' : m.status === 'Continuing' ? 'Продолжается' : str(m.status);
      if (num(m.imdbRating)) details.imdbRating = num(m.imdbRating);
      const g = names(m.genres || m.genre)[0];
      if (g && RU[g]) {
        try { details.similar = (await catalog(ref.type, 'top', g, 1)).items.filter((c) => c.id !== details.id).slice(0, 20); } catch { /* optional block */ }
      }
      return { details, aired: Object.keys(aired).map((k): [number, number] => [+k, aired[+k]]) };
    },
    async episodes(ref: MediaRef, season: number): Promise<Episode[]> {
      const m = await meta('tv', needImdb(ref));
      return arr(m.videos).filter((v) => num(v.season) === season).map((v) => {
        const n = num(v.episode || v.number);
        const o: Episode = { season, number: n, title: str(v.name || v.title) || `Серия ${n}` };
        if (v.overview || v.description) o.overview = str(v.overview || v.description);
        if (v.thumbnail) o.still = str(v.thumbnail);
        const d = str(v.released || v.firstAired).slice(0, 10); if (d) o.airDate = d;
        return o;
      }).sort((a, b) => a.number - b.number);
    },
    async search(q: string): Promise<SearchResult> {
      const path = (t: string) => `/catalog/${t}/top/search=${encodeURIComponent(q)}.json`;
      const got = await settle([get(path('movie'), 10 * MIN), get(path('series'), 10 * MIN)]);
      if (got.every((g) => !g.ok)) throw (got[0] as { error: unknown }).error;
      const [a, b] = got.map((g) => (g.ok ? cards(g.value) : []));
      const media: Card[] = [];
      for (let i = 0; i < Math.max(a.length, b.length); i++) { if (a[i]) media.push(a[i]); if (b[i]) media.push(b[i]); }
      return { media, people: [] };
    },
    async rating(imdb: string): Promise<number | null> {
      for (const t of ['movie', 'tv'] as MediaType[]) {
        try { const r = num((await meta(t, imdb)).imdbRating); if (r) return r; } catch (e) {
          if (!(e instanceof CoreError) || (e.code !== 'notfound' && e.code !== 'format')) throw e;
        }
      }
      return null;
    },
  };
}
export type Cinemeta = ReturnType<typeof createCinemeta>;
