// Invented films, series and people, in the shapes of TMDB. Nothing here is real.
export const XSS = '<img src=x onerror="window.__xss=1"><script>window.__xss=2</script>"\'&';
const ADJ = ['Северный', 'Тихий', 'Последний', 'Старый', 'Далёкий', 'Белый', 'Стеклянный', 'Ночной', 'Забытый', 'Медный'];
const NOUN = ['маяк', 'город', 'поезд', 'берег', 'сигнал', 'сад', 'архив', 'перевал', 'дом', 'мост', 'экспресс', 'остров'];
const ADJ_EN = ['Northern', 'Quiet', 'Last', 'Old', 'Distant', 'White', 'Glass', 'Night', 'Forgotten', 'Copper'];
const NOUN_EN = ['Beacon', 'Town', 'Train', 'Shore', 'Signal', 'Garden', 'Archive', 'Pass', 'House', 'Bridge', 'Express', 'Island'];
const day = (d: number) => new Date(Date.now() + d * 86400000).toISOString().slice(0, 10);

export interface T { id: number; tv: boolean; ru: string; en: string; date: string; vote: number; votes: number; pop: number; imdb: string; genres: number[]; overview: string; overviewEn: string; seasons?: [number, number][]; col?: number }
export const MG = [[28, 'боевик', 'Action'], [18, 'драма', 'Drama'], [35, 'комедия', 'Comedy'], [16, 'мультфильм', 'Animation'], [878, 'фантастика', 'Sci-Fi']] as [number, string, string][];
export const all: T[] = [];
const add = (n: number, tv: boolean, extra: Partial<T> = {}) => {
  const a = n % ADJ.length, b = (n * 7 + (tv ? 5 : 0)) % NOUN.length, dup = Math.floor(n / 60);
  all.push({ id: (tv ? 2000 : 1000) + n, tv, ru: `${ADJ[a]} ${NOUN[b]}${dup ? ' ' + (dup + 1) : ''}`, en: `${ADJ_EN[a]} ${NOUN_EN[b]}${dup ? ' ' + (dup + 1) : ''}`, date: day(-20 - n * 37), vote: 5 + ((n * 37) % 45) / 10, votes: 4000 - n, pop: 1000 - n,
    imdb: 'tt9' + (tv ? '2' : '1') + String(n).padStart(5, '0'), genres: [MG[n % 5][0], MG[(n + 2) % 5][0]],
    overview: `Вымышленная история номер ${n}. Героиня возвращается туда, где всё началось, и находит письмо без подписи.`, overviewEn: `Invented story number ${n}. She returns to where it all began and finds an unsigned letter.`,
    ...(tv ? { seasons: [[1, 8], [2, 6]] as [number, number][] } : {}), ...extra });
};
for (let i = 1; i <= 180; i++) add(i, false);
for (let i = 1; i <= 90; i++) add(i, true);
const set = (id: number, p: Partial<T>) => Object.assign(all.filter((x) => x.id === id)[0], p);
export const FILM = 1001, SERIES = 2001, BAD = 1002;
set(FILM, { ru: 'Северный маяк', en: 'Northern Beacon', date: day(-200).slice(0, 4) + '-03-14', vote: 8.1, col: 9001 });
set(1003, { ru: 'Северный маяк: Возвращение', en: 'Northern Beacon Returns', date: '2025-05-05', col: 9001 });
set(1004, { ru: 'Северный маяк: Начало', en: 'Northern Beacon Origins', date: '2019-05-05', col: 9001 });
set(BAD, { ru: XSS, en: XSS, overview: XSS, overviewEn: XSS, vote: 7 });
set(SERIES, { ru: 'Тихая гавань', en: 'Quiet Harbor', date: '2023-02-02', seasons: [[0, 1], [1, 8], [2, 6], [3, 4]], vote: 8.7 });
export const byId = (id: number, tv: boolean) => all.filter((x) => x.id === id && x.tv === tv)[0];
export const year = (t: T) => t.date.slice(0, 4);

export const people = [
  { id: 3001, name: 'Арина Полевая', en: 'Arina Polevaya', dept: 'Directing' }, { id: 3002, name: 'Марк Ветров', en: 'Mark Vetrov', dept: 'Acting' },
  { id: 3003, name: 'Лена Озёрная', en: 'Lena Ozernaya', dept: 'Acting' }, { id: 3004, name: XSS, en: XSS, dept: 'Acting' },
  ...Array.from({ length: 14 }, (_, i) => ({ id: 3010 + i, name: `Актёр Тестов ${i + 1}`, en: `Actor ${i + 1}`, dept: 'Acting' })),
];

export const lang = (q: URLSearchParams) => ((q.get('language') || 'en-US').slice(0, 2) === 'ru' ? 'ru' : 'en');
export function card(t: T, l: string, media = false) {
  const o: any = { adult: false, backdrop_path: `/b${t.id}.jpg`, genre_ids: t.genres, id: t.id, original_language: 'en', overview: l === 'ru' ? t.overview : t.overviewEn, popularity: t.pop, poster_path: `/p${t.id}.jpg`, vote_average: t.vote, vote_count: t.votes };
  if (t.tv) Object.assign(o, { name: l === 'ru' ? t.ru : t.en, original_name: t.en, first_air_date: t.date, origin_country: ['US'] });
  else Object.assign(o, { title: l === 'ru' ? t.ru : t.en, original_title: t.en, release_date: t.date, video: false });
  if (media) o.media_type = t.tv ? 'tv' : 'movie';
  return o;
}
export const page = (list: T[], q: URLSearchParams, media = false) => {
  const p = Number(q.get('page') || 1);
  return { page: p, results: list.slice((p - 1) * 20, p * 20).map((t) => card(t, lang(q), media)), total_pages: Math.ceil(list.length / 20), total_results: list.length };
};
export const genres = (t: T, l: string) => t.genres.map((g) => { const x = MG.filter((m) => m[0] === g)[0]; return { id: g, name: l === 'ru' ? x[1] : x[2] }; });
export const cast = () => people.slice(1).map((p, i) => ({ adult: false, id: p.id, known_for_department: 'Acting', name: p.name, original_name: p.en, profile_path: `/f${p.id}.jpg`, character: 'Роль ' + (i + 1), order: i, roles: [{ character: 'Роль ' + (i + 1), episode_count: 8 }] }));
export const day0 = day;

/** Release names as trackers write them. h = info hash. */
export interface Rel { title: string; seeds: number; peers: number; size: number; tracker: string; h: string; tv: boolean; torrentFile?: boolean }
const hash = (n: number) => (n * 7919 + 1000003).toString(16).padStart(8, '0').repeat(5);
const G = 1073741824;
const y = year(byId(FILM, false));
export const releases: Rel[] = ([
  [`Северный маяк / Northern Beacon (${y}) WEB-DL 1080p | D | Дубляж, LostFilm`, 210, 14, 8.4 * G, 'Трекер А', false],
  [`Northern.Beacon.${y}.2160p.UHD.BDRemux.HDR10.HEVC.TrueHD.7.1`, 55, 9, 61 * G, 'Tracker B', false],
  [`Северный маяк / Northern Beacon (${y}) BDRip 720p | P | HDRezka, субтитры`, 1, 0, 3.1 * G, 'Трекер А', false],
  [`Northern Beacon ${y} 1080p WEB-DL DTS x264 ${XSS}`, 40, 2, 9 * G, XSS, false],
  [`Northern Beacon (${y}) 2160p DV AV1`, 12, 2, 20 * G, 'Tracker B', false],
  ['Тихая гавань / Quiet Harbor / Сезон: 1 / Серии: 1-8 из 8 (2023) WEB-DL 1080p | LostFilm', 320, 40, 22 * G, 'Трекер А', true],
  ['Тихая гавань / Quiet Harbor / Сезон: 2 / Серии: 1-4 из 6 (2024) WEB-DL 1080p | HDRezka, Дубляж', 180, 22, 11 * G, 'Трекер А', true],
  ['Quiet.Harbor.S02E05.720p.WEB-DL.NewStudio', 31, 3, 1.2 * G, 'Tracker B', true],
  ['Quiet Harbor S01-S02 Complete 2160p WEB-DL HEVC', 18, 1, 90 * G, 'Tracker B', true],
  ['Тихая гавань / Сезон: 1 / Серии: 1-8 из 8 (2023) HDTVRip 720p | Кубик в Кубе', 7, 1, 6 * G, 'Трекер А', true],
] as [string, number, number, number, string, boolean][]).map((r, i) => ({ title: r[0], seeds: r[1], peers: r[2], size: Math.round(r[3]), tracker: r[4], tv: r[5], h: hash(i + 1), torrentFile: i === 1 }));
/** Files of a torrent, as TorrServer and qBittorrent list them. */
export function filesOf(r: Rel): { path: string; length: number }[] {
  const root = r.title.replace(/[/:<>"|&]/g, ' ').trim();
  const s = /S(\d\d)E(\d\d)/.exec(r.title), se = /Сезон: (\d) \/ Серии: 1-(\d)/.exec(r.title);
  if (s) return [{ path: r.title + '.mkv', length: r.size }];
  if (/S01-S02/.test(r.title)) return [1, 2].flatMap((n) => Array.from({ length: n === 1 ? 8 : 6 }, (_, i) => ({ path: `${root}/Season ${n}/Quiet.Harbor.S0${n}E0${i + 1}.mkv`, length: 6e9 })));
  if (se) return Array.from({ length: +se[2] }, (_, i) => ({ path: `${root}/Quiet.Harbor.S0${se[1]}E0${i + 1}.mkv`, length: 2.7e9 })).concat([{ path: `${root}/Sample/sample.mkv`, length: 3e7 }, { path: `${root}/readme.txt`, length: 900 }]);
  return [{ path: `${root}/${root}.mkv`, length: r.size }, { path: `${root}/cover.jpg`, length: 90000 }];
}
