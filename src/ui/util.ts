import type { Card, Details, HistoryEntry, MediaRef, ReleaseInfo, TorrFile, TorrentResult } from '../core/types';

export const cx = (...a: (string | false | null | undefined)[]) => a.filter(Boolean).join(' ');
export const refKey = (r: MediaRef) => r.type + ':' + r.id;
export const sameRef = (a: MediaRef, b: MediaRef) => a.type === b.type && a.id === b.id;

export function plural(n: number, one: string, few: string, many: string): string {
  const a = Math.abs(n) % 100, b = a % 10;
  return n + ' ' + (a > 10 && a < 20 ? many : b === 1 ? one : b > 1 && b < 5 ? few : many);
}
const num = (n: number, d: number) => n.toFixed(d).replace('.', ',');
export function size(b: number): string {
  if (!b || b < 0) return '0 МБ';
  const g = b / 1073741824;
  if (g >= 1000) return num(g / 1024, 1) + ' ТБ';
  if (g >= 1) return num(g, g >= 100 ? 0 : 1) + ' ГБ';
  return Math.max(1, Math.round(b / 1048576)) + ' МБ';
}
export function speed(b: number): string {
  if (!b || b < 1024) return '0 КБ/с';
  const m = b / 1048576;
  return m >= 1 ? num(m, m >= 100 ? 0 : 1) + ' МБ/с' : Math.round(b / 1024) + ' КБ/с';
}
export function clock(s: number): string {
  s = Math.max(0, Math.floor(s));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
  const p = (n: number) => (n < 10 ? '0' : '') + n;
  return h ? h + ':' + p(m) + ':' + p(x) : m + ':' + p(x);
}
export function mins(m?: number): string {
  if (!m) return '';
  const h = Math.floor(m / 60), r = m % 60;
  return (h ? h + ' ч ' : '') + (r || !h ? r + ' мин' : '');
}
export function left(e: HistoryEntry): string {
  return 'осталось ' + mins(Math.max(1, Math.round((e.duration - e.position) / 60)));
}
export function eta(s?: number): string {
  if (!s || s <= 0 || s > 8640000) return '';
  if (s < 60) return 'меньше минуты';
  const m = Math.round(s / 60);
  if (m < 60) return m + ' мин';
  const h = Math.floor(m / 60);
  return h < 48 ? h + ' ч ' + (m % 60) + ' мин' : Math.round(h / 24) + ' дн.';
}
const MON = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
export function date(s?: string | number): string {
  if (!s) return '';
  const d = new Date(s);
  if (isNaN(+d)) return '';
  const y = d.getFullYear();
  return d.getDate() + ' ' + MON[d.getMonth()] + (y === new Date().getFullYear() ? '' : ' ' + y);
}
export function ago(t: number): string {
  const m = Math.floor((Date.now() - t) / 60000);
  if (m < 1) return 'только что';
  if (m < 60) return plural(m, 'минуту', 'минуты', 'минут') + ' назад';
  if (m < 1440) return plural(Math.floor(m / 60), 'час', 'часа', 'часов') + ' назад';
  if (m < 2880) return 'вчера';
  return date(t);
}
export const score = (n?: number) => (n ? num(n, 1) : '');
export const pct = (e?: { position: number; duration: number }) => (e && e.duration ? Math.min(1, e.position / e.duration) : 0);
export const watched = (e?: { position: number; duration: number }) => pct(e) >= 0.92;

export const errText = (e: unknown): string => {
  const m = e && typeof e === 'object' && 'message' in e ? String((e as Error).message) : String(e || '');
  return m || 'Неизвестная ошибка';
};
export const isAbort = (e: unknown) => !!e && (e as Error).name === 'AbortError';

const VIDEO = /\.(mkv|mp4|avi|m4v|mov|ts|m2ts|webm|wmv|mpg|mpeg|vob|flv|ogv|3gp)$/i;
export function videos(files: TorrFile[]): TorrFile[] {
  const v = files.filter((f) => VIDEO.test(f.path || f.name) && !/(^|[\\/\s._-])sample([\\/\s._-]|$)/i.test(f.path || f.name));
  return v.sort((a, b) => (a.season || 0) - (b.season || 0) || (a.episode || 0) - (b.episode || 0) || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

/** «Сезон 2, серии 1–8 из 10» */
export function seasonText(i: ReleaseInfo): string {
  const s = i.seasons || [];
  let out = '';
  if (s.length === 1) out = 'Сезон ' + s[0];
  else if (s.length > 1) {
    const run = s[s.length - 1] - s[0] === s.length - 1;
    out = 'Сезоны ' + (run ? s[0] + '–' + s[s.length - 1] : s.join(', '));
  }
  if (i.episodesFrom != null || i.episodesTo != null) {
    const a = i.episodesFrom != null ? i.episodesFrom : 1, b = i.episodesTo != null ? i.episodesTo : a;
    const e = a === b ? 'серия ' + a : 'серии ' + a + '–' + b;
    out += (out ? ' · ' : '') + e + (i.episodesTotal ? ' из ' + i.episodesTotal : '');
  } else if (i.episodesTotal) out += (out ? ' · ' : '') + plural(i.episodesTotal, 'серия', 'серии', 'серий');
  return out ? out[0].toUpperCase() + out.slice(1) : '';
}
export function hasEpisode(i: ReleaseInfo, season?: number, ep?: number): boolean {
  if (season != null && i.seasons.length && i.seasons.indexOf(season) < 0) return false;
  if (ep != null && i.seasons.length === 1 && i.episodesTo != null) return ep >= (i.episodesFrom || 1) && ep <= i.episodesTo;
  return true;
}
/** Things a 2019 Samsung cannot decode. Soft hint only. */
export function tvWarnings(i: ReleaseInfo): string[] {
  const out: string[] = [], a = (i.audio || '').toUpperCase(), h = (i.hdr || '').toUpperCase();
  if (/DTS/.test(a)) out.push('DTS');
  if (/TRUEHD/.test(a)) out.push('TrueHD');
  if (/\bDV\b|DOLBY ?VISION/.test(h)) out.push('Dolby Vision');
  if (/av1/i.test(i.codec || '')) out.push('AV1');
  return out;
}
export const Q_LABEL: Record<string, string> = { '2160p': '4K', '1080p': '1080p', '720p': '720p', '480p': '480p' };
export function prefers(t: TorrentResult, quality: string, voice: string): boolean {
  if (!quality && !voice) return false;
  const v = voice.trim().toLowerCase();
  return (!quality || t.info.quality === quality) && (!v || t.info.voices.some((x) => x.toLowerCase().indexOf(v) >= 0));
}
export const cardOf = (d: Details | Card): Card => ({
  type: d.type, id: d.id, title: d.title, originalTitle: d.originalTitle, year: d.year, poster: d.poster, backdrop: d.backdrop,
  overview: d.overview, rating: d.rating, imdbId: d.imdbId,
});
export const lsGet = (k: string): string | null => { try { return localStorage.getItem(k); } catch { return null; } };
export const lsSet = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* storage unavailable */ } };
