import { expect, it } from 'vitest';
import { core, fargo, matrix, message, platform, serve } from './helpers';

const T = 'api.themoviedb.org', C = 'v3-cinemeta.strem.io';
const movie = (id: number, title: string, more = {}) => ({ id, title, original_title: title, release_date: '1999-03-30', poster_path: '/p.jpg', vote_average: 8.23, ...more });

const tmdb = () => serve((r) => {
  if (r.query.get('api_key') !== 'KEY3' && r.headers.authorization !== 'Bearer eyJv4') return { status: 401, json: { status_code: 7 } };
  switch (r.path) {
    case '/3/trending/all/day': return { json: { page: 1, total_pages: 900, results: [movie(603, 'Матрица', { media_type: 'movie' }), { id: 5, media_type: 'person', name: 'X' }] } };
    case '/3/movie/603': return { json: r.query.get('language') === 'en-US' ? { title: 'The Matrix', overview: 'English text' } : {
      ...movie(603, 'Матрица', { original_title: 'The Matrix', genres: [{ name: 'боевик' }], runtime: 136, status: 'Released', production_countries: [{ iso_3166_1: 'US', name: 'USA' }] }),
      imdb_id: 'tt0133093', external_ids: { imdb_id: 'tt0133093' }, belongs_to_collection: { id: 2344 },
      credits: { cast: [{ id: 6384, name: 'Киану Ривз', character: 'Neo', profile_path: '/k.jpg' }], crew: [{ id: 9340, name: 'Лана Вачовски', job: 'Director' }, { id: 1, name: 'Z', job: 'Editor' }] },
      videos: { results: [{ site: 'YouTube', type: 'Trailer', key: 'enTrailer1', iso_639_1: 'en', name: 'EN' }, { site: 'YouTube', type: 'Trailer', key: 'ruTrailer1', iso_639_1: 'ru', name: 'RU' }] },
      recommendations: { results: [movie(1, 'A')] }, similar: { results: [movie(1, 'A'), movie(2, 'B')] },
      release_dates: { results: [{ iso_3166_1: 'RU', release_dates: [{ certification: '16+' }] }] },
    } };
    case '/3/collection/2344': return { json: { id: 2344, name: 'Матрица (Коллекция)', parts: [movie(604, 'Перезагрузка', { release_date: '2003-05-15' }), movie(603, 'Матрица')] } };
    case '/3/tv/60622': return { json: { id: 60622, name: 'Фарго', overview: 'x', created_by: [{ id: 7, name: 'Ной Хоули' }], first_air_date: '2014-04-15',
      seasons: [{ season_number: 0, episode_count: 3 }, { season_number: 1, episode_count: 10, name: 'Сезон 1' }, { season_number: 2, episode_count: 10, name: 'Сезон 2' }],
      last_episode_to_air: { season_number: 2, episode_number: 4, runtime: 50 }, videos: { results: [] } } };
    case '/3/tv/60622/videos': return { json: { results: [{ site: 'YouTube', type: 'Trailer', key: 'fallback01', name: 'T' }] } };
    case '/3/tv/60622/season/2': return { json: { episodes: [{ episode_number: 1, name: 'В ожидании', air_date: '2015-10-12', still_path: '/s.jpg' }] } };
    case '/3/person/6384': return { json: { id: 6384, name: 'Киану Ривз', biography: r.query.get('language') === 'en-US' ? 'Bio' : '', birthday: '1964-09-02',
      combined_credits: { cast: [movie(603, 'Матрица', { media_type: 'movie', vote_count: 9 }), { id: 9, media_type: 'tv', name: 'Talk', genre_ids: [10767], vote_count: 99 }], crew: [movie(77, 'Мастер тай-цзи', { media_type: 'movie', job: 'Director' })] } } };
    case '/3/find/tt0133093': return { json: { movie_results: [{ id: 603 }] } };
    case '/3/search/multi': return { json: { total_pages: 1, results: [movie(603, 'Матрица', { media_type: 'movie' }), { id: 6384, media_type: 'person', name: 'Киану Ривз', known_for_department: 'Acting' }] } };
  }
});
const cinemeta = () => serve((r) => {
  const m = { id: 'tt0133093', imdb_id: 'tt0133093', type: 'movie', name: 'The Matrix', releaseInfo: '1999', poster: 'http://p/1' };
  if (r.path === '/meta/movie/tt0133093.json') return { json: { meta: { ...m, imdbRating: '8.7', runtime: '136 min', director: ['Lana Wachowski'], cast: ['Keanu Reeves'], genres: ['Action', 'Sci-Fi'], country: 'United States', trailers: [{ source: 'FVI84Dfx2-I', type: 'Trailer' }] } } };
  if (r.path === '/meta/series/tt2802850.json') return { json: { meta: { id: 'tt2802850', type: 'series', name: 'Fargo', year: '2014–', videos: [
    { season: 1, episode: 1, name: 'A', released: '2014-04-15T00:00:00Z' }, { season: 1, episode: 2, name: 'B', released: '2014-04-22T00:00:00Z' }, { season: 9, episode: 1, name: 'F', released: '2099-01-01T00:00:00Z' }] } } };
  if (/search=/.test(r.path)) return { json: { metas: r.path.indexOf('/movie/') > 0 ? [m] : [] } };
  if (r.path.indexOf('/catalog/movie/') === 0) return { json: { metas: [m] } };
  if (r.path.indexOf('/catalog/series/') === 0) return { status: 500 };
});

it('TMDB: details, people, collection, episodes, search', async () => {
  const t = await tmdb(), cm = await cinemeta();
  const c = core(platform({ [T]: t, [C]: cm }), { tmdbKey: 'KEY3' });
  expect(c.catalog.source()).toBe('tmdb');
  const d = await c.catalog.details({ type: 'movie', id: 'tmdb:603' });
  expect(d).toMatchObject({ title: 'Матрица', originalTitle: 'The Matrix', year: 1999, rating: 8.2, overview: 'English text', imdbId: 'tt0133093', imdbRating: 8.7,
    runtime: 136, ageRating: '16+', status: 'Вышел', genres: ['Боевик'], countries: ['США'], poster: 'https://image.tmdb.org/t/p/w342/p.jpg' });
  expect(d.directors).toEqual([{ id: '9340', name: 'Лана Вачовски', role: 'Режиссёр' }]);
  expect(d.trailers.map((x) => x.youtubeId)).toEqual(['ruTrailer1', 'enTrailer1']);
  expect(d.similar.map((x) => x.id)).toEqual(['tmdb:1', 'tmdb:2']);
  expect(d.collection!.parts.map((x) => x.id)).toEqual(['tmdb:603', 'tmdb:604']);
  expect((await c.catalog.details({ type: 'movie', id: 'imdb:tt0133093' })).id).toBe('tmdb:603');

  const p = await c.catalog.person('6384');
  expect(p).toMatchObject({ biography: 'Bio', birthday: '1964-09-02' });
  expect(p.actedIn.map((x) => x.title)).toEqual(['Матрица']);
  expect(p.directed.map((x) => x.id)).toEqual(['tmdb:77']);
  expect((await c.catalog.episodes(fargo, 2))[0]).toMatchObject({ season: 2, number: 1, title: 'В ожидании' });
  const s = await c.catalog.search('матрица');
  expect([s.media.length, s.people[0].role]).toEqual([1, 'Актёр']);
  const tv = await c.catalog.details(fargo);
  expect(tv.seasons.map((x) => x.number)).toEqual([1, 2, 0]);
  expect(tv.trailers[0].youtubeId).toBe('fallback01');
  expect(tv.directors[0].role).toBe('Создатель');
});

it('TMDB: rows survive partial failures, v4 token, shared requests, proxy', async () => {
  const t = await tmdb();
  const c = core(platform({ 'proxy.example': t }), { tmdbKey: 'eyJv4', tmdbProxy: 'https://proxy.example/3/' });
  const [rows] = await Promise.all([c.catalog.home(), c.catalog.home()]);
  expect(rows.map((r) => r.id)).toEqual(['trending_day']);
  expect(rows[0].items).toHaveLength(1);
  expect(rows[0].items[0].poster).toBe('https://proxy.example/t/p/w342/p.jpg');
  expect(t.hits('/3/trending/all/day')).toHaveLength(1);
  expect(t.log.every((r) => !r.query.get('api_key'))).toBe(true);
  expect((await c.catalog.list('trending_day', 1)).totalPages).toBe(500);
});

it('TMDB errors are clear and hold no key', async () => {
  const t = await tmdb();
  const bad = core(platform({ [T]: t }), { tmdbKey: 'SECRET' });
  const m1 = await message(bad.catalog.home());
  const m2 = await message(core(platform(), { tmdbKey: 'SECRET' }).catalog.home());
  expect(m1).toMatch(/не принял ключ/); expect(m2).toMatch(/прокси TMDB/);
  expect(m1 + m2).not.toMatch(/SECRET/);
});

it('works without a key through Cinemeta', async () => {
  const cm = await cinemeta();
  const c = core(platform({ [C]: cm }));
  expect(c.catalog.source()).toBe('cinemeta');
  const home = await c.catalog.home();
  expect(home.length).toBeGreaterThan(2);
  expect(home[0].items[0]).toMatchObject({ id: 'imdb:tt0133093', type: 'movie', year: 1999 });
  const d = await c.catalog.details({ type: 'movie', id: 'imdb:tt0133093' });
  expect(d).toMatchObject({ imdbRating: 8.7, runtime: 136, genres: ['Боевик', 'Фантастика'], cast: [{ name: 'Keanu Reeves' }] });
  expect((await c.catalog.episodes({ type: 'tv', id: 'imdb:tt2802850' }, 1)).map((e) => e.title)).toEqual(['A', 'B']);
  expect((await c.catalog.search('matrix')).media).toHaveLength(1);
  expect((await c.catalog.genres('movie'))).toHaveLength(19);
  expect(await message(c.catalog.person('name:Keanu Reeves'))).toMatch(/ключ TMDB/);
  expect(await message(c.catalog.details({ type: 'movie', id: 'tmdb:603' }))).toMatch(/ключ TMDB/);
});

it('IMDb rating: OMDb first, Cinemeta when the key is bad, cached', async () => {
  const cm = await cinemeta();
  let ok = true;
  const o = await serve(() => (ok ? { json: { Response: 'True', imdbRating: '8.7', imdbVotes: '2,100,000' } } : { status: 401, json: { Response: 'False', Error: 'Invalid API key!' } }));
  const p = platform({ [C]: cm, 'www.omdbapi.com': o });
  const c = core(p, { omdbKey: 'k' });
  expect(await c.catalog.imdbRating(matrix.imdbId)).toEqual({ rating: 8.7, votes: 2100000 });
  await c.catalog.imdbRating(matrix.imdbId);
  expect(o.log).toHaveLength(1);
  ok = false;
  expect(await core(p, { omdbKey: 'k' }).catalog.imdbRating(matrix.imdbId)).toEqual({ rating: 8.7 });
  expect(await c.catalog.imdbRating('garbage')).toBeNull();
});
