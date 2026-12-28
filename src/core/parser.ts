import type { ReleaseInfo } from './types';

// \b does not know Cyrillic letters, so words are delimited explicitly.
const L = '(?:^|[^a-zа-яё0-9])';
const R = '(?![a-zа-яё0-9])';
const word = (body: string, flags = 'i') => new RegExp(L + '(?:' + body + ')' + R, flags);

const SOURCES: [RegExp, string][] = [
  [word('dvd[ .-]?remux'), 'DVDRemux'],
  [word('web(?:[ .-]?dl)?[ .-]?remux'), 'WEB-DL'],
  [word('(?:(?:uhd|bd|blu-?ray|hdr)[ .-]*)*remux'), 'BDRemux'],
  [word('(?:uhd[ .-]?)?(?:bd|br|blu-?ray)[ .-]?rip'), 'BDRip'],
  [word('web-?dl[ .-]?rip'), 'WEB-DLRip'],
  [word('web[ .-]?dl'), 'WEB-DL'],
  [word('web[ .-]?rip'), 'WEBRip'],
  [word('(?:uhd[ .-]?)?blu[ .-]?ray|bdmv|bd(?:25|50|66|100)|bd'), 'Blu-ray'],
  [word('hd[ .-]?dvd[ .-]?rip'), 'BDRip'],
  [word('hdtv[ .-]?rip'), 'HDTVRip'],
  [word('hd[ .-]?rip'), 'HDRip'],
  [word('hdtv|uhdtv'), 'HDTV'],
  [word('dvd[ .-]?scr(?:eener)?|screener|scr'), 'Screener'],
  [word('dvd[ .-]?rip'), 'DVDRip'],
  [word('dvd(?:[ .-]?[59]|[ .-]?(?:pal|ntsc))?'), 'DVD'],
  [word('hd[ .-]?ts|tele[ .-]?sync|ts[ .-]?rip'), 'TS'],
  [word('TS', ''), 'TS'],
  [word('hd[ .-]?cam|cam[ .-]?rip'), 'CAM'],
  [word('CAM', ''), 'CAM'],
  [word('hd[ .-]?tc|telecine'), 'TC'],
  [word('(?:sat|tv|iptv|dvb|dtv|pdtv|ds)[ .-]?rip|pdtv'), 'TVRip'],
  [word('vhs[ .-]?rip'), 'VHSRip'],
  [word('WEB', ''), 'WEB-DL'],
];
const CODECS: [RegExp, string][] = [
  [word('av1'), 'av1'], [word('hevc|[hx][ .]?265|x265-10bit'), 'hevc'], [word('avc|[hx][ .]?264'), 'h264'],
  [word('vp9'), 'vp9'], [word('xvid|divx'), 'xvid'], [word('mpeg-?2'), 'mpeg2'], [word('vc-?1'), 'vc1'],
];
const AUDIO: [RegExp, string][] = [
  [word('true-?hd'), 'TrueHD'],
  [word('dts(?:[ .:-]?(?:hd|x|es|hdma|ma))*(?:[ .-]?\\d[ .]\\d)?'), 'DTS'],
  [new RegExp(L + '(?:e-?ac-?3|ddpa?(?:[ .-]?\\d[ .]\\d)?|dd\\+|dolby digital plus)', 'i'), 'EAC3'],
  [word('ac-?3|dd[ .-]?[25][ .][01]|dolby digital(?! plus)'), 'AC3'],
  [word('(?:he-?)?aac(?:[ .-]?\\d[ .]\\d)?'), 'AAC'],
  [word('flac(?:[ .-]?\\d[ .]\\d)?'), 'FLAC'], [word('opus'), 'Opus'], [word('mp3'), 'MP3'],
];
const VOICES: [RegExp, string][] = [
  // kinds of translation; "D, P, A" letters are handled separately
  [word('дубл[а-яё]*|дб|dub(?:bed)?'), 'Дубляж'],
  [word('(?:проф[а-яё.]*\\s*)?\\(?многоголос[а-яё]*|mvo|пм'), 'Многоголосый'],
  [word('двухголос[а-яё]*|двуголос[а-яё]*|dvo'), 'Двухголосый'],
  [word('одноголос[а-яё]*|vo'), 'Одноголосый'],
  [word('авторск[а-яё]*|avo'), 'Авторский'],
  [word('любительск[а-яё]*'), 'Любительский'],
  [word('лицензия'), 'Лицензия'],
  [word('укр|ukr|ua|українськ[а-яіїє]*|украинск[а-яё]*|укрдуб|ukrdub'), 'Украинский'],
  [/так\s*треба|цікава\s*ідея|струґачка|стругачка|dniprofilm|дніпрофільм|hurtom|гуртом|толока|toloka|\b1\+1\b|qtv|ictv|новий\s*канал/i, 'Украинский'],
  [/(?:[+|,(\[/]|\b(?:dub|vo|sub)\b)\s*(?:original|orig|оригинал[а-яё]*|ориг)(?![a-zа-яё])/i, 'Оригинал'],
  [/оригинальн[а-яё]*\s+(?:дорожк|озвучк|звук)/i, 'Оригинал'],
  // studios and well-known translators
  [/lost\s*film|лостфильм/i, 'LostFilm'], [/new\s?studio/i, 'NewStudio'], [/hd\s?rezka/i, 'HDRezka'],
  [/кубик\s*(?:в|&|и)\s*кубе|kubik\s*(?:v|&)\s*kube/i, 'Кубик в Кубе'], [/кураж[\s-]*бамбей|kuraj[\s-]*bambey/i, 'Кураж-Бамбей'],
  [/tv\s?shows/i, 'TVShows'], [/red\s*head\s*sound/i, 'Red Head Sound'], [word('RHS', ''), 'Red Head Sound'],
  [/jaskier/i, 'Jaskier'], [/alex\s?film/i, 'AlexFilm'], [/amedia|амедиа/i, 'Amedia'], [/baiba\s?ko/i, 'BaibaKo'],
  [/cold\s?film/i, 'ColdFilm'], [/idea\s?film/i, 'IdeaFilm'], [/кинопоиск|kinopoisk/i, 'Кинопоиск'],
  [/пифагор|pifagor/i, 'Пифагор'], [/невафильм|nevafilm/i, 'Невафильм'], [/мосфильм[\s-]?мастер/i, 'Мосфильм-Мастер'],
  [/sdi\s?media/i, 'SDI Media'], [/ani\s?libria/i, 'AniLibria'], [/ani\s?dub/i, 'AniDUB'], [/studio\s?band/i, 'StudioBand'],
  [/ani\s?media/i, 'AniMedia'], [/shiza/i, 'SHIZA Project'], [/dream\s?cast/i, 'Dream Cast'], [word('JAM', ''), 'JAM'],
  [/viruse\s?project/i, 'ViruseProject'], [/hamster\s?studio/i, 'HamsterStudio'], [/le-?\s?production/i, 'LE-Production'],
  [/good\s?people/i, 'Good People'], [/soft\s?box/i, 'SoftBox'], [/new\s?comers/i, 'NewComers'], [/novamedia/i, 'Novamedia'],
  [/гоблин|пучков/i, 'Гоблин'], [/гаврилов/i, 'Гаврилов'], [/володарск/i, 'Володарский'], [/михал[её]в/i, 'Михалёв'],
  [/живов/i, 'Живов'], [/сербин/i, 'Сербин'], [/itunes/i, 'iTunes'],
];
const LETTERS: Record<string, string> = {
  D: 'Дубляж', Д: 'Дубляж', P: 'Многоголосый', П: 'Многоголосый', P1: 'Одноголосый', P2: 'Двухголосый',
  A: 'Авторский', L: 'Любительский', L1: 'Любительский', L2: 'Любительский', O: 'Оригинал',
};
const ORDINALS = ['перв', 'втор', 'трет', 'четв[её]рт', 'пят', 'шест', 'седьм', 'восьм', 'девят', 'десят'];
const DASH = '\\s*[-–—]\\s*';

function parseSeasons(s: string, out: ReleaseInfo): void {
  const set: Record<number, true> = {};
  const add = (n: number) => { if (n > 0 && n <= 60) set[n] = true; };
  const range = (a: number, b: number) => { if (b >= a && b - a < 60) for (let i = a; i <= b; i++) add(i); else add(a); };
  const eps = (from?: string, to?: string, total?: string) => {
    if (from && out.episodesFrom === undefined) {
      out.episodesFrom = +from; out.episodesTo = to && +to >= +from ? +to : +from;
    }
    if (total && out.episodesTotal === undefined && +total > 0) out.episodesTotal = +total;
  };
  let m: RegExpExecArray | null;
  const each = (re: RegExp, f: (m: RegExpExecArray) => void) => { re.lastIndex = 0; while ((m = re.exec(s))) { f(m); if (!m[0]) re.lastIndex++; } };

  // S01E01-S02E10, S02E05, S01E01-E08 из 10
  each(new RegExp(L + 'S(\\d{1,2})[ .]?EP?(\\d{1,4})' + DASH + 'S(\\d{1,2})[ .]?EP?(\\d{1,4})', 'gi'), (x) => {
    if (x[1] === x[3]) { add(+x[1]); eps(x[2], x[4]); } else range(+x[1], +x[3]);
  });
  const multi = Object.keys(set).length > 1;
  each(new RegExp(L + 'S(\\d{1,2})[ .]?EP?(\\d{1,4})(?:(?:' + DASH + '|[ .]?(?=EP?\\d))EP?(\\d{1,4})|[-–—](\\d{1,4}))?' + R
    + '(?:[ .]*(?:из|of|/)[ .]*(\\d{1,4}))?', 'gi'), (x) => { add(+x[1]); if (!multi) eps(x[2], x[3] || x[4], x[5]); });
  // S01-S03, S01-03
  each(new RegExp(L + 'S(\\d{1,2})(?:' + DASH + 'S|[-–—])(\\d{1,2})' + R, 'gi'), (x) => range(+x[1], +x[2]));
  each(new RegExp(L + 'S(\\d{1,2})' + R, 'gi'), (x) => add(+x[1]));
  // 1x05
  each(new RegExp(L + '(\\d{1,2})[xх](\\d{2,3})(?:[-–—](?:\\d{1,2}[xх])?(\\d{2,3}))?' + R, 'gi'), (x) => { if (+x[1] <= 30) { add(+x[1]); eps(x[2], x[3]); } });

  // Сезоны: 1-5 / Сезон 2 / Seasons 1, 2, 3 / Season 1 to 3
  const list = '(\\d{1,2}(?:(?:' + DASH + '|\\s*[,&+]\\s*|\\s+(?:to|thru|through|по|и|and)\\s+)\\d{1,2}(?!\\d))*)(?!\\d|\\s*[-–—]\\s*\\d+\\s*(?:сери|эпизод)|[-–—]?(?:й|ой|ая|я)?\\s*(?:сери|эпизод))';
  const spread = (t: string) => t.split(/[,&+]|\s(?:и|and)\s/).forEach((part) => {
    const n = part.match(/\d+/g) || [];
    if (n.length > 1) range(+n[0]!, +n[n.length - 1]!); else if (n.length) add(+n[0]!);
  });
  each(new RegExp(L + '(?:сезон[а-яё]*|seasons?|temporada|staffel)\\s*[:№#.]?\\s*' + list, 'gi'), (x) => spread(x[1]));
  // 2 сезон / 1-5 сезоны / 2-й сезон / 2nd season
  if (!Object.keys(set).length) {
    each(new RegExp(L + '(\\d{1,2}(?:(?:' + DASH + '|\\s*,\\s*)\\d{1,2})*)(?:[-–—]?(?:й|ый|ой|ий)|st|nd|rd|th)?\\s*(?:сезон[а-яё]*|seasons?)' + R, 'gi'), (x) => spread(x[1]));
  }
  if (!Object.keys(set).length) {
    ORDINALS.forEach((o, i) => { if (new RegExp(L + o + '(?:ый|ой|ий|ого|ья|ая)\\s+сезон', 'i').test(s)) add(i + 1); });
  }

  // Серии: 1-8 из 10 / Серия 5 / Episodes 1-8 of 10
  const of = '(?:\\s*(?:\\(|\\[)?\\s*(?:из|of|/)\\s*(\\d{1,4}|\\?+|x+|х+))?';
  const total = (t?: string) => (t && /^\d+$/.test(t) ? t : undefined);
  each(new RegExp(L + '(?:сери[ияй]|эпизод[а-яё]*|episodes?|ep)\\s*[:№#.]?\\s*(\\d{1,4})(?:' + DASH + '(\\d{1,4}))?' + R + of, 'gi'), (x) => eps(x[1], x[2], total(x[3])));
  each(new RegExp(L + '(\\d{1,4})' + DASH + '(\\d{1,4})\\s*(?:сери[ияй]|эпизод[а-яё]*|episodes?|eps?)' + R + of, 'gi'), (x) => eps(x[1], x[2], total(x[3])));
  each(new RegExp(L + '(\\d{1,4})' + DASH + '(\\d{1,4})\\s*(?:из|of)\\s*(\\d{1,4})' + R, 'gi'), (x) => eps(x[1], x[2], x[3]));
  if (out.episodesFrom === undefined) {
    each(new RegExp(L + '(\\d{1,4})[-–—]?(?:я|ая)?\\s*сери(?:я|и)' + R + of, 'gi'), (x) => eps(x[1], undefined, total(x[2])));
    each(new RegExp(L + '(\\d{1,4})\\s*(?:сери[йя]\\s*)?(?:из|of)\\s*(\\d{1,4})' + R, 'gi'), (x) => { if (+x[1] <= +x[2]) eps('1', x[1], x[2]); });
    each(new RegExp(L + 'EP?(\\d{2,4})(?:[-–—]EP?(\\d{2,4})|[-–—](\\d{2,4}))?' + R, 'gi'), (x) => eps(x[1], x[2] || x[3]));
  }
  if (out.episodesTotal === undefined && out.episodesFrom === undefined) {
    each(new RegExp(L + '(\\d{1,4})\\s*(?:серий|эпизодов|episodes)' + R, 'gi'), (x) => eps('1', x[1], x[1]));
  }
  out.seasons = Object.keys(set).map(Number).sort((a, b) => a - b);
}

function parseYear(s: string): number | undefined {
  const max = new Date().getFullYear() + 1;
  const good = (y: number) => y >= 1888 && y <= max;
  const br = /[([]\s*((?:18|19|20)\d\d)(?!\d|[pрi])/g;
  let m: RegExpExecArray | null;
  while ((m = br.exec(s))) if (good(+m[1])) return +m[1];
  const plain = /(^|[^0-9a-zа-яё])((?:18|19|20)\d\d)(?![0-9a-zа-яё])/gi;
  let last: number | undefined;
  while ((m = plain.exec(s))) {
    // a number that opens the title ("1917", "2012") is a name, not a year
    if (m.index > 0 && good(+m[2])) last = +m[2];
    plain.lastIndex = m.index + m[1].length + 4;
  }
  return last;
}

export function parseRelease(title: string): ReleaseInfo {
  const s = (title || '').replace(/_/g, ' ')
    .replace(/(^|[^a-zа-яё0-9])[сc](\d{1,2})[еe](\d{1,3})(?!\d)/gi, '$1S$2E$3'); // Cyrillic С01Е05
  const out: ReleaseInfo = { voices: [], subtitles: false, seasons: [] };

  const q = /(?:^|[^0-9])(2160|1440|1080|720|576|540|480|360)\s?[pрi](?![a-zа-яё])/i.exec(s)
    || /\d{3,4}\s?[xх*]\s?(2160|1440|1080|720|576|540|480|360)(?!\d)/i.exec(s)
    || /(?:rip|remux|dl|ray|tv)[ .,-]+(2160|1080|720)(?!\d)/i.exec(s);
  if (q) { const n = +q[1]; out.quality = n >= 2160 ? '2160p' : n >= 1080 ? '1080p' : n >= 720 ? '720p' : '480p'; }
  else if (word('4k|uhd|ultra ?hd').test(s)) out.quality = '2160p';
  else if (word('full ?hd|fhd').test(s)) out.quality = '1080p';

  for (const [re, name] of SOURCES) if (re.test(s)) { out.source = name; break; }
  if (!out.quality && (out.source === 'DVDRip' || out.source === 'DVD' || out.source === 'DVDRemux')) out.quality = '480p';
  for (const [re, name] of CODECS) if (re.test(s)) { out.codec = name; break; }

  const hdr: string[] = [];
  if (word('dolby[ .]?vision|dovi').test(s) || word('DV', '').test(s)) hdr.push('DV');
  if (new RegExp(L + 'hdr10(?:\\+|plus|p(?![a-z]))', 'i').test(s)) hdr.push('HDR10+');
  else if (word('hdr(?:[ -]?10)?').test(s)) hdr.push('HDR10');
  if (word('hlg').test(s)) hdr.push('HLG');
  if (hdr.length) out.hdr = hdr.join(', ');

  const audio = AUDIO.filter(([re]) => re.test(s)).map(([, n]) => n);
  if (audio.length) out.audio = audio.join(', ');

  const voice = (v: string) => { if (out.voices.indexOf(v) < 0) out.voices.push(v); };
  VOICES.forEach(([re, name]) => { if (re.test(s)) voice(name); });
  // "... BDRip 1080p | D, P2, A" as used on Russian trackers
  s.split('|').slice(1).forEach((seg) => {
    const parts = seg.trim().split(/\s*[,+]\s*|\s+/);
    if (parts.length && parts.every((p) => LETTERS[p] !== undefined || /^(?:\d+x)?(?:sub|subs|eng|rus)$/i.test(p))) parts.forEach((p) => { if (LETTERS[p]) voice(LETTERS[p]); });
  });

  out.subtitles = !/без\s+субтитр/i.test(s) && (/субтитр/i.test(s) || word('(?:\\d+x)?subs?|subbed|multi[ .-]?subs?|esubs?|саб[а-яё]*|vost(?:fr)?|srt').test(s));
  parseSeasons(s, out);
  const y = parseYear(s);
  if (y) out.year = y;
  return out;
}

const VIDEO = /\.(?:mkv|mp4|m4v|avi|mov|wmv|ts|m2ts|mts|webm|mpg|mpeg|m2v|vob|flv|ogv|3gp|divx|rmvb|iso|asf)$/i;
export function isVideo(path: string): boolean { return VIDEO.test(path); }
export function isSample(path: string, size: number): boolean {
  return size < 300 * 1048576 && /(?:^|[\\/ ._\-([])(?:sample|сэмпл|семпл)(?:[\\/ ._\-)\]]|$)/i.test(path);
}

/** Season and episode from a path inside a torrent. */
export function parseEpisode(path: string, fallbackSeason?: number): { season?: number; episode?: number } {
  const parts = path.replace(/\\/g, '/').split('/');
  const file = (parts.pop() || '').replace(/\.[a-z0-9]{2,5}$/i, '');
  const dirs = parts.reverse();
  const dirSeason = (): number | undefined => {
    for (const d of dirs) { const i = parseRelease(d); if (i.seasons.length === 1) return i.seasons[0]; }
    return undefined;
  };
  const info = parseRelease(file);
  let season: number | undefined = info.seasons.length === 1 ? info.seasons[0] : undefined;
  let episode = info.episodesFrom;
  if (episode === undefined) {
    const clean = file
      .replace(/\[[0-9a-f]{8}\]/gi, ' ')
      .replace(/(?:480|576|720|1080|2160)[pрi]|\d{3,4}[xх]\d{3,4}|[hx][ .]?26[45]|\d+\s?bits?|(?:5|7|2)[ .][01](?!\d)|(?:19|20)\d\d|hdr10\+?|ac-?3|mp[34]/gi, ' ');
    const m = /^\s*(\d{1,3})(?:\s*[-–—._)\]]|\s|$)/.exec(clean) // "05. Название", "05"
      || /\s[-–—]\s*(\d{1,3})(?:v\d)?(?:\s|[[(.]|$)/.exec(clean) // "Title - 05 [..."
      || /\[(\d{1,3})(?:v\d)?\]/.exec(clean) // "[05]"
      || /(?:^|[ ._])(\d{2,3})(?:[ ._]*(?:$|[[(]))/.exec(clean); // "Title.05"
    if (m) episode = +m[1];
  }
  if (season === undefined) season = dirSeason();
  if (episode === undefined) return season === undefined ? {} : { season };
  if (season === undefined) season = fallbackSeason;
  return season === undefined ? { episode } : { season, episode };
}
