import type { Card, Details, Episode, MediaRef, MediaType, Page, Person, PersonRef, Row, SearchResult, SeasonInfo, Settings, Trailer } from './types';
import { type Http, isOk, parseJson } from './http';
import { Cache, CoreError, arr, daysAgo, endpoint, form, limiter, num, settle, str } from './util';

const MIN = 60000;
const HOUR = 60 * MIN;
const TALK = [10763, 10767]; // news and talk shows clutter filmographies

export interface TmdbRow { id: string; title: string; load(page: number): Promise<Page<Card>> }

export function createTmdb(http: Http, settings: () => Settings, cache: Cache) {
  const limit = limiter(6);

  /** "https://proxy" serves both the API and images; "https://api-proxy, https://image-proxy" sets them apart. */
  const bases = () => {
    const parts = settings().tmdbProxy.split(/[\s,|]+/).filter(Boolean)
      .map((p) => endpoint(p, 80)).map((e) => (e ? e.base.replace(/\/(?:3|t\/p)$/, '') : ''));
    const api = parts[0] || 'https://api.themoviedb.org';
    return { api, img: parts[1] || parts[0] || 'https://image.tmdb.org' };
  };
  const img = (path: unknown, size: string) => (str(path) ? `${bases().img}/t/p/${size}${str(path)}` : undefined);
  const lang = () => settings().language || 'ru-RU';

  function get(path: string, params: Record<string, string | number | undefined>, ttl: number): Promise<any> {
    const key = settings().tmdbKey.trim();
    const bearer = key.length > 40 || /^eyJ/.test(key);
    const q = form({ language: lang(), ...params } as Record<string, string>);
    const base = bases().api;
    return cache.get(`tmdb|${base}|${key}|${path}?${q}`, ttl, () => limit(async () => {
      const url = `${base}/3${path}?${q}${bearer ? '' : '&api_key=' + encodeURIComponent(key)}`;
      const headers: Record<string, string> = { Accept: 'application/json' };
      if (bearer) headers.Authorization = 'Bearer ' + key;
      const res = await http({ url, headers, timeoutMs: 15000 }, 'TMDB',
        settings().tmdbProxy ? 'Проверьте адрес прокси TMDB в настройках' : 'Возможно, его блокирует провайдер: укажите прокси TMDB в настройках');
      if (res.status === 401) throw new CoreError('TMDB не принял ключ. Проверьте его в настройках: подходит «Ключ API» (v3) или «Ключ доступа для чтения» (v4)', 'auth');
      if (res.status === 404) throw new CoreError('В TMDB нет такой страницы', 'notfound');
      if (res.status === 429) throw new CoreError('TMDB просит подождать: слишком много запросов. Повторите через минуту', 'busy');
      if (!isOk(res)) throw new CoreError(`TMDB ответил ошибкой ${res.status}`, 'http');
      return parseJson(res, 'TMDB');
    }));
  }

  const year = (d: unknown) => num(str(d).slice(0, 4)) || undefined;
  function card(x: any, type?: MediaType): Card {
    const t: MediaType = type || (x.media_type === 'tv' || (!x.title && x.name) ? 'tv' : 'movie');
    const c: Card = { type: t, id: 'tmdb:' + x.id, title: str(x.title || x.name || x.original_title || x.original_name) };
    const orig = str(x.original_title || x.original_name);
    if (orig) c.originalTitle = orig;
    const y = year(x.release_date || x.first_air_date);
    if (y) c.year = y;
    const p = img(x.poster_path, 'w342'); if (p) c.poster = p;
    const b = img(x.backdrop_path, 'w1280'); if (b) c.backdrop = b;
    if (x.overview) c.overview = str(x.overview);
    if (num(x.vote_average)) c.rating = Math.round(num(x.vote_average) * 10) / 10;
    return c;
  }
  const page = (j: any, type?: MediaType): Page<Card> => ({
    items: arr(j.results).filter((x) => x && x.id && x.media_type !== 'person' && !x.adult).map((x) => card(x, type)),
    page: num(j.page) || 1, totalPages: Math.min(num(j.total_pages) || 1, 500),
  });
  const person = (x: any, role?: string): PersonRef => {
    const p: PersonRef = { id: String(x.id), name: str(x.name) };
    const ph = img(x.profile_path, 'w185'); if (ph) p.photo = ph;
    if (role) p.role = role;
    return p;
  };
  const uniq = <T extends { id: string }>(xs: T[], key: (x: T) => string = (x) => x.id): T[] => {
    const seen: Record<string, true> = {};
    return xs.filter((x) => (seen[key(x)] ? false : (seen[key(x)] = true)));
  };
  const listOf = (path: string, type?: MediaType, params: Record<string, string | number> = {}) =>
    async (p: number) => page(await get(path, { ...params, page: p }, 30 * MIN), type);

  /** Two lists in one row, alternating, so that neither films nor series drown. */
  const mixed = (a: (p: number) => Promise<Page<Card>>, b: (p: number) => Promise<Page<Card>>) => async (p: number): Promise<Page<Card>> => {
    const [x, y] = await Promise.all([a(p), b(p)]);
    const items: Card[] = [];
    for (let i = 0; i < Math.max(x.items.length, y.items.length); i++) {
      if (x.items[i]) items.push(x.items[i]);
      if (y.items[i]) items.push(y.items[i]);
    }
    return { items, page: p, totalPages: Math.max(x.totalPages, y.totalPages) };
  };

  const rows = (): TmdbRow[] => {
    const today = daysAgo(0);
    const pop = { sort_by: 'popularity.desc', include_adult: 'false' };
    return [
      { id: 'trending_day', title: 'Популярно сегодня', load: listOf('/trending/all/day') },
      { id: 'trending_week', title: 'Популярно за неделю', load: listOf('/trending/all/week') },
      // TMDB has no monthly trending: these are the most popular titles released or aired within 30 days
      { id: 'month', title: 'Популярные новинки месяца', load: mixed(
        listOf('/discover/movie', 'movie', { ...pop, 'primary_release_date.gte': daysAgo(30), 'primary_release_date.lte': today }),
        listOf('/discover/tv', 'tv', { ...pop, 'air_date.gte': daysAgo(30), 'air_date.lte': today, without_genres: TALK.join(',') })) },
      { id: 'now_playing', title: 'Сейчас в кино', load: listOf('/movie/now_playing', 'movie', settings().region ? { region: settings().region } : {}) },
      { id: 'new_series', title: 'Новые сериалы', load: listOf('/discover/tv', 'tv', { ...pop, 'first_air_date.gte': daysAgo(120), 'first_air_date.lte': today, without_genres: TALK.join(',') }) },
      { id: 'popular_movies', title: 'Популярные фильмы', load: listOf('/movie/popular', 'movie') },
      { id: 'popular_tv', title: 'Популярные сериалы', load: listOf('/discover/tv', 'tv', { ...pop, 'vote_count.gte': 50, without_genres: TALK.join(',') }) },
      { id: 'top_movies', title: 'Лучшие фильмы', load: listOf('/movie/top_rated', 'movie') },
      { id: 'top_tv', title: 'Лучшие сериалы', load: listOf('/tv/top_rated', 'tv') },
      { id: 'cartoons', title: 'Мультфильмы', load: listOf('/discover/movie', 'movie', { ...pop, with_genres: 16, 'vote_count.gte': 50 }) },
      { id: 'upcoming', title: 'Скоро в кино', load: listOf('/movie/upcoming', 'movie', settings().region ? { region: settings().region } : {}) },
    ];
  };

  function tmdbId(ref: MediaRef): Promise<string> {
    if (ref.id.indexOf('tmdb:') === 0) return Promise.resolve(ref.id.slice(5));
    const imdb = ref.id.replace(/^imdb:/, '');
    return get('/find/' + encodeURIComponent(imdb), { external_source: 'imdb_id' }, 24 * HOUR).then((j) => {
      const hit = arr(ref.type === 'tv' ? j.tv_results : j.movie_results)[0];
      if (!hit) throw new CoreError('Этого названия нет в TMDB', 'notfound');
      return String(hit.id);
    });
  }

  function trailers(list: any[]): Trailer[] {
    const l = lang().slice(0, 2);
    const score = (v: any) => (v.iso_639_1 === l ? 4 : 0) + (v.type === 'Trailer' ? 2 : v.type === 'Teaser' ? 1 : 0) + (v.official ? 0.5 : 0);
    const seen: Record<string, true> = {};
    return list.filter((v) => v && v.site === 'YouTube' && /^[\w-]{6,20}$/.test(str(v.key)) && !seen[v.key] && (seen[v.key] = true)
      && (v.type === 'Trailer' || v.type === 'Teaser' || v.type === 'Clip'))
      .sort((a, b) => score(b) - score(a)).slice(0, 8).map((v) => ({ name: str(v.name) || 'Трейлер', youtubeId: v.key }));
  }

  function ageRating(d: any, type: MediaType): string | undefined {
    const reg = [settings().region || 'RU', 'US'];
    const list = arr(type === 'tv' ? d.content_ratings && d.content_ratings.results : d.release_dates && d.release_dates.results);
    for (const r of reg) {
      const x = list.filter((i) => i.iso_3166_1 === r)[0];
      const v = x && (type === 'tv' ? x.rating : arr(x.release_dates).map((i) => i.certification).filter(Boolean)[0]);
      if (v) return str(v);
    }
    return undefined;
  }

  const STATUS: Record<string, string> = {
    Released: 'Вышел', 'Returning Series': 'Продолжается', Ended: 'Завершён', Canceled: 'Закрыт', Cancelled: 'Закрыт',
    'In Production': 'В производстве', 'Post Production': 'Скоро выйдет', Planned: 'Запланирован', Rumored: 'По слухам', Pilot: 'Пилот',
  };

  return {
    rows,
    async home(): Promise<Row[]> {
      const rs = rows();
      const got = await settle(rs.map((r) => r.load(1)));
      const out: Row[] = [];
      got.forEach((g, i) => { if (g.ok && g.value.items.length) out.push({ id: rs[i].id, title: rs[i].title, items: g.value.items }); });
      if (!out.length) { const bad = got.filter((g) => !g.ok)[0]; if (bad && !bad.ok) throw bad.error; }
      return out;
    },
    async discover(o: { type: MediaType; genre?: number; year?: number; sort?: 'popular' | 'rating' | 'new'; page: number }): Promise<Page<Card>> {
      const date = o.type === 'tv' ? 'first_air_date' : 'primary_release_date';
      const p: Record<string, string | number> = { page: o.page, include_adult: 'false' };
      if (o.genre) p.with_genres = o.genre;
      if (o.year) p[o.type === 'tv' ? 'first_air_date_year' : 'primary_release_year'] = o.year;
      if (o.sort === 'rating') { p.sort_by = 'vote_average.desc'; p['vote_count.gte'] = 300; }
      else if (o.sort === 'new') { p.sort_by = date + '.desc'; p[date + '.lte'] = daysAgo(0); p['vote_count.gte'] = 5; }
      else p.sort_by = 'popularity.desc';
      return page(await get('/discover/' + o.type, p, 30 * MIN), o.type);
    },
    async genres(type: MediaType) {
      const j = await get(`/genre/${type}/list`, {}, 24 * HOUR);
      return arr(j.genres).map((g) => ({ id: num(g.id), name: cap(str(g.name)) }));
    },
    async details(ref: MediaRef): Promise<{ details: Details; aired: [number, number][] }> {
      const id = await tmdbId(ref);
      const tv = ref.type === 'tv';
      const l = lang().slice(0, 2);
      const d = await get(`/${ref.type}/${id}`, {
        append_to_response: tv ? 'aggregate_credits,videos,external_ids,recommendations,similar,content_ratings'
          : 'credits,videos,external_ids,recommendations,similar,release_dates',
        include_video_language: l === 'en' ? 'en,null' : `${l},en,null`,
      }, 6 * HOUR);
      const extra = await settle<any>([
        d.overview ? Promise.resolve(null) : get(`/${ref.type}/${id}`, { language: 'en-US' }, 6 * HOUR),
        !tv && d.belongs_to_collection ? get('/collection/' + num(d.belongs_to_collection.id), {}, 24 * HOUR) : Promise.resolve(null),
        // include_video_language is honoured but undocumented, so ask for English videos when nothing came
        arr(d.videos && d.videos.results).length ? Promise.resolve(null) : get(`/${ref.type}/${id}/videos`, { language: 'en-US' }, 6 * HOUR),
      ]);
      const [en, coll, vids] = extra.map((x) => (x.ok ? x.value : null));
      const credits = (tv ? d.aggregate_credits : d.credits) || {};
      const base = card(d, ref.type);
      if (!base.overview && en && en.overview) base.overview = str(en.overview);
      const imdb = str(d.external_ids && d.external_ids.imdb_id) || str(d.imdb_id);
      if (/^tt\d+$/.test(imdb)) base.imdbId = imdb;
      const directors = tv ? arr(d.created_by).map((x) => person(x, 'Создатель'))
        : arr(credits.crew).filter((x) => x.job === 'Director').map((x) => person(x, 'Режиссёр'));
      const seasons: SeasonInfo[] = arr(d.seasons).filter((s) => num(s.episode_count) > 0).map((s) => {
        const o: SeasonInfo = { number: num(s.season_number), name: str(s.name) || `Сезон ${s.season_number}`, episodeCount: num(s.episode_count) };
        if (s.air_date) o.airDate = str(s.air_date);
        const p = img(s.poster_path, 'w342'); if (p) o.poster = p;
        return o;
      }).sort((a, b) => (a.number || 999) - (b.number || 999)); // specials (season 0) go last
      const details: Details = {
        ...base,
        genres: arr(d.genres).map((g) => cap(str(g.name))),
        countries: arr(d.production_countries).map((c) => country(str(c.iso_3166_1), str(c.name))),
        directors: uniq(directors),
        cast: uniq(arr(credits.cast).slice(0, 40).map((x) => person(x, str(x.character || (arr(x.roles)[0] || {}).character)))),
        trailers: trailers(arr(d.videos && d.videos.results).concat(arr(vids && vids.results))),
        seasons,
        similar: uniq(arr(d.recommendations && d.recommendations.results).concat(arr(d.similar && d.similar.results))
          .filter((x) => x && x.id && !x.adult && x.poster_path && String(x.id) !== id).map((x) => card(x, ref.type))).slice(0, 30),
      };
      const run = num(d.runtime) || num(arr(d.episode_run_time)[0]) || num(d.last_episode_to_air && d.last_episode_to_air.runtime);
      if (run) details.runtime = run;
      if (d.tagline) details.tagline = str(d.tagline);
      if (d.status) details.status = STATUS[d.status] || str(d.status);
      const age = ageRating(d, ref.type); if (age) details.ageRating = age;
      if (coll && arr(coll.parts).length > 1) {
        const parts = arr(coll.parts).slice().sort((a, b) => (str(a.release_date) || '9999') < (str(b.release_date) || '9999') ? -1 : 1);
        details.collection = { id: String(coll.id), name: str(coll.name), parts: parts.map((x) => card(x, 'movie')) };
      }
      // TMDB counts announced episodes too, so cut the seasons at the last aired one
      const last = d.last_episode_to_air;
      const aired = seasons.filter((s) => s.number > 0 && (!last || s.number <= num(last.season_number)))
        .map((s): [number, number] => [s.number, last && s.number === num(last.season_number) ? num(last.episode_number) : s.episodeCount]);
      return { details, aired };
    },
    async episodes(ref: MediaRef, season: number): Promise<Episode[]> {
      const id = await tmdbId(ref);
      const j = await get(`/tv/${id}/season/${season}`, {}, HOUR);
      return arr(j.episodes).map((e) => {
        const o: Episode = { season, number: num(e.episode_number), title: str(e.name) || `Серия ${e.episode_number}` };
        if (e.overview) o.overview = str(e.overview);
        const s = img(e.still_path, 'w300'); if (s) o.still = s;
        if (e.air_date) o.airDate = str(e.air_date);
        if (num(e.runtime)) o.runtime = num(e.runtime);
        return o;
      });
    },
    async person(id: string): Promise<Person> {
      const n = id.replace(/^tmdb:/, '');
      if (!/^\d+$/.test(n)) {
        // a person known by name only (from Cinemeta)
        const j = await get('/search/person', { query: id.replace(/^name:/, '') }, HOUR);
        const hit = arr(j.results)[0];
        if (!hit) throw new CoreError('Человек не найден в TMDB', 'notfound');
        return this.person(String(hit.id));
      }
      const d = await get('/person/' + n, { append_to_response: 'combined_credits' }, 6 * HOUR);
      const cr = d.combined_credits || {};
      const ok = (x: any) => x && x.id && !x.adult && (x.media_type === 'movie' || x.media_type === 'tv');
      const byFame = (a: any, b: any) => num(b.vote_count) - num(a.vote_count);
      const talk = (x: any) => arr(x.genre_ids).some((g) => TALK.indexOf(g) >= 0) || /^(?:self|himself|herself)\b/i.test(str(x.character));
      const cards = (xs: any[]) => uniq(xs.sort(byFame).map((x) => card(x)), (c) => c.type + c.id);
      const cast = arr(cr.cast).filter(ok);
      const roles = cast.filter((x) => !talk(x));
      const p: Person = {
        ...person(d), actedIn: cards(roles.length ? roles : cast),
        directed: cards(arr(cr.crew).filter((x) => ok(x) && (x.job === 'Director' || x.job === 'Creator'))),
      };
      if (d.birthday) p.birthday = str(d.birthday);
      let bio = str(d.biography);
      if (!bio) { try { bio = str((await get('/person/' + n, { language: 'en-US' }, 6 * HOUR)).biography); } catch { /* the page is fine without it */ } }
      if (bio) p.biography = bio;
      return p;
    },
    async search(q: string): Promise<SearchResult> {
      const first = await get('/search/multi', { query: q, page: 1, include_adult: 'false' }, 10 * MIN);
      let all = arr(first.results);
      if (num(first.total_pages) > 1) {
        try { all = all.concat(arr((await get('/search/multi', { query: q, page: 2, include_adult: 'false' }, 10 * MIN)).results)); } catch { /* one page is enough */ }
      }
      return {
        media: uniq(all.filter((x) => (x.media_type === 'movie' || x.media_type === 'tv') && !x.adult).map((x) => card(x)), (c) => c.type + c.id),
        people: uniq(all.filter((x) => x.media_type === 'person' && !x.adult).map((x) => person(x, DEPT[str(x.known_for_department)]))),
      };
    },
    /** English title, needed to search torrents of films whose original title is, say, Korean. */
    async englishTitle(ref: MediaRef): Promise<string> {
      const d = await get(`/${ref.type}/${await tmdbId(ref)}`, { language: 'en-US' }, 24 * HOUR);
      return str(d.title || d.name);
    },
  };
}
export type Tmdb = ReturnType<typeof createTmdb>;

const DEPT: Record<string, string> = { Acting: 'Актёр', Directing: 'Режиссёр', Writing: 'Сценарист', Production: 'Продюсер' };
const COUNTRIES: Record<string, string> = {
  US: 'США', GB: 'Великобритания', RU: 'Россия', SU: 'СССР', UA: 'Украина', BY: 'Беларусь', KZ: 'Казахстан', FR: 'Франция', DE: 'Германия',
  IT: 'Италия', ES: 'Испания', JP: 'Япония', KR: 'Южная Корея', CN: 'Китай', HK: 'Гонконг', TW: 'Тайвань', IN: 'Индия', CA: 'Канада',
  AU: 'Австралия', NZ: 'Новая Зеландия', SE: 'Швеция', NO: 'Норвегия', DK: 'Дания', FI: 'Финляндия', NL: 'Нидерланды', BE: 'Бельгия',
  AT: 'Австрия', CH: 'Швейцария', PL: 'Польша', CZ: 'Чехия', HU: 'Венгрия', RO: 'Румыния', BG: 'Болгария', GR: 'Греция', TR: 'Турция',
  IE: 'Ирландия', IS: 'Исландия', PT: 'Португалия', BR: 'Бразилия', MX: 'Мексика', AR: 'Аргентина', CL: 'Чили', IL: 'Израиль', IR: 'Иран',
  ZA: 'ЮАР', TH: 'Таиланд', AE: 'ОАЭ', GE: 'Грузия', AM: 'Армения', EE: 'Эстония', LV: 'Латвия', LT: 'Литва', LU: 'Люксембург', RS: 'Сербия', HR: 'Хорватия',
};
export function country(iso: string, name: string): string { return COUNTRIES[iso] || name; }
export function cap(s: string): string { return s ? s[0].toUpperCase() + s.slice(1) : s; }
