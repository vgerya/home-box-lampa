// Pure player logic: time texts, end time, seek acceleration, digit keys, premature end. No DOM here, so it is unit tested.

const two = (n: number) => (n < 10 ? '0' : '') + n;

/** 0:05, 12:34, 1:02:03 */
export function clock(s: number): string {
  s = Math.max(0, Math.floor(s || 0));
  const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60;
  return (h ? h + ':' + two(m) : '' + m) + ':' + two(s % 60);
}

/** Wall-clock HH:MM in the device's time zone. */
export function hhmm(t: number | Date): string {
  const d = typeof t === 'number' ? new Date(t) : t;
  return two(d.getHours()) + ':' + two(d.getMinutes());
}

/** Seconds of real time left: playing at 2× halves the wait. */
export function realLeft(pos: number, dur: number, rate = 1): number {
  if (!(dur > 0)) return 0;
  const r = rate > 0 ? rate : 1;
  return Math.max(0, dur - Math.max(0, pos || 0)) / r;
}

/** When the item ends if watched from `pos` without stopping. Pausing just moves `now` on, so the time follows. */
export function endsAt(pos: number, dur: number, rate: number, now: number): number {
  return now + Math.round(realLeft(pos, dur, rate) * 1000);
}

/** "42 мин", "1 ч 05 мин", "меньше минуты". Rounded up so "0 мин" never shows while something is left. */
export function minutesText(sec: number): string {
  if (sec < 60) return 'меньше минуты';
  const m = Math.ceil(sec / 60), h = Math.floor(m / 60);
  return h ? h + ' ч ' + two(m % 60) + ' мин' : m + ' мин';
}

/** "Осталось 42 мин · закончится в 23:15"; empty for live streams or unknown length. */
export function endLine(pos: number, dur: number, rate: number, now: number): string {
  if (!(dur > 0)) return '';
  const left = realLeft(pos, dur, rate);
  if (left < 1) return 'Конец';
  return 'Осталось ' + minutesText(left) + ' · закончится в ' + hhmm(endsAt(pos, dur, rate, now));
}

/**
 * Step of one arrow press while the key is held: the longer, the bigger.
 * Based on time held, not on repeats, because remotes repeat at very different rates.
 */
export function seekStep(heldMs: number, base = 10): number {
  if (heldMs < 700) return base;
  if (heldMs < 1600) return Math.max(base, 20);
  if (heldMs < 3000) return Math.max(base, 30);
  if (heldMs < 5000) return Math.max(base, 60);
  if (heldMs < 8000) return Math.max(base, 120);
  return Math.max(base, 300);
}

/** Two presses this close together count as one hold (some TV remotes send keyup between repeats). */
export const HOLD_GAP_MS = 400;

/** Holds the moment a run of presses in one direction began. */
export function holdTracker(gap = HOLD_GAP_MS) {
  let since = 0, last = 0, dir = 0;
  return {
    /** Returns how long the key has been held, in ms. */
    press(d: number, now: number): number {
      if (d !== dir || now - last > gap) { since = now; dir = d; }
      last = now;
      return now - since;
    },
    reset() { since = last = 0; dir = 0; },
  };
}

/** Target of a seek, kept inside the file and a few seconds away from its very end. */
export function clampSeek(t: number, dur: number): number {
  if (!(dur > 0)) return Math.max(0, t);
  return Math.max(0, Math.min(Math.max(0, dur - 3), t));
}

/** Digit keys: 0-9 on the top row, numpad and TV remotes. Returns -1 for any other key. */
export function digitOf(keyCode: number, key?: string): number {
  if (keyCode >= 48 && keyCode <= 57) return keyCode - 48;
  if (keyCode >= 96 && keyCode <= 105) return keyCode - 96;
  if (key && key.length === 1 && key >= '0' && key <= '9') return key.charCodeAt(0) - 48;
  return -1;
}

/** 0 → start, 5 → middle, 9 → 90 %. */
export function digitTarget(digit: number, dur: number): number {
  if (!(dur > 0) || digit < 0 || digit > 9) return -1;
  return clampSeek((dur * digit) / 10, dur);
}

/**
 * A torrent stream that breaks often looks like the end of the file. Anything that stops more than
 * a minute (and 3 %) before the real end is treated as an error so the place is not marked watched.
 */
export function prematureEnd(pos: number, dur: number): boolean {
  if (!(dur > 0) || !(pos > 0)) return false;
  const left = dur - pos;
  return left > 60 && left > dur * 0.03;
}

