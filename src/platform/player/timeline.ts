import type { Chapter } from '../../core/types';

// Pure maths of the player timeline: parts, hold-to-seek, remaining and end time. Mirrored for Android in Timeline.java.
export interface Part { title: string; start: number }
export interface Parts { real: boolean; list: Part[] }

/** Real chapters when the file has at least two usable ones, otherwise ten equal parts. */
export function makeParts(chapters: Chapter[] | null | undefined, duration: number): Parts {
  if (!(duration > 0)) return { real: false, list: [] };
  const seen: Chapter[] = [];
  (chapters || []).filter((c) => c && c.start >= 0 && c.start < duration - 1).slice().sort((a, b) => a.start - b.start)
    .forEach((c) => { if (!seen.length || c.start - seen[seen.length - 1].start >= 1) seen.push(c); });
  if (seen.length > 1) return { real: true, list: seen.map((c, i) => ({ start: c.start, title: (c.title || '').trim() || 'Глава ' + (i + 1) })) };
  const list: Part[] = [];
  for (let i = 0; i < 10; i++) list.push({ start: (duration * i) / 10, title: 'Часть ' + (i + 1) + ' из 10' });
  return { real: false, list };
}
export function partAt(list: Part[], pos: number): number {
  let n = 0;
  for (let i = 0; i < list.length; i++) if (list[i].start <= pos + 0.05) n = i;
  return n;
}
/** Index of the part to jump to, or -1 when there is no next one. Back first returns to the start of the current part. */
export function stepPart(list: Part[], pos: number, dir: number, grace: number): number {
  if (!list.length) return -1;
  const i = partAt(list, pos);
  if (dir > 0) return i + 1 < list.length ? i + 1 : -1;
  return pos - list[i].start > grace ? i : Math.max(0, i - 1);
}
/** Players land on the key frame before the target. Without this, "next part" would return to the same mark. */
export const settle = (pos: number, target: number) => (target >= 0 && pos < target && target - pos < 15 ? target : pos);

/** Seconds to move for one repeat of a held key: speed grows with time, not with the key repeat rate of a device. */
export function holdStep(heldMs: number, sinceMs: number, duration: number): number {
  const rate = heldMs < 1000 ? 60 : heldMs < 2500 ? 120 : heldMs < 4500 ? 240 : 480;
  return Math.min(rate, Math.max(20, duration / 12)) * (Math.max(30, Math.min(300, sinceMs)) / 1000);
}
export const digitTarget = (digit: number, duration: number) => (duration * digit) / 10;

export function leftText(seconds: number): string {
  if (seconds < 60) return 'меньше минуты';
  const m = Math.ceil(seconds / 60 - 0.01);
  return m < 60 ? m + ' мин' : Math.floor(m / 60) + ' ч' + (m % 60 ? ' ' + (m % 60) + ' мин' : '');
}
/** Moment the film ends if it plays on from now; while paused it moves along with the clock. */
export const endsAt = (now: number, pos: number, duration: number, speed: number) => new Date(now + (Math.max(0, duration - pos) / (speed || 1)) * 1000);
export const wallClock = (d: Date, locale?: string) => d.toLocaleTimeString(locale || [], { hour: '2-digit', minute: '2-digit' });
export function remainText(now: number, pos: number, duration: number, speed: number, locale?: string): string {
  if (!(duration > 0)) return '';
  return 'Осталось ' + leftText((duration - pos) / (speed || 1)) + ' · закончится в ' + wallClock(endsAt(now, pos, duration, speed), locale);
}
