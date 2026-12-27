import type { PlayItem } from '../../core/types';

export interface Track { id: string; label: string; active: boolean }
export interface Tracks { audio: Track[]; text: Track[] /* without an "off" entry */ }
/** Everything the shared overlay needs. Times are in seconds. */
export interface EngineEvents {
  ready(): void; // duration and tracks are known
  tracks(): void; // the track list changed later
  playing(on: boolean): void;
  buffering(percent: number | null): void; // null = finished; -1 = unknown amount
  ended(): void;
  error(message: string, unsupported?: boolean): void;
  subtitle(text: string, ms: number): void;
}
export interface Engine {
  open(item: PlayItem, ev: EngineEvents): void;
  play(): void; pause(): void;
  seek(to: number): void;
  position(): number; duration(): number;
  /** seconds buffered ahead as an absolute position, when known */
  buffered?(): number;
  tracks(): Tracks;
  selectAudio(id: string): void; selectText(id: string | null): void;
  aspects(): { id: string; label: string }[]; setAspect(id: string): void;
  speeds?(): number[]; setSpeed?(v: number): void;
  volume?(v?: number): number; mute?(v?: boolean): boolean;
  fullscreen?(): void;
  close(): void; // stop the current item
  destroy(): void;
}
const LANG: Record<string, string> = { ru: 'Русский', rus: 'Русский', en: 'Английский', eng: 'Английский', uk: 'Украинский', ukr: 'Украинский', be: 'Белорусский', bel: 'Белорусский', kk: 'Казахский', kaz: 'Казахский', de: 'Немецкий', ger: 'Немецкий', deu: 'Немецкий', fr: 'Французский', fre: 'Французский', fra: 'Французский', es: 'Испанский', spa: 'Испанский', it: 'Итальянский', ita: 'Итальянский', ja: 'Японский', jpn: 'Японский', ko: 'Корейский', kor: 'Корейский', zh: 'Китайский', chi: 'Китайский', zho: 'Китайский', tr: 'Турецкий', tur: 'Турецкий', pl: 'Польский', pol: 'Польский' };
export function langName(code?: string): string {
  const c = String(code || '').trim().toLowerCase();
  if (!c || c === 'und' || c === 'unknown') return '';
  return LANG[c] || LANG[c.split(/[-_]/)[0]] || c;
}
/** Subtitle payloads arrive as SRT/ASS fragments; the overlay prints plain text only. */
export function cleanSub(s: string): string {
  return String(s || '').replace(/\{\\[^}]*\}/g, '').replace(/<br\s*\/?>/gi, '\n').replace(/\\N/gi, '\n').replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&').trim();
}
