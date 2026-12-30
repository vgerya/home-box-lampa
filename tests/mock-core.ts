// In-memory Core for UI work. All titles, people, trackers and torrents are invented.
import type * as T from '../src/core/types';
import { art, face } from './mock-art';
import type { Scene } from './mock-art';
import { mockTorrserverHttp } from './mock-torrserver';

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms * speedK));
let speedK = 1;
type Raw = [string, string, number, T.MediaType, Scene, string, number, string];
const RAW: Raw[] = [
  ['Тихая вода', 'Still Water Line', 2025, 'tv', 'sea', 'teal', 8.6, 'Смотритель маяка на северном берегу находит лодку без людей и судовой журнал, в котором записаны события следующей недели. Чтобы понять, кто его ведёт, ему придётся выйти в море самому.'],
  ['Последний перевал', 'The Last Pass', 2026, 'movie', 'mountain', 'dusk', 7.9, 'Проводник, бросивший горы после несчастного случая, соглашается на один маршрут: провести через закрытый перевал женщину, которая ищет пропавшую экспедицию отца.'],
  ['Город без сна', 'Sleepless City', 2026, 'movie', 'city', 'night', 7.4, 'В мегаполисе третьи сутки никто не может уснуть. Врач скорой помощи замечает, что бессонница движется по улицам, как фронт погоды.'],
  ['Дом на краю поля', 'The House by the Field', 2024, 'movie', 'house', 'moss', 7.1, 'Семья переезжает в дом, где каждый вечер в одном и том же окне загорается свет. Комнаты за этим окном нет.'],
  ['Орбита девять', 'Orbit Nine', 2025, 'movie', 'space', 'steel', 8.1, 'Экипаж ремонтного корабля принимает сигнал станции, которую ещё не построили.'],
  ['Ночной экспресс', 'Night Express', 2026, 'tv', 'train', 'night', 8.3, 'Поезд идёт через четыре страны, и на каждой границе в нём становится на одного пассажира больше. Следователь под чужим именем едет до конечной.'],
  ['Красная дорога', 'Red Road', 2025, 'movie', 'road', 'rust', 6.8, 'Два брата угоняют грузовик, не зная, что в кузове.'],
  ['Лес помнит', 'The Forest Remembers', 2026, 'movie', 'forest', 'moss', 7.6, 'Биолог возвращается в заповедник, где двадцать лет назад исчезла её сестра.'],
  ['Открытая дверь', 'Open Door', 2023, 'movie', 'door', 'rose', 7.2, 'Архитектор получает заказ на дом, план которого видел во сне.'],
  ['Соль и ветер', 'Salt and Wind', 2024, 'movie', 'sea', 'dusk', 7.8, 'Старый яхтсмен и сбежавшая из дома девочка идут под парусом вдоль берега, которого нет на картах.'],
  ['Песчаный закон', 'Law of Sand', 2025, 'tv', 'field', 'sand', 7.7, 'Посёлок в пустыне выбирает нового судью, пока прежний ещё жив.'],
  ['Механика чуда', 'Mechanics of a Miracle', 2022, 'movie', 'train', 'sand', 8.0, 'Часовщик собирает машину, которая исправляет один прошедший день.'],
  ['Третья луна', 'Third Moon', 2026, 'tv', 'space', 'dusk', 8.4, 'Колония просыпается и видит на небе лишний спутник. С него кто-то передаёт прогноз погоды.'],
  ['Зимний свидетель', 'Winter Witness', 2023, 'movie', 'mountain', 'ice', 7.3, 'Единственный свидетель преступления живёт на метеостанции и не говорит уже шесть лет.'],
  ['Квартал фонарей', 'Lantern Quarter', 2024, 'tv', 'city', 'rust', 8.2, 'В старом квартале гаснут фонари, и вместе с каждым исчезает чья-то тайна.'],
  ['Пока горит свет', 'While the Light Is On', 2026, 'movie', 'house', 'dusk', 7.5, 'Две соседки, не знакомые друг с другом, годами переписываются через окна.'],
  ['Поле тишины', 'Field of Silence', 2021, 'movie', 'field', 'moss', 6.9, 'Звукорежиссёр ищет место, где не слышно ничего.'],
  ['Глубина', 'Fathom', 2025, 'movie', 'sea', 'ice', 7.0, 'Подводная лаборатория теряет связь с поверхностью ровно на час. Каждый день.'],
  ['Чужой этаж', 'Wrong Floor', 2026, 'movie', 'door', 'red', 7.4, 'Лифт привозит курьера на этаж, которого в здании нет.'],
  ['Шоссе к морю', 'Highway to the Sea', 2024, 'movie', 'road', 'teal', 7.3, 'Отец и сын едут продавать старую машину и делают крюк в две тысячи километров.'],
  ['Каменный сад', 'Stone Garden', 2022, 'movie', 'mountain', 'sand', 7.1, 'Монах охраняет сад, в котором каждый камень означает имя.'],
  ['Последний перевал. Возвращение', 'The Last Pass: Return', 2028, 'movie', 'mountain', 'ice', 0, 'Продолжение истории проводника.'],
  ['Первый перевал', 'The First Pass', 2023, 'movie', 'mountain', 'rose', 7.5, 'За двенадцать лет до последнего маршрута.'],
  ['Дальний свет', 'High Beam', 2025, 'tv', 'road', 'night', 7.9, 'Ночной радиоведущий помогает дальнобойщикам, пока один из звонков не приходит из его собственного дома.'],
  ['Башня ветров', 'Tower of Winds', 2020, 'movie', 'city', 'teal', 7.2, 'Инженер спорит с городом о высоте башни и о цене одной подписи.'],
  ['Белая чаща', 'White Thicket', 2025, 'movie', 'forest', 'ice', 7.7, 'Почтальон несёт письмо через лес, где три зимы подряд не наступала весна.'],
  ['Звёздный шов', 'Star Seam', 2024, 'movie', 'space', 'rose', 7.6, 'Швея шьёт скафандры и однажды находит в подкладке карту.'],
  ['Семь станций', 'Seven Stations', 2023, 'tv', 'train', 'moss', 8.0, 'Семь историй одной ветки метро, которая строилась сорок лет.'],
  ['Алый берег', 'Scarlet Shore', 2026, 'movie', 'sea', 'red', 7.2, 'Реставратор узнаёт на картине берег, на котором вырос, и человека, которого не должен помнить.'],
  ['Необыкновенные приключения комиссара Ветрова', 'The Curious Cases of Inspector Vetrov', 2024, 'tv', 'city', 'sand', 8.1, 'Комиссар в отставке открывает бюро находок и раскрывает дела по забытым вещам.'],
];
const poster = new Map<number, string>(), back = new Map<number, string>();
const memo = (m: Map<number, string>, i: number, f: () => string) => { let v = m.get(i); if (!v) { v = f(); m.set(i, v); } return v; };
const mk = (i: number): T.Card => { const r = RAW[i]; return { type: r[3], id: 'mock:' + i, title: r[0], originalTitle: r[1], year: r[2], rating: r[6] || undefined, overview: r[7], imdbId: 'tt90000' + (10 + i), get poster() { return i === 16 ? undefined : memo(poster, i, () => art(i + 1, r[4], r[5], 342, 513, r[0])); }, get backdrop() { return memo(back, i, () => art(i + 40, r[4], r[5], 1280, 720)); } }; };
export const CARDS = RAW.map((_, i) => mk(i));
const idx = (id: string) => +id.split(':')[1];
const NAMES = ['Илья Северов', 'Марта Линд', 'Тимур Асанов', 'Вера Колоскова', 'Йонас Берг', 'Анна Рябинина', 'Лев Орешин', 'Софи Маре', 'Дарья Полевая', 'Оскар Нил', 'Глеб Заречный', 'Нина Вальц', 'Роман Тихий', 'Ева Стольная', 'Пётр Каменев', 'Ингрид Хольм'];
const ROLES = ['Смотритель', 'Доктор Ланге', 'Матвей', 'Ольга', 'Капитан', 'Незнакомка', 'Сергей', 'Клара', 'Участковый', 'Радист', 'Брат', 'Соседка'];
const who = (i: number, role?: string): T.PersonRef => ({ id: 'p' + i, name: NAMES[i % 16], photo: i % 16 === 9 ? undefined : face(i % 16), role });
const EP = ['Лодка', 'Чужой почерк', 'Отлив', 'Туман', 'Сигнал', 'Северный причал', 'Запись за четверг', 'Вторая лампа', 'Штиль', 'Завтра'];
const VO = ['Полярная звезда', 'Студия Север', 'Дубляж', 'Многоголосый', 'Украинский', 'Авторский'];
const GB = 1073741824, day = 86400000;

function torrents(c: T.Card): T.TorrentResult[] {
  const tv = c.type === 'tv', out: T.TorrentResult[] = [];
  const q: [T.ReleaseInfo['quality'], string, string, string | undefined, string, number][] = [['2160p', 'WEB-DL', 'hevc', 'HDR10', 'EAC3', 22], ['1080p', 'WEB-DL', 'h264', undefined, 'AC3', 9.4], ['2160p', 'BDRemux', 'hevc', 'DV', 'TrueHD', 61], ['1080p', 'BDRip', 'hevc', undefined, 'DTS', 12.8], ['720p', 'WEBRip', 'h264', undefined, 'AAC', 3.1], ['2160p', 'WEBRip', 'av1', 'HDR10+', 'EAC3', 14.2], ['480p', 'WEBRip', 'h264', undefined, 'AAC', 1.4]];
  for (let n = 0; n < 46; n++) {
    const a = q[n % 7], v = [VO[n % 6]].concat(n % 3 === 0 ? [VO[(n + 2) % 6]] : [], n % 5 === 0 ? [VO[(n + 3) % 6], VO[(n + 4) % 6]] : []);
    const all = tv && n % 9 === 4, s = tv ? (all ? [1, 2] : [n % 3 === 2 ? 1 : 2]) : [], to = s[0] === 2 && s.length === 1 ? 8 - (n % 4 === 3 ? 2 : 0) : 10;
    const info: T.ReleaseInfo = { quality: a[0], source: a[1], codec: a[2], hdr: a[3], audio: a[4], voices: n === 6 ? [] : v, subtitles: n % 2 === 0, seasons: s, year: c.year, episodesFrom: tv && !all ? 1 : undefined, episodesTo: tv && !all ? to : undefined, episodesTotal: tv && !all ? 10 : undefined };
    out.push({ key: 'k' + n, title: `${c.title} / ${c.originalTitle}${tv ? ` / Сезон: ${s.join('-')}${all ? '' : ` / Серии: 1-${to} из 10`}` : ''} (${c.year}) ${a[1]} ${a[0]} ${a[2].toUpperCase()}${a[3] ? ' ' + a[3] : ''}, ${v.join(' + ')}`, tracker: ['Мой Jackett', 'Домашний индекс', 'Internet Archive'][n % 3], size: a[5] * GB * (tv ? to / 5 : 1) * (1 + (n % 5) / 12), seeders: Math.max(0, Math.round(412 / (n * 0.7 + 1)) - (n % 4)), leechers: (n * 7) % 31, date: new Date(Date.now() - (n * 2.6 + 0.4) * day).toISOString(), link: 'magnet:?xt=urn:btih:' + (1e15 + n).toString(16) + (tv ? '&tv=1' : ''), info });
  }
  out[3] = { ...out[3], tracker: 'Internet Archive', seeders: 0, leechers: 0, webSeed: true };
  return out;
}

export interface MockOpts { layout?: 'tv' | 'phone' | 'desk'; empty?: boolean; fail?: boolean; fast?: boolean; down?: boolean }
export function createMockCore(o: MockOpts): T.Core & { log: string[] } {
  speedK = o.fast ? 0.15 : 1;
  const log: string[] = [], subs: Record<string, (() => void)[]> = { settings: [], library: [], sync: [], servers: [] };
  const emit = (e: string) => subs[e].forEach((f) => f());
  let st: T.Settings = {
    language: 'ru-RU', region: 'RU', tmdbKey: o.empty ? '' : 'mock', tmdbProxy: '', omdbKey: '', torrserverUrl: '', torrserverUser: '', torrserverPass: '',
    servers: o.empty ? [] : [{ id: 'home', name: 'Дом', url: 'http://192.168.1.20:8090', user: '', pass: '' }, { id: 'router', name: 'Роутер', url: 'http://192.168.1.1:8090', user: 'admin', pass: 'x' }, { id: 'dacha', name: 'Дача', url: 'http://10.8.0.5:8090', user: '', pass: '' }],
    activeServer: 'home', offServers: [],
    indexers: [{ id: 'ia', kind: 'archive', name: 'Internet Archive', url: '', apiKey: '', enabled: true }].concat(o.empty ? [] : [{ id: 'j1', kind: 'jackett', name: 'Мой Jackett', url: 'http://192.168.1.20:9117', apiKey: 'mock', enabled: true }] as any) as T.Settings['indexers'],
    qbitUrl: o.empty ? '' : 'http://192.168.1.20:8080', qbitUser: 'admin', qbitPass: '', qbitCategory: 'homebox', playlists: o.empty ? [] : [{ id: 'pl', name: 'Домашний список', url: 'http://192.168.1.20/tv.m3u' }],
    player: 'internal', preferQuality: o.empty ? '' : '2160p', preferVoice: o.empty ? '' : 'Полярная звезда', googleClientId: '', googleClientSecret: '', syncEnabled: false,
  };
  const now = Date.now(), H = (i: number, pos: number, dur: number, ago: number, s?: number, e?: number): T.HistoryEntry => ({ card: CARDS[i], position: pos, duration: dur, updatedAt: now - ago * 3600000, season: s, episode: e, hash: 'aa' + i, fileIndex: e || 1, link: 'magnet:?xt=urn:btih:aa' + i + (s ? '&tv=1' : ''), torrentTitle: CARDS[i].title });
  let hist = o.empty ? [] : [H(0, 1720, 3120, 2, 2, 4), H(4, 4100, 7440, 20), H(5, 610, 2880, 28, 1, 7), H(14, 2300, 3300, 50, 1, 2), H(1, 900, 6900, 90), H(0, 3100, 3120, 26, 2, 3), H(0, 3110, 3120, 50, 2, 2), H(0, 3100, 3120, 51, 2, 1), H(9, 6400, 6420, 200)];
  let lists: Record<T.ListName, T.Card[]> = o.empty ? { favorite: [], later: [] } : { favorite: [CARDS[0], CARDS[4], CARDS[12], CARDS[11], CARDS[14]], later: [CARDS[7], CARDS[25], CARDS[2]] };
  let sync: T.SyncStatus = { state: 'off' };
  const guard = async (ms: number) => { await wait(ms); if (o.fail) throw new Error('Источник не ответил за 10 секунд. Проверьте интернет или прокси каталога.'); };
  const same = (a: T.MediaRef, b: T.MediaRef) => a.type === b.type && a.id === b.id;
  const shift = (n: number, f: (c: T.Card) => boolean = () => true) => CARDS.slice(n).concat(CARDS.slice(0, n)).filter(f);
  const status = (hash: string, k: number): T.TorrStatus => {
    const tv = /tv|aa0|aa5|aa14/.test(hash);
    const files: T.TorrFile[] = tv ? EP.slice(0, 8).map((n, i) => ({ index: i + 1, path: `Season 2/s02e0${i + 1}.mkv`, name: `Тихая вода s02e0${i + 1} ${n}.mkv`, size: 4.4 * GB, season: 2, episode: i + 1 })) : [{ index: 1, path: 'film.mkv', name: 'film.mkv', size: 22 * GB }];
    if (tv) files.push({ index: 99, path: 'cover.jpg', name: 'cover.jpg', size: 100000 });
    return { hash, title: tv ? 'Тихая вода, сезон 2' : 'Последний перевал', poster: CARDS[tv ? 0 : 1].poster, state: k > 2 ? 'Torrent working' : 'Torrent getting info', files: k > 2 ? files : [], downSpeed: k * 4.1e6, upSpeed: 3e5, peers: k * 9, seeds: k * 6, preloaded: k * 8e6, preloadSize: 4.8e7, size: 35 * GB };
  };
  let tick = 0, ts = o.empty ? [] : ['mtv', 'mfilm'];
  let dl: T.Download[] = o.empty ? [] : [
    { hash: 'd1', name: 'Орбита девять (2025) WEB-DL 2160p', progress: 0.42, size: 23 * GB, downSpeed: 31.4e6, upSpeed: 1.2e6, eta: 460, seeds: 84, peers: 12, ratio: 0.1, state: 'downloading', card: CARDS[4] },
    { hash: 'd2', name: 'Ночной экспресс / Сезон 1 / Серии 1-10 из 10 WEB-DL 1080p', progress: 0.08, size: 41 * GB, downSpeed: 0, upSpeed: 0, seeds: 0, peers: 0, ratio: 0, state: 'paused', card: CARDS[5] },
    { hash: 'd3', name: 'Лес помнит (2026) BDRip 1080p', progress: 1, size: 12.8 * GB, downSpeed: 0, upSpeed: 2.4e6, seeds: 0, peers: 4, ratio: 1.7, state: 'done', card: CARDS[7] },
    { hash: 'd4', name: 'field.of.silence.2021.720p', progress: 0.63, size: 3 * GB, downSpeed: 0, upSpeed: 0, seeds: 0, peers: 0, ratio: 0, state: 'error' }];
  // o.down: the home server is down, the router answers; the summer house is always down
  const HEALTH: Record<string, T.ServerHealth> = {
    home: o.down ? { state: 'offline', message: 'Нет связи: TorrServer «Дом» недоступен по адресу 192.168.1.20:8090. Проверьте, что он запущен и устройства в одной сети', at: 0 } : { state: 'online', message: 'В сети', latency: 18, version: 'MatriX.137', at: 0 },
    router: { state: 'online', message: 'В сети', latency: 42, version: 'MatriX.135', at: 0 },
    dacha: { state: 'offline', message: 'Нет связи: TorrServer «Дача» недоступен по адресу 10.8.0.5:8090', at: 0 },
  };
  const health: Record<string, T.ServerHealth> = {};
  const activeSrv = () => { const on = st.servers.filter((x) => st.offServers.indexOf(x.id) < 0 && x.url); return on.filter((x) => x.id === st.activeServer)[0] || on[0] || null; };
  const view = (x: T.TServer): T.ServerView => ({ ...x, active: !!activeSrv() && activeSrv()!.id === x.id, enabled: st.offServers.indexOf(x.id) < 0, local: /localhost|127\./.test(x.url) });
  const get = (): T.Settings => { const a = activeSrv(); return { ...st, torrserverUrl: a ? a.url : '', torrserverUser: a ? a.user : '', torrserverPass: a ? a.pass : '' }; };
  const setS = (p: Partial<T.Settings>) => {
    const q = { ...p };
    if (q.torrserverUrl !== undefined && !activeSrv()) { q.servers = st.servers.concat({ id: 's' + st.servers.length, name: 'TorrServer', url: q.torrserverUrl, user: '', pass: '' }); }
    delete q.torrserverUrl; delete q.torrserverUser; delete q.torrserverPass;
    st = { ...st, ...q }; log.push('set ' + Object.keys(p).join()); emit('settings');
  };
  const down = () => { const a = activeSrv(); const h = a && (health[a.id] || HEALTH[a.id]); if (a && h && h.state === 'offline') { health[a.id] = { ...h, at: Date.now() }; emit('servers'); throw new Error(h.message); } };
  const servers: T.Core['servers'] = {
    list: () => st.servers.map(view), active: () => { const a = activeSrv(); return a ? view(a) : null; },
    setActive: (id) => setS({ activeServer: id, offServers: st.offServers.filter((x) => x !== id) }),
    add: (p) => { const same = st.servers.filter((x) => x.url.replace(/\/+$/, '') === p.url.replace(/\/+$/, ''))[0]; if (same) return view(same); const x = { id: 'n' + Date.now().toString(36), name: p.name || 'TorrServer ' + p.url.replace(/^https?:\/\//, '').split(':')[0], url: p.url, user: p.user || '', pass: p.pass || '' }; setS({ servers: st.servers.concat(x) }); return view(x); },
    update: (id, p) => setS({ servers: st.servers.map((x) => (x.id === id ? { ...x, ...p } : x)) }),
    remove: (id) => setS({ servers: st.servers.filter((x) => x.id !== id) }),
    setEnabled: (id, on) => setS({ offServers: on ? st.offServers.filter((x) => x !== id) : st.offServers.concat(id) }),
    check: async (id) => { await wait(id === 'dacha' ? 1500 : 400); const h = { ...(HEALTH[id] || { state: 'online', message: 'В сети', latency: 25, version: 'MatriX.137' }), at: Date.now() } as T.ServerHealth; health[id] = h; emit('servers'); return h; },
    health: (id) => health[id],
    alternative: async (except) => { const c = st.servers.filter((x) => x.id !== except && st.offServers.indexOf(x.id) < 0); const r = await Promise.all(c.map((x) => servers.check(x.id).then((h) => ({ x, h })))); const ok = r.filter((y) => y.h.state === 'online').sort((a, b) => (a.h.latency || 0) - (b.h.latency || 0))[0]; return ok ? { server: view(ok.x), health: ok.h } : null; },
  };
  const okT = (info: string) => async (): Promise<T.TestResult> => { await wait(700); return { ok: true, info }; };
  const platform: T.Platform = {
    id: o.layout === 'tv' ? 'tizen' : o.layout === 'phone' ? 'android' : 'web', deviceName: o.layout === 'tv' ? 'Телевизор в гостиной' : o.layout === 'phone' ? 'Телефон' : 'MacBook',
    http: async (r) => { const x = await mockTorrserverHttp(r); if (x) return x; throw new Error('mock'); }, localIps: async () => ['192.168.1.7'], players: async () => [{ id: 'internal', name: 'Встроенный' }, { id: 'vlc', name: 'VLC' }],
    play: async (items, index, x) => { log.push('play ' + items[index].title + ' ' + (items[index].subtitle || '') + ' @' + (items[index].startAt || 0) + ' of ' + items.length); x.onProgress({ position: 300, duration: 3000, ended: false, index }); await wait(500); return { position: 600, duration: 3000, ended: false, index }; },
    openExternal: (u) => { log.push('open ' + u); }, onBack: () => {}, exit: () => { log.push('exit'); },
  };
  return {
    log, platform,
    servers,
    settings: { get, set: setS, exportJson: () => JSON.stringify(st), importJson: (s) => { const x = JSON.parse(s); st = { ...st, ...x }; emit('settings'); } },
    on: (e, cb) => { subs[e].push(cb); return () => { subs[e] = subs[e].filter((f) => f !== cb); }; },
    catalog: {
      source: () => (st.tmdbKey ? 'tmdb' : 'cinemeta'),
      home: async () => { await guard(700); return [['day', 'Популярное сегодня', 1], ['week', 'Популярное за неделю', 6], ['month', 'Популярные новинки месяца', 12], ['now', 'Сейчас в кино', 18], ['tvnew', 'Новые сериалы', 0], ['top', 'Лучшее по оценкам', 9]].map(([id, title, n]) => ({ id: id as string, title: title as string, items: shift(n as number, id === 'tvnew' ? (c) => c.type === 'tv' : undefined).slice(0, 20) })); },
      list: async (_r, page) => { await guard(500); return { items: page > 1 ? CARDS.map((c, i) => Object.defineProperties({}, { ...Object.getOwnPropertyDescriptors(c), id: { value: 'mock:' + i + ':' + page, enumerable: true } }) as T.Card) : CARDS, page, totalPages: 6 }; },
      discover: async (x) => { await guard(400); const it = CARDS.filter((c) => c.type === x.type && (!x.year || c.year === x.year)); if (x.sort === 'rating') it.sort((a, b) => (b.rating || 0) - (a.rating || 0)); return { items: it, page: x.page, totalPages: 1 }; },
      genres: async () => ['боевик', 'детектив', 'драма', 'комедия', 'приключения', 'семейный', 'триллер', 'фантастика'].map((name, i) => ({ id: i + 1, name })),
      details: async (r) => { await guard(500); const i = idx(r.id), c = CARDS[i], tv = c.type === 'tv'; const d = { genres: tv ? ['детектив', 'драма'] : ['приключения', 'драма'], runtime: tv ? 52 : 124, countries: ['Исландия', 'Франция'], tagline: 'Завтра уже записано.', status: tv ? 'Выходит' : undefined, ageRating: '16+', imdbRating: (c.rating || 7) + 0.2, imdbVotes: 48210, directors: [who(i + 3), who(i + 11)].slice(0, tv ? 2 : 1), cast: ROLES.map((x, n) => who(i + n * 5 + 1, x)), trailers: [{ name: 'Трейлер', youtubeId: 'aaaaaaaaaaa' }, { name: 'Тизер', youtubeId: 'bbbbbbbbbbb' }], seasons: tv ? [1, 2, 0].map((n) => ({ number: n, name: 'Сезон ' + n, episodeCount: n ? 10 : 2 })) : [], similar: shift(i + 3).slice(0, 14), collection: [1, 21, 22].indexOf(i) >= 0 ? { id: 'c1', name: 'Перевалы', parts: [CARDS[22], CARDS[1], CARDS[21]] } : undefined }; return Object.defineProperties(d, Object.getOwnPropertyDescriptors(c)) as unknown as T.Details; },
      episodes: async (r, s) => { await guard(300); const i = idx(r.id); return EP.slice(0, s ? 10 : 2).map((title, n) => ({ season: s, number: n + 1, title, runtime: 52, airDate: new Date(now - (8 - n) * 7 * day - (s === 1 ? 400 * day : 0)).toISOString().slice(0, 10), still: n === 9 ? undefined : art(i * 50 + n + s, (['sea', 'house', 'sea', 'forest', 'mountain', 'door', 'field', 'house', 'sea'] as Scene[])[n], ['teal', 'ice', 'steel', 'moss', 'night', 'rust', 'dusk', 'night', 'rose'][n], 480, 270) })); },
      person: async (id) => { await guard(500); const n = +id.slice(1); return { ...who(n), birthday: '1978-04-16', biography: 'Окончила театральную школу в портовом городе и десять лет играла на сцене небольшого репертуарного театра. В кино пришла поздно, после роли радистки в независимой драме. Известна ролями сдержанных, наблюдательных героинь. Как режиссёр сняла три полнометражных фильма и пилот сериала. Живёт между двумя городами, преподаёт работу со звуком и коллекционирует старые настольные лампы.', actedIn: shift(n % 9).slice(0, 18), directed: shift(n % 9 + 5).slice(0, 4) }; },
      search: async (s) => { await guard(350); const q = s.toLowerCase(); return { media: CARDS.filter((c) => (c.title + ' ' + c.originalTitle).toLowerCase().indexOf(q) >= 0), people: NAMES.map((_, i) => who(i, 'Актёр')).filter((p) => p.name.toLowerCase().indexOf(q) >= 0) }; },
      imdbRating: async () => ({ rating: 7.7, votes: 1000 }),
    },
    torrents: { search: async (x) => { await guard(900); return { results: o.empty ? [] : torrents(x.card).filter((r) => !x.season || r.info.seasons.indexOf(x.season) >= 0), errors: [{ source: 'Домашний индекс', message: 'нет ответа за 15 секунд' }] }; }, test: okT('Отвечает, индексаторов: 6'), directPlay: async (r, card) => { await wait(400); return [{ url: 'https://archive.org/download/x/film.mp4', title: card ? card.title : r.title, card }]; } },
    torrserver: {
      test: okT('Версия MatriX.134'), add: async (l) => { await wait(300); down(); tick = 0; return l.replace('magnet:?xt=urn:btih:', '').replace('&tv=1', 'tv'); }, status: async (h) => status(h, ++tick > 6 ? 6 : tick),
      waitFiles: async (h, cb, sig) => { for (let k = 1; k < 4; k++) { await wait(700); if (sig && sig.aborted) { const e = new Error('Aborted'); e.name = 'AbortError'; throw e; } if (cb) cb(status(h, k)); } return status(h, 4); },
      streamUrl: (h, f) => 'http://192.168.1.20:8090/stream?link=' + h + '&index=' + f.index + '&play', preload: async () => { await wait(6000); }, list: async () => { await wait(200); down(); return ts.map((h) => status(h, 4)); }, remove: async (h) => { ts = ts.filter((x) => x !== h); }, boost: okT('Кэш 256 МБ, 200 соединений'),
    },
    downloads: { test: okT('qBittorrent 5.1'), add: async () => { await wait(500); }, list: async () => { await wait(200); if (o.fail) throw new Error('192.168.1.20:8080 не отвечает'); dl = dl.map((d) => (d.state === 'downloading' ? { ...d, progress: Math.min(1, d.progress + 0.004), downSpeed: 28e6 + Math.random() * 6e6 } : d)); return dl; }, files: async (h) => status(h, 4).files, pause: async (h) => { dl = dl.map((d) => (d.hash === h ? { ...d, state: 'paused', downSpeed: 0 } : d)); }, resume: async (h) => { dl = dl.map((d) => (d.hash === h ? { ...d, state: 'downloading' } : d)); }, remove: async (h, f) => { log.push('remove ' + h + ' files=' + f); dl = dl.filter((d) => d.hash !== h); }, play: async (d) => { await wait(400); return d.hash; }, boost: okT('Ограничения сняты, 500 соединений') },
    channels: { list: async () => { await guard(500); const g = ['Новости', 'Кино', 'Музыка', 'Детские', 'Природа', 'Спорт']; return st.playlists.length ? Array.from({ length: 640 }, (_, i) => ({ id: 'c' + i, name: ['Маяк', 'Север', 'Парус', 'Горизонт', 'Лампа', 'Причал', 'Окно', 'Компас'][i % 8] + ' ' + (1 + (i >> 3)), group: g[i % 6], url: 'http://192.168.1.20/live/' + i })) : []; } },
    library: {
      lists: (n) => lists[n], has: (n, r) => lists[n].some((c) => same(c, r)), toggle: (n, c) => { const h = lists[n].some((x) => same(x, c)); lists[n] = h ? lists[n].filter((x) => !same(x, c)) : [c].concat(lists[n]); emit('library'); return !h; },
      history: () => hist, continueWatching: () => { const seen: Record<string, 1> = {}; return hist.filter((h) => { const n = seen[h.card.id]; seen[h.card.id] = 1; return !n && h.position / h.duration < 0.92; }); },
      progress: (r, s, e) => hist.filter((h) => same(h.card, r) && h.season === s && h.episode === e)[0],
      saveProgress: (e) => { hist = [{ ...e, updatedAt: Date.now() }].concat(hist.filter((h) => !(same(h.card, e.card) && h.season === e.season && h.episode === e.episode))); emit('library'); }, removeHistory: (r) => { hist = hist.filter((h) => !same(h.card, r)); emit('library'); }, clearHistory: () => { hist = []; emit('library'); },
    },
    profiles: (() => {
      let profs: T.Profile[] = [{ id: 'main', name: 'Виталий', color: 0, main: true }].concat(o.empty ? [] : [{ id: 'p1', name: 'Аня', color: 5, main: false }, { id: 'p2', name: 'Дети', color: 3, main: false }]);
      let cur = 'main';
      const bag: Record<string, { lists: typeof lists; hist: typeof hist }> = {};
      const api: T.Core['profiles'] = {
        list: () => profs.slice(), current: () => profs.filter((p) => p.id === cur)[0] || profs[0],
        use: (id) => { if (id === cur) return; bag[cur] = { lists, hist }; const b = bag[id] || { lists: { favorite: id === 'p2' ? [CARDS[3], CARDS[9]] : [], later: [] }, hist: [] }; lists = b.lists; hist = b.hist; cur = id; emit('library'); },
        add: (name) => { const used = profs.map((p) => p.color); let c = 0; while (used.indexOf(c) >= 0 && c < 7) c++; const p = { id: 'p' + Date.now(), name: name.trim() || 'Профиль ' + (profs.length + 1), color: c, main: false }; profs = profs.concat([p]); emit('library'); return p; },
        update: (id, q) => { profs = profs.map((p) => (p.id === id ? { ...p, ...(q.name && q.name.trim() ? { name: q.name.trim() } : {}), ...(q.color !== undefined ? { color: q.color } : {}) } : p)); emit('library'); },
        remove: (id) => { if (id === 'main') return; profs = profs.filter((p) => p.id !== id); if (cur === id) api.use('main'); emit('library'); },
      };
      return api;
    })(),
    sync: { status: () => sync, connect: async (cb, sig) => { await wait(500); cb({ userCode: 'KXTR-MVQZ', verificationUrl: 'https://www.google.com/device', expiresAt: Date.now() + 900000 }); await new Promise<void>((ok, no) => { const t = setTimeout(ok, 9000); if (sig) sig.addEventListener('abort', () => { clearTimeout(t); const e = new Error('Aborted'); e.name = 'AbortError'; no(e); }); }); sync = { state: 'idle', lastSync: Date.now(), account: 'home@example.com' }; emit('sync'); }, now: async () => { sync = { ...sync, state: 'syncing' }; emit('sync'); await wait(800); sync = { ...sync, state: 'idle', lastSync: Date.now() }; emit('sync'); }, disconnect: async () => { sync = { state: 'off' }; emit('sync'); } },
    discovery: { scan: async (f, p, sig) => { const all: T.Found[] = [{ kind: 'torrserver', url: 'http://192.168.1.20:8090', label: 'TorrServer MatriX.134' }, { kind: 'jackett', url: 'http://192.168.1.20:9117', label: 'Jackett' }, { kind: 'qbittorrent', url: 'http://192.168.1.20:8080', label: 'qBittorrent' }]; for (let i = 1; i <= 20; i++) { await wait(120); if (sig && sig.aborted) break; if (p) p(i * 13, 260); if (i === 6) f(all[0]); if (i === 11) f(all[1]); if (i === 14) f(all[2]); } return all; } },
    pairing: { canHost: () => o.layout !== 'desk', host: async () => { await wait(300); return { code: '482 917', expiresAt: Date.now() + 300000, stop: () => {} }; }, receive: async (c) => { await wait(900); if (c.replace(/\D/g, '') !== '482917') throw new Error('Код не подошёл или устарел. Проверьте, что оба устройства в одной сети.'); setS({ torrserverUrl: 'http://192.168.1.20:8090' }); } },
  };
}
