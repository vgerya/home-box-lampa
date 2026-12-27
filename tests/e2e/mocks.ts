// Local stand-ins for every service the app talks to, modelled on their public APIs. State is open to the tests.
// Every key, token and password below is made up and works nowhere.
import { execFileSync } from 'node:child_process';
import { createReadStream, existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import { createHash, randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { PAL, art, face } from '../mock-art.ts';
import type { Scene } from '../mock-art.ts';
import * as D from './data.ts';

export interface Req { method: string; host: string; path: string; q: URLSearchParams; headers: http.IncomingHttpHeaders; body: string; raw: http.IncomingMessage }
type Out = { status?: number; json?: unknown; text?: string; type?: string; headers?: Record<string, string | string[]>; file?: string } | void;
type Handler = (r: Req) => Out | Promise<Out>;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Faults per service: tests switch them on and off. */
export type Fault = '' | 'down' | 'slow' | 'garbage' | '500';
export const FAKE = { tmdb: 'mock-tmdb-key', jackett: 'mock-jackett-key', prowlarr: 'mock-prowlarr-key', omdb: 'mock-omdb-key', qbUser: 'admin', qbPass: 'mock-pass', gid: 'mock-client', gsec: 'mock-client-secret', refresh: 'mock-refresh', access: 'mock-access', qbKey: 'qbt_' + 'mock'.repeat(7) };
const qbState = (version: string, api: string) => ({ version, api, list: new Map<string, any>(), sids: new Set<string>(), cats: new Set<string>(), alt: false, deletedFiles: '',
  prefs: { dl_limit: 1048576, up_limit: 102400, max_connec: 100, max_connec_per_torrent: 50, queueing_enabled: true, max_active_downloads: 3, max_active_uploads: 3, max_active_torrents: 5, dont_count_slow_torrents: false, scheduler_enabled: false } as any });
function torrState() {
  return { list: new Map<string, any>(), auth: '', viewed: [] as any[], metaPolls: 2, preloadMs: 1200, noPeers: false, streams: [] as string[],
    sets: { CacheSize: 67108864, ReaderReadAHead: 95, PreloadCache: 50, ConnectionsLimit: 25, DownloadRateLimit: 0, UploadRateLimit: 0, EnableRutorSearch: false, EnableTorznabSearch: false, TorznabUrls: null } as any };
}
type Torr = ReturnType<typeof torrState>;
export const st = {
  fault: {} as Record<string, Fault>, slowMs: 4000, log: [] as { svc: string; method: string; url: string; headers: http.IncomingHttpHeaders; body: string; at: number }[],
  torr: torrState(), torr2: torrState(), chapters: true, trickle: 0 /* bytes after which streams stall, until the server goes down */,
  extraReleases: 0, jackettBadTracker: true,
  qb4: qbState('v4.6.7', '2.9.3'), qb5: qbState('v5.1.2', '2.11.4'),
  google: { files: {} as Record<string, { body: string; version: number; created: string; name: string }>, n: 0, approved: false, denied: false, revoked: false, polls: 0, conflictOnce: null as null | (() => void) },
  m3u: '', m3uCount: 0,
};
export const called = (svc: string, re: RegExp) => st.log.filter((l) => l.svc === svc && re.test(l.method + ' ' + l.url));

const media = { film: '', hls: '' };
/** Six and a half minutes of VP8 with two Opus tracks, and an HLS channel. Made once per machine. */
export function prepareMedia(d: string) {
  mkdirSync(join(d, 'hls'), { recursive: true });
  media.film = join(d, 'film.webm'); media.hls = join(d, 'hls');
  const ff = (...a: string[]) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...a], { stdio: 'inherit' });
  if (!existsSync(media.film)) ff('-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=8:d=400', '-f', 'lavfi', '-i', 'sine=f=330:d=400', '-f', 'lavfi', '-i', 'sine=f=660:d=400', '-map', '0', '-map', '1', '-map', '2', '-c:v', 'libvpx', '-b:v', '90k', '-g', '16', '-deadline', 'realtime', '-cpu-used', '8', '-c:a', 'libopus', '-b:a', '16k',
    '-metadata:s:a:0', 'language=rus', '-metadata:s:a:0', 'title=Дубляж', '-metadata:s:a:1', 'language=eng', '-metadata:s:a:1', 'title=Original', media.film);
  if (!existsSync(join(media.hls, 'live.m3u8'))) ff('-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=10:d=60', '-f', 'lavfi', '-i', 'sine=f=330:d=60', '-c:v', 'libvpx-vp9', '-b:v', '80k', '-g', '20', '-deadline', 'realtime', '-cpu-used', '8', '-c:a', 'libopus', '-b:a', '24k', '-f', 'hls', '-hls_time', '4', '-hls_list_size', '0', '-hls_segment_type', 'fmp4', join(media.hls, 'live.m3u8'));
}

// ---------- art ----------
const scenes: Scene[] = ['mountain', 'city', 'sea', 'forest', 'door', 'space', 'road', 'field', 'house', 'train'];
const pals = Object.keys(PAL), pics = new Map<string, string>();
function picture(path: string): Out {
  const m = /\/([pbfs])(\d+)\.jpg$/.exec(path); if (!m) return { status: 404, text: '' };
  const n = +m[2], key = m[1] + n;
  if (!pics.has(key)) {
    let s = m[1] === 'f' ? face(n) : art(n, scenes[n % 10], pals[(n * 3) % pals.length], m[1] === 'p' ? 342 : 1280, m[1] === 'p' ? 513 : 720);
    if (/^data:/.test(s)) s = /;base64,/.test(s) ? Buffer.from(s.split(',')[1], 'base64').toString() : decodeURIComponent(s.slice(s.indexOf(',') + 1));
    pics.set(key, s);
  }
  return { text: pics.get(key)!, type: 'image/svg+xml', headers: { 'access-control-allow-origin': '*', 'cache-control': 'max-age=3600' } };
}

// ---------- TMDB ----------
const sorted = (l: D.T[], q: URLSearchParams) => {
  const [k, dirn] = (q.get('sort_by') || 'popularity.desc').split('.'), sgn = dirn === 'asc' ? 1 : -1;
  return l.slice().sort((a, b) => sgn * (k === 'vote_average' ? a.vote - b.vote : /date/.test(k) ? (a.date < b.date ? -1 : 1) : a.pop - b.pop));
};
const notFound = { status: 404, json: { success: false, status_code: 34, status_message: 'The resource you requested could not be found.' } };
const tmdb: Handler = (r) => {
  const { q } = r, l = D.lang(q), p = r.path.replace(/^\/3/, '');
  const key = q.get('api_key') || (r.headers.authorization || '').replace('Bearer ', '');
  if (key !== FAKE.tmdb) return { status: 401, json: { status_code: 7, status_message: 'Invalid API key: You must be granted a valid key.', success: false } };
  const mv = D.all.filter((t) => !t.tv), tv = D.all.filter((t) => t.tv);
  if (p === '/trending/all/day' || p === '/trending/all/week') { const a: D.T[] = []; for (let i = 0; i < 60; i++) a.push(...[mv[i], tv[i]].filter(Boolean)); return { json: D.page(p.endsWith('day') ? a : a.slice(4).concat(a.slice(0, 4)), q, true) }; }
  if (p === '/movie/now_playing' || p === '/movie/popular' || p === '/movie/upcoming') return { json: { ...D.page(mv, q), dates: { minimum: D.day0(-30), maximum: D.day0(0) } } };
  if (p === '/movie/top_rated') return { json: D.page(mv.slice().sort((a, b) => b.vote - a.vote), q) };
  if (p === '/tv/top_rated') return { json: D.page(tv.slice().sort((a, b) => b.vote - a.vote), q) };
  let m = /^\/discover\/(movie|tv)$/.exec(p);
  if (m) {
    let list = m[1] === 'tv' ? tv : mv; const g = q.get('with_genres'), y = q.get('primary_release_year') || q.get('first_air_date_year');
    if (g) list = list.filter((t) => t.genres.indexOf(+g) >= 0); if (y) list = list.filter((t) => D.year(t) === y);
    const from = q.get('primary_release_date.gte') || q.get('first_air_date.gte'); if (from) { const f = list.filter((t) => t.date >= from); list = f.length ? f : list.slice(0, 5); }
    return { json: D.page(sorted(list, q), q) };
  }
  m = /^\/genre\/(movie|tv)\/list$/.exec(p); if (m) return { json: { genres: D.MG.map((g) => ({ id: g[0], name: l === 'ru' ? g[1] : g[2] })) } };
  m = /^\/find\/(tt\d+)$/.exec(p); if (m) { const h = D.all.filter((t) => t.imdb === m![1]); return { json: { movie_results: h.filter((t) => !t.tv).map((t) => D.card(t, l)), tv_results: h.filter((t) => t.tv).map((t) => D.card(t, l)), person_results: [], tv_episode_results: [], tv_season_results: [] } }; }
  m = /^\/collection\/(\d+)$/.exec(p); if (m) return { json: { id: +m[1], name: 'Северный маяк (коллекция)', overview: '', parts: mv.filter((t) => t.col === +m![1]).map((t) => D.card(t, l, true)) } };
  m = /^\/tv\/(\d+)\/season\/(\d+)$/.exec(p);
  if (m) {
    const t = D.byId(+m[1], true), s = t && t.seasons!.filter((x) => x[0] === +m![2])[0]; if (!s) return notFound;
    return { json: { id: 1, season_number: s[0], name: 'Сезон ' + s[0], episodes: Array.from({ length: s[1] }, (_, i) => ({ id: t.id * 100 + i, episode_number: i + 1, season_number: s[0], name: `Глава ${i + 1}`, overview: 'Вымышленная серия.', air_date: s[0] === 3 ? D.day0(-7 + i * 7) : `202${2 + s[0]}-02-0${i + 1}`, runtime: 52, still_path: i === 2 ? null : `/s${t.id + i}.jpg`, vote_average: 8 })) } };
  }
  m = /^\/(movie|tv)\/(\d+)$/.exec(p);
  if (m) {
    const isTv = m[1] === 'tv', t = D.byId(+m[2], isTv); if (!t) return notFound;
    const rel = (isTv ? tv : mv).filter((x) => x !== t && x.genres.some((g) => t.genres.indexOf(g) >= 0)).slice(0, 20);
    const d: any = { ...D.card(t, l), genres: D.genres(t, l), imdb_id: t.imdb, tagline: t.id === D.BAD ? D.XSS : 'Свет, который ждёт', status: isTv ? 'Returning Series' : 'Released', production_countries: [{ iso_3166_1: 'RU', name: 'Russia' }, { iso_3166_1: 'US', name: 'United States of America' }] };
    delete d.genre_ids;
    const crew = [{ id: 3001, name: 'Арина Полевая', job: 'Director', department: 'Directing', profile_path: '/f3001.jpg' }, { id: 3010, name: 'Актёр Тестов 1', job: 'Writer', department: 'Writing', profile_path: null }];
    Object.assign(d, { videos: { results: t.id % 9 ? [{ iso_639_1: 'en', key: 'mockTRAIL01', name: 'Official Trailer', site: 'YouTube', type: 'Trailer', official: true }, { iso_639_1: 'ru', key: 'mockTRAILru', name: 'Трейлер', site: 'YouTube', type: 'Trailer', official: true }, { iso_639_1: 'ru', key: '<script>', name: 'x', site: 'YouTube', type: 'Trailer' }] : [] },
      external_ids: { imdb_id: t.imdb }, recommendations: D.page(rel, new URLSearchParams('language=' + (q.get('language') || '')), true), similar: D.page(rel.slice(5), new URLSearchParams('language=' + (q.get('language') || ''))) });
    if (isTv) Object.assign(d, { created_by: [{ id: 3001, name: 'Арина Полевая', profile_path: '/f3001.jpg' }], aggregate_credits: { cast: D.cast(), crew }, content_ratings: { results: [{ iso_3166_1: 'RU', rating: '16+' }] }, episode_run_time: [52], number_of_seasons: t.seasons!.length, last_episode_to_air: t.id === D.SERIES ? { season_number: 3, episode_number: 2 } : { season_number: 2, episode_number: 6 },
      seasons: t.seasons!.map((s) => ({ id: t.id * 10 + s[0], season_number: s[0], name: s[0] ? 'Сезон ' + s[0] : 'Спецматериалы', episode_count: s[1], air_date: `202${2 + s[0]}-02-01`, poster_path: `/p${t.id}.jpg` })) });
    else Object.assign(d, { runtime: 118, credits: { cast: D.cast(), crew }, release_dates: { results: [{ iso_3166_1: 'RU', release_dates: [{ certification: '16+', type: 3 }] }] }, belongs_to_collection: t.col ? { id: t.col, name: 'Северный маяк (коллекция)', poster_path: null } : null });
    return { json: d };
  }
  m = /^\/person\/(\d+)$/.exec(p);
  if (m) {
    const x = D.people.filter((h) => h.id === +m![1])[0]; if (!x) return notFound;
    const credit = (t: D.T, i: number) => ({ ...D.card(t, l, true), credit_id: 'c' + i }), dir = x.dept === 'Directing';
    return { json: { id: x.id, name: x.name, birthday: '1980-04-12', biography: x.id === 3004 ? D.XSS : l === 'ru' ? 'Вымышленная биография. '.repeat(12) : 'Invented biography.', profile_path: `/f${x.id}.jpg`, known_for_department: x.dept,
      combined_credits: { cast: dir ? [{ ...credit(mv[4], 1), character: 'Прохожая' }] : mv.slice(0, 40).concat(tv.slice(0, 10)).map((t, i) => ({ ...credit(t, i), character: 'Роль' })), crew: dir ? mv.slice(0, 12).map((t, i) => ({ ...credit(t, i), job: 'Director', department: 'Directing' })) : [] } } };
  }
  if (p === '/search/multi' || p === '/search/person') {
    const s = (q.get('query') || '').toLowerCase(), hit = D.all.filter((t) => t.ru.toLowerCase().includes(s) || t.en.toLowerCase().includes(s));
    const ps = D.people.filter((x) => x.name.toLowerCase().includes(s) || x.en.toLowerCase().includes(s)).map((x) => ({ adult: false, id: x.id, name: x.name, media_type: 'person', known_for_department: x.dept, profile_path: `/f${x.id}.jpg`, known_for: [] }));
    const o = D.page(hit, q, true); return { json: { ...o, results: (p === '/search/person' ? [] : o.results).concat(o.page === 1 ? ps : []) } };
  }
  return notFound;
};

// ---------- Cinemeta ----------
const meta = (t: D.T, full = false): any => ({ id: t.imdb, imdb_id: t.imdb, type: t.tv ? 'series' : 'movie', name: t.en, releaseInfo: D.year(t) + (t.tv ? '–' : ''), poster: `https://images.metahub.space/poster/small/p${t.id}.jpg`, background: `https://images.metahub.space/background/medium/b${t.id}.jpg`, description: t.overviewEn, genres: D.genres(t, 'en').map((g) => g.name), imdbRating: (t.vote - 0.3).toFixed(1),
  ...(full ? { runtime: '118 min', country: 'United States', director: ['Arina Polevaya'], cast: ['Mark Vetrov', 'Lena Ozernaya'], trailers: [{ source: 'mockTRAIL01', type: 'Trailer' }], status: t.tv ? 'Continuing' : undefined,
    videos: t.tv ? t.seasons!.flatMap((s) => Array.from({ length: s[1] }, (_, i) => ({ id: `${t.imdb}:${s[0]}:${i + 1}`, season: s[0], episode: i + 1, number: i + 1, name: 'Chapter ' + (i + 1), overview: 'Invented episode.', released: s[0] === 3 && i > 1 ? D.day0(20) + 'T00:00:00.000Z' : `202${2 + s[0]}-02-0${i + 1}T00:00:00.000Z`, thumbnail: `https://images.metahub.space/still/s${t.id + i}.jpg` }))) : undefined } : {}) });
const cinemeta: Handler = (r) => {
  let m = /^\/meta\/(movie|series)\/(tt\d+)\.json$/.exec(r.path);
  if (m) { const t = D.all.filter((x) => x.imdb === m![2] && x.tv === (m![1] === 'series'))[0]; return t ? { json: { meta: meta(t, true) } } : { json: {} }; }
  m = /^\/catalog\/(movie|series)\/(top|year|imdbRating)(?:\/([^/]+))?\.json$/.exec(r.path); if (!m) return { status: 404, text: 'Not found' };
  const x = new URLSearchParams(m[3] || ''); let list = D.all.filter((t) => t.tv === (m![1] === 'series'));
  const g = x.get('genre'), s = (x.get('search') || '').toLowerCase();
  if (s) list = list.filter((t) => t.en.toLowerCase().includes(s));
  else if (g && m[2] === 'year') list = list.filter((t) => D.year(t) === g); else if (g) list = list.filter((t) => D.genres(t, 'en').some((y) => y.name === g));
  const skip = Number(x.get('skip') || 0); return { json: { metas: list.slice(skip, skip + 50).map((t) => meta(t)) } };
};

// ---------- TorrServer (MatriX) ----------
const hashOfLink = (link: string): string => {
  const m = /btih:([0-9a-f]{40})/i.exec(link); if (m) return m[1].toLowerCase();
  const f = /\/dl\/([0-9a-f]{40})/.exec(link); if (f) return f[1];
  return createHash('sha1').update(link).digest('hex');
};
export function releasesAll(): D.Rel[] {
  const extra = Array.from({ length: st.extraReleases }, (_, i): D.Rel => ({ title: `Северный маяк / Northern Beacon (${D.year(D.byId(D.FILM, false))}) WEB-DL ${i % 3 ? '1080p' : '720p'} | LostFilm v${i}`, seeds: 900 - i, peers: 3, size: 4e9 + i * 1e6, tracker: 'Трекер А', tv: false, h: createHash('sha1').update('x' + i).digest('hex') }));
  return D.releases.concat(extra);
}
const relOf = (hash: string): D.Rel => releasesAll().filter((r) => r.h === hash)[0] || { title: 'Архивный фильм (1930)', seeds: 1, peers: 0, size: 7e8, tracker: 'Internet Archive', h: hash, tv: false };
const torrJson = (T: Torr) => (t: any) => {
  const rel = relOf(t.hash), files = t.polls > T.metaPolls && !T.noPeers ? D.filesOf(rel).map((f, i) => ({ id: i + 1, path: f.path, length: f.length })) : undefined;
  return { title: t.title || rel.title, category: '', poster: t.poster, data: t.data, timestamp: t.ts, name: rel.title, hash: t.hash, stat: files ? (t.preload ? 2 : 3) : 1, stat_string: files ? 'Torrent working' : 'Torrent getting info', loaded_size: 1e6, torrent_size: files ? rel.size : 0, preloaded_bytes: t.preload || 0, preload_size: 33554432, download_speed: 5.4e6, upload_speed: 1e5, total_peers: 60, pending_peers: 0, active_peers: 21, connected_seeders: 9, half_open_peers: 0, file_stats: files };
};
const torrserver = (T: Torr): Handler => async (r) => {
  const json = torrJson(T);
  if (r.path === '/echo') return { text: 'MatriX.137' };
  if (r.path.startsWith('/stream/')) {
    const h = (r.q.get('link') || '').toLowerCase(), t = T.list.get(h);
    if (!t) return { status: 401, text: '' };
    if (r.q.has('preload')) { t.preload = 8e6; await sleep(T.preloadMs); t.preload = 33554432; return { text: '' }; }
    T.streams.push(r.raw.url!); return { file: media.film, type: 'video/webm' };
  }
  if (T.auth && r.headers.authorization !== 'Basic ' + Buffer.from(T.auth).toString('base64')) return { status: 401, text: '', headers: { 'WWW-Authenticate': 'Basic realm=Authorization Required' } };
  const b = r.body ? JSON.parse(r.body) : {};
  if (r.path === '/torrents') {
    if (b.action === 'add') { const hash = hashOfLink(b.link); const cur = T.list.get(hash) || { hash, polls: 0, ts: Math.floor(Date.now() / 1000) }; Object.assign(cur, { title: b.title, poster: b.poster, data: b.data, saved: b.save_to_db }); T.list.set(hash, cur); return { json: json(cur) }; }
    if (b.action === 'get') { const t = T.list.get(b.hash); if (!t) return { status: 404, text: '' }; t.polls++; return { json: json(t) }; }
    if (b.action === 'list') return { json: [...T.list.values()].map(json) };
    if (b.action === 'rem') { T.list.delete(b.hash); return { text: '' }; }
    return { status: 400, text: '' };
  }
  if (r.path.startsWith('/ffp/')) { // ffprobe's JSON; numbers are strings there
    if (!st.chapters) return { status: 404, text: '404 page not found' };
    const marks: [number, string][] = [[0, 'Пролог'], [90, D.XSS], [215, 'Маяк'], [340, 'Финал']];
    return { json: { streams: [], format: { duration: '400.000000' }, chapters: marks.map((m, i) => ({ id: i, time_base: '1/1000', start: m[0] * 1000, start_time: m[0].toFixed(6), end: 0, end_time: (marks[i + 1] ? marks[i + 1][0] : 400).toFixed(6), tags: { title: m[1] } })) } };
  }
  if (r.path === '/viewed') { if (b.action === 'set') { T.viewed.push(b); return { text: '' }; } return { json: T.viewed.filter((v) => v.hash === b.hash).map((v) => ({ hash: v.hash, file_index: v.file_index, timecode: v.timecode })) }; }
  if (r.path === '/settings') { if (b.action === 'set') { Object.assign(T.sets, b.sets); return { text: '' }; } return { json: T.sets }; }
  if (r.path.startsWith('/search') || r.path.startsWith('/torznab')) return { status: 400, text: '' };
  return { status: 404, text: '404 page not found' };
};

// ---------- Jackett, Prowlarr ----------
const magnet = (r: D.Rel) => `magnet:?xt=urn:btih:${r.h}&dn=${encodeURIComponent(r.title)}`;
const find = (q: string) => { const w = q.toLowerCase().replace(/\bs0*(\d+)$/i, '').split(/\s+/).filter((x) => x && !/^(19|20)\d\d$/.test(x)); return releasesAll().filter((r) => { const t = r.title.toLowerCase().replace(/\./g, ' '); return w.every((x) => t.includes(x)); }); };
const jackett: Handler = (r) => {
  if (r.path === '/UI/Login') return { status: 302, text: '', headers: { Location: '/UI/Dashboard' } };
  if (r.path === '/UI/Dashboard') return { text: '<!DOCTYPE html><html><head><title>Jackett</title></head><body>Jackett</body></html>', type: 'text/html' };
  if (/^\/dl\/([0-9a-f]{40})/.test(r.path)) return { text: 'd8:announce0:e', type: 'application/x-bittorrent' };
  if (r.path === '/api/v2.0/indexers/all/results/torznab/api') {
    if (r.q.get('apikey') !== FAKE.jackett) return { text: '<?xml version="1.0" encoding="UTF-8"?><error code="100" description="Invalid API Key" />', type: 'application/xml' };
    return { text: '<?xml version="1.0" encoding="UTF-8"?><indexers><indexer id="a" configured="true"><title>Трекер А</title></indexer><indexer id="b" configured="true"><title>Tracker B</title></indexer></indexers>', type: 'application/xml' };
  }
  if (r.path === '/api/v2.0/indexers/all/results') {
    if (r.q.get('apikey') !== FAKE.jackett) return { status: 401, json: { result: 'error', error: 'Invalid API Key' } };
    return { json: { Results: find(r.q.get('Query') || '').map((x) => ({ Tracker: x.tracker, TrackerId: 'a', CategoryDesc: 'Movies', Title: x.title, Guid: 'http://t/' + x.h, Link: x.torrentFile ? `http://192.168.77.20:9117/dl/${x.h}?file=x` : null, MagnetUri: x.torrentFile ? null : magnet(x), InfoHash: x.torrentFile ? null : x.h, PublishDate: '2025-04-01T10:00:00+00:00', Size: x.size, Seeders: x.seeds, Peers: x.seeds + x.peers })),
      Indexers: [{ ID: 'a', Name: 'Трекер А', Status: 2, Results: 5, Error: null }, { ID: 'c', Name: 'Tracker C', Status: st.jackettBadTracker ? 1 : 2, Results: 0, Error: st.jackettBadTracker ? 'Exception (c): timeout' : null }] } };
  }
  return { status: 404, text: '' };
};
const prowlarr: Handler = (r) => {
  if (r.path === '/' || r.path === '/login') return { text: '<!doctype html><html><head><title>Prowlarr</title></head><body></body></html>', type: 'text/html' };
  if (r.headers['x-api-key'] !== FAKE.prowlarr) return { status: 401, json: { error: 'Unauthorized' } };
  if (r.path === '/api/v1/indexer') return { json: [{ id: 1, name: 'Tracker P', enable: true, protocol: 'torrent' }] };
  if (r.path === '/api/v1/search') return { json: find(r.q.get('query') || '').slice(0, 3).map((x) => ({ guid: magnet(x), indexer: 'Tracker P', title: x.title, size: x.size, seeders: x.seeds + 1, leechers: x.peers, protocol: 'torrent', infoHash: x.h.toUpperCase(), publishDate: '2025-04-02T00:00:00Z', downloadUrl: 'http://192.168.77.20:9696/1/download?link=y' })) };
  return { status: 404, json: { message: 'NotFound' } };
};

// ---------- qBittorrent ----------
const qbit = (s: typeof st.qb4): Handler => (r) => {
  const v5 = /^v5/.test(s.version), form = new URLSearchParams(r.body);
  if (r.path === '/') return { text: '<!DOCTYPE html><html><head><title>qBittorrent WebUI</title></head><body></body></html>', type: 'text/html' };
  if (!r.path.startsWith('/api/v2/')) return { status: 404, text: 'Not Found' };
  const p = r.path.slice(8), self = 'http://' + r.headers.host;
  const keyed = v5 && r.headers.authorization === 'Bearer ' + FAKE.qbKey; // API keys of 5.2 skip the cookie and the CSRF check
  // CSRF protection: Origin and Referer must point to the Web UI itself
  for (const h of [r.headers.origin, r.headers.referer]) if (!keyed && h && h.replace(/^(\w+:\/\/[^/]*).*$/, '$1') !== self) return { status: 401, text: 'Unauthorized' };
  if (p === 'auth/login') {
    if (form.get('username') !== FAKE.qbUser || form.get('password') !== FAKE.qbPass) return { text: 'Fails.' };
    const sid = randomBytes(8).toString('hex'); s.sids.add(sid); return { text: 'Ok.', headers: { 'Set-Cookie': `SID=${sid}; HttpOnly; SameSite=Strict; path=/` } };
  }
  const sid = /SID=(\w+)/.exec(r.headers.cookie || ''); if (!keyed && (!sid || !s.sids.has(sid[1]))) return { status: 403, text: 'Forbidden' };
  if (p === 'app/version') return { text: s.version }; if (p === 'app/webapiVersion') return { text: s.api };
  const now = Date.now(), one = (h: string | null) => (h && h !== 'all' ? h.split('|').map((x) => s.list.get(x)).filter(Boolean) : [...s.list.values()]);
  [...s.list.values()].forEach((t) => { if (t.run) t.progress = Math.min(1, t.progress + ((now - t.at) / 1000) * t.rate); t.at = now; });
  if (p === 'torrents/info') return { json: one(r.q.get('hashes')).map((t) => ({ added_on: t.added, amount_left: 0, category: t.category, content_path: '/downloads/' + t.name, save_path: '/downloads', dlspeed: t.run && t.progress < 1 ? 6.2e6 : 0, upspeed: t.progress >= 1 ? 2e5 : 0, eta: t.run && t.progress < 1 ? 740 : 8640000, hash: t.hash, infohash_v1: t.hash, magnet_uri: 'magnet:?xt=urn:btih:' + t.hash, name: t.name, num_leechs: 4, num_seeds: 12, progress: t.progress, ratio: 0.1, size: t.size, total_size: t.size,
    state: t.error ? 'error' : t.progress >= 1 ? (t.run ? 'uploading' : v5 ? 'stoppedUP' : 'pausedUP') : t.run ? 'downloading' : v5 ? 'stoppedDL' : 'pausedDL' })) };
  if (p === 'torrents/files') { const t = s.list.get(r.q.get('hash') || ''); return t ? { json: D.filesOf(relOf(t.hash)).map((f, i) => ({ index: i, name: f.path, size: f.length, progress: t.progress, priority: 1, is_seed: false, piece_range: [0, 1], availability: 1 })) } : { status: 404, text: '' }; }
  if (r.method !== 'POST' && !/^(app\/preferences|transfer\/speedLimitsMode)/.test(p)) return { status: 405, text: 'Method Not Allowed' };
  if (p === 'torrents/createCategory') { const c = form.get('category') || ''; if (s.cats.has(c)) return { status: 409, text: '' }; s.cats.add(c); return { text: '' }; }
  if (p === 'torrents/add') { const hash = hashOfLink(form.get('urls') || ''); if (s.list.has(hash)) return { text: 'Fails.' }; const rel = relOf(hash); s.list.set(hash, { hash, name: rel.title, size: rel.size, added: Math.floor(now / 1000), progress: 0.1, rate: 0.002, run: true, at: now, category: form.get('category') || '' }); return { text: 'Ok.' }; }
  if (p === 'torrents/delete') { one(form.get('hashes')).forEach((t) => { s.list.delete(t.hash); s.deletedFiles = form.get('deleteFiles') || ''; }); return { text: '' }; }
  const act: Record<string, boolean> = v5 ? { 'torrents/stop': false, 'torrents/start': true } : { 'torrents/pause': false, 'torrents/resume': true };
  if (p in act) { one(form.get('hashes')).forEach((t) => { t.run = act[p]; }); return { text: '' }; }
  if (p === 'app/preferences') return { json: s.prefs }; if (p === 'app/setPreferences') { Object.assign(s.prefs, JSON.parse(form.get('json') || '{}')); return { text: '' }; }
  if (p === 'transfer/speedLimitsMode') return { text: s.alt ? '1' : '0' }; if (p === 'transfer/toggleSpeedLimitsMode') { s.alt = !s.alt; return { text: '' }; }
  return { status: 404, text: 'Not Found' };
};

// ---------- Google ----------
const SCOPE = 'https://www.googleapis.com/auth/drive.appdata';
const google: Handler = (r) => {
  const g = st.google, f = new URLSearchParams(r.body);
  if (r.host === 'oauth2.googleapis.com') {
    if (f.get('client_id') !== FAKE.gid) return { status: 401, json: { error: 'invalid_client', error_description: 'The OAuth client was not found.' } };
    if (r.path === '/device/code') { g.polls = 0; return { json: { device_code: 'mock-device', user_code: 'GQVQ-JKEC', expires_in: 1800, interval: 1, verification_url: 'https://www.google.com/device' } }; }
    if (r.path === '/token') {
      if (f.get('client_secret') !== FAKE.gsec) return { status: 401, json: { error: 'invalid_client', error_description: 'Unauthorized' } };
      const ok = { access_token: FAKE.access, expires_in: 3599, scope: SCOPE, token_type: 'Bearer' };
      if (f.get('grant_type') === 'refresh_token') return g.revoked || f.get('refresh_token') !== FAKE.refresh ? { status: 400, json: { error: 'invalid_grant', error_description: 'Token has been expired or revoked.' } } : { json: ok };
      g.polls++; if (g.denied) return { status: 403, json: { error: 'access_denied', error_description: 'Forbidden' } };
      return g.approved ? { json: { ...ok, refresh_token: FAKE.refresh } } : { status: 428, json: { error: 'authorization_pending', error_description: 'Precondition Required' } };
    }
    return { status: 404, text: '' };
  }
  if (r.headers.authorization !== 'Bearer ' + FAKE.access) return { status: 401, json: { error: { code: 401, message: 'Invalid Credentials', errors: [{ reason: 'authError' }], status: 'UNAUTHENTICATED' } } };
  if (r.path === '/drive/v3/about') return { json: { user: { emailAddress: 'viewer@example.com', displayName: 'Зритель' } } };
  if (r.path === '/drive/v3/files' && r.method === 'GET') return { json: { files: Object.keys(g.files).map((id) => ({ id, version: String(g.files[id].version), createdTime: g.files[id].created })) } };
  if (r.path === '/upload/drive/v3/files' && r.method === 'POST') {
    const bound = /boundary=(\S+)/.exec(String(r.headers['content-type']))![1], parts = r.body.split('--' + bound).slice(1, 3).map((x) => x.slice(x.indexOf('\r\n\r\n') + 4).replace(/\r\n$/, ''));
    const m = JSON.parse(parts[0]); if (String(m.parents) !== 'appDataFolder') return { status: 403, json: { error: { code: 403, errors: [{ reason: 'insufficientFilePermissions' }] } } };
    const id = 'file' + ++g.n; g.files[id] = { body: parts[1], version: 1, created: new Date().toISOString(), name: m.name }; return { json: { id } };
  }
  const m = /\/drive\/v3\/files\/(\w+)$/.exec(r.path), file = m && g.files[m[1]];
  if (!file) return { status: 404, json: { error: { code: 404, message: 'File not found: .', errors: [{ reason: 'notFound' }] } } };
  if (r.method === 'PATCH') { const c = g.conflictOnce; g.conflictOnce = null; file.body = r.body; file.version++; if (c) c(); return { json: { id: m![1] } }; }
  if (r.method === 'DELETE') { delete g.files[m![1]]; return { status: 204, text: '' }; }
  return r.q.get('alt') === 'media' ? { text: file.body, type: 'application/json' } : { json: { version: String(file.version) } };
};
export const driveDoc = () => { const k = Object.keys(st.google.files)[0]; return k ? JSON.parse(st.google.files[k].body) : null; };

// ---------- Internet Archive, OMDb, YouTube, playlist ----------
const archive: Handler = (r) => {
  if (r.path === '/advancedsearch.php') { const q = r.q.get('q') || ''; const hit = /title:\(/.test(q) && !/"northern"|"beacon"/i.test(q) ? [] : [{ identifier: 'northern-beacon-mock', title: 'Northern Beacon', year: D.year(D.byId(D.FILM, false)), item_size: 7.3e8, btih: 'ab'.repeat(20), publicdate: '2012-01-01T00:00:00Z', downloads: 900 }]; return { json: { responseHeader: { status: 0 }, response: { numFound: hit.length, start: 0, docs: hit } } }; }
  if (r.path.startsWith('/metadata/')) return { json: { files: [{ name: 'film.mp4', source: 'original', size: '730000000', height: '480', format: 'h.264' }, { name: 'film_512kb.mp4', source: 'derivative', original: 'film.mp4', size: '200000000', height: '240' }] } };
  if (r.path.startsWith('/download/')) return { file: media.film, type: 'video/webm' };
  return { status: 404, text: '' };
};
const omdb: Handler = (r) => { const t = D.all.filter((x) => x.imdb === r.q.get('i'))[0]; return r.q.get('apikey') === FAKE.omdb && t ? { json: { Title: t.en, imdbRating: '8.4', imdbVotes: '12,345', Response: 'True' } } : { status: 401, json: { Response: 'False', Error: 'Invalid API key!' } }; };
const iptv: Handler = (r) => {
  if (r.path === '/list.m3u') return { text: st.m3u || defaultM3u(), type: 'audio/x-mpegurl' };
  const name = r.path.replace(/^\/hls\//, '');
  if (r.path.startsWith('/hls/') && /^[\w.]+$/.test(name) && existsSync(join(media.hls, name))) return { file: join(media.hls, name), type: /m3u8$/.test(name) ? 'application/vnd.apple.mpegurl' : 'video/mp4' };
  if (/\.png$/.test(r.path)) return { text: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 50"><rect width="80" height="50" rx="8" fill="#345"/><circle cx="40" cy="25" r="14" fill="#ffb648"/></svg>', type: 'image/svg+xml' };
  return { status: 404, text: '' };
};
export const defaultM3u = (n = st.m3uCount) => '#EXTM3U url-tvg="http://x/epg.xml"\n' + [
  '#EXTINF:-1 tvg-id="c1" tvg-logo="http://iptv.example.test/1.png" group-title="Новости, мир",Первый вымышленный\nhttp://iptv.example.test/hls/live.m3u8',
  '#EXTINF:-1 group-title="Кино",Кино Тест HD\nhttp://iptv.example.test/hls/live.m3u8?2',
  `#EXTINF:-1 tvg-logo="javascript:window.__xss=3" group-title="${D.XSS.replace(/"/g, '')}",${D.XSS}\nhttp://iptv.example.test/hls/dead.m3u8`,
  '#EXTINF:-1 group-title="Кино",Зло\njavascript:window.__xss=4',
].concat(Array.from({ length: n }, (_, i) => `#EXTINF:-1 tvg-logo="http://iptv.example.test/${i}.png" group-title="Группа ${i % 12}",Канал ${i + 1}\nhttp://iptv.example.test/hls/live.m3u8?c=${i}`)).join('\n');

// ---------- plumbing ----------
function sendFile(req: http.IncomingMessage, res: http.ServerResponse, file: string, type: string) {
  const size = statSync(file).size, m = /bytes=(\d+)-(\d*)/.exec(req.headers.range || ''), a = m ? +m[1] : 0, b = m && m[2] ? +m[2] : size - 1;
  res.writeHead(m ? 206 : 200, { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Content-Length': b - a + 1, 'Access-Control-Allow-Origin': '*', ...(m ? { 'Content-Range': `bytes ${a}-${b}/${size}` } : {}) });
  if (req.method === 'HEAD') return void res.end();
  if (st.trickle && a >= st.trickle) return; // no more pieces: the player waits
  const s = createReadStream(file, { start: a, end: st.trickle ? Math.min(b, st.trickle - 1) : b }); s.pipe(res, { end: !st.trickle }); res.on('close', () => s.destroy());
}
const open = new Set<{ svc: string; req: http.IncomingMessage }>();
function app(pick: (host: string) => [string, Handler] | undefined) {
  return (req: http.IncomingMessage, res: http.ServerResponse) => {
    const chunks: Buffer[] = []; req.on('data', (c) => chunks.push(c));
    req.on('end', async () => {
      const host = (req.headers.host || '').split(':')[0], u = new URL(req.url!, 'http://x'), found = pick(host); if (!found) { res.writeHead(404).end(); return; }
      const mine = { svc: found[0], req }; open.add(mine); res.on('close', () => open.delete(mine));
      const [svc, h] = found, body = Buffer.concat(chunks).toString('utf8');
      st.log.push({ svc, method: req.method!, url: req.url!, headers: req.headers, body, at: Date.now() }); if (st.log.length > 20000) st.log.splice(0, 5000);
      const fault = st.fault[svc] || '';
      if (fault === 'down') { req.socket.destroy(); return; }
      if (fault === 'slow') await sleep(st.slowMs);
      if (fault === '500') { res.writeHead(500, { 'Content-Type': 'text/html' }).end('<html><body>Internal Server Error</body></html>'); return; }
      if (fault === 'garbage') { res.writeHead(200, { 'Content-Type': 'application/json' }).end('{"results":[{"id":1,"title":'); return; }
      let o: Out; try { o = await h({ method: req.method!, host, path: decodeURI(u.pathname), q: u.searchParams, headers: req.headers, body, raw: req }); } catch (e) { console.error('mock', svc, req.url, e); o = { status: 500, text: String(e) }; }
      o = o || { status: 404, text: '' }; if (res.destroyed) return;
      if (o.file) return sendFile(req, res, o.file, o.type || 'application/octet-stream');
      const text = o.json !== undefined ? JSON.stringify(o.json) : o.text || '';
      res.writeHead(o.status || 200, { 'Content-Type': o.type || (o.json !== undefined ? 'application/json; charset=utf-8' : 'text/plain; charset=utf-8'), ...(o.headers || {}) }); res.end(o.status === 204 ? undefined : text);
    });
  };
}
export async function start(tls: { key: string; cert: string }): Promise<() => void> {
  const web: Record<string, [string, Handler]> = {
    'api.themoviedb.org': ['tmdb', tmdb], 'image.tmdb.org': ['img', (r) => picture(r.path)], 'images.metahub.space': ['img', (r) => picture(r.path)], 'v3-cinemeta.strem.io': ['cinemeta', cinemeta],
    'oauth2.googleapis.com': ['google', google], 'www.googleapis.com': ['google', google], 'archive.org': ['archive', archive], 'www.omdbapi.com': ['omdb', omdb], 'iptv.example.test': ['iptv', iptv],
    'www.youtube-nocookie.com': ['youtube', () => ({ text: '<!doctype html><title>YouTube</title><body style="margin:0;background:#111;color:#eee;font:24px sans-serif">mock trailer</body>', type: 'text/html' })],
  };
  const one = (n: string, h: Handler): ((x: string) => [string, Handler]) => () => [n, h];
  const me = '192.168.77.2'; // ns.py shows these ports as services of other machines
  const servers: http.Server[] = [], other = one('router', () => ({ text: '<html><title>Router login</title></html>', type: 'text/html' }));
  const up = (s: http.Server, port: number, ip: string) => new Promise<void>((ok, no) => { s.on('error', no); s.listen(port, ip, () => ok()); servers.push(s); });
  await up(https.createServer({ key: readFileSync(tls.key), cert: readFileSync(tls.cert) }, app((h) => web[h])), 443, '10.99.0.1');
  await up(http.createServer(app((h) => web[h])), 80, '10.99.0.1');
  await up(http.createServer(app(one('torrserver', torrserver(st.torr)))), 18001, me);
  await up(http.createServer(app(one('torrserver2', torrserver(st.torr2)))), 18006, me);
  await up(http.createServer(app(one('qb4', qbit(st.qb4)))), 18002, me);
  await up(http.createServer(app(one('jackett', jackett))), 18003, me);
  await up(http.createServer(app(one('prowlarr', prowlarr))), 18004, me);
  await up(http.createServer(app(one('qb5', qbit(st.qb5)))), 18005, me);
  await up(http.createServer(app(other)), 18007, me); // an unrelated web server
  return () => servers.forEach((s) => { s.closeAllConnections(); s.close(); });
}
/** Switches a service off the hard way: open streams break as well. */
export function kill(svc: string) { st.fault[svc] = 'down'; open.forEach((x) => { if (x.svc === svc) x.req.socket.destroy(); }); }
export function reset() {
  st.fault = {}; st.slowMs = 4000; st.log.length = 0; st.chapters = true; st.trickle = 0;
  [st.torr, st.torr2].forEach((t) => { Object.assign(t, { auth: '', metaPolls: 2, preloadMs: 1200, noPeers: false }); t.list.clear(); t.viewed.length = 0; t.streams.length = 0; });
  st.extraReleases = 0; st.m3u = ''; st.m3uCount = 0; [st.qb4, st.qb5].forEach((q) => { q.list.clear(); q.sids.clear(); q.cats.clear(); });
  Object.assign(st.google, { files: {}, n: 0, approved: false, denied: false, revoked: false, polls: 0, conflictOnce: null });
}
