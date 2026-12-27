import { describe, expect, it } from 'vitest';
import { clampSeek, clock, digitOf, digitTarget, endLine, endsAt, hhmm, holdTracker, minutesText, prematureEnd, realLeft, seekStep } from '../../src/platform/player/timing';

const at = (h: number, m: number) => new Date(2026, 0, 1, h, m, 0, 0).getTime();

describe('clock and wall time', () => {
  it('formats positions', () => {
    expect(clock(0)).toBe('0:00');
    expect(clock(5.9)).toBe('0:05');
    expect(clock(754)).toBe('12:34');
    expect(clock(3723)).toBe('1:02:03');
    expect(clock(-4)).toBe('0:00');
    expect(clock(NaN)).toBe('0:00');
  });
  it('formats HH:MM', () => {
    expect(hhmm(at(9, 5))).toBe('09:05');
    expect(hhmm(new Date(2026, 0, 1, 23, 59))).toBe('23:59');
  });
});

describe('time left and end time', () => {
  it('counts real time, so speed matters', () => {
    expect(realLeft(600, 3000, 1)).toBe(2400);
    expect(realLeft(600, 3000, 2)).toBe(1200);
    expect(realLeft(600, 3000, 0)).toBe(2400); // a bad rate falls back to 1×
    expect(realLeft(4000, 3000, 1)).toBe(0);
    expect(realLeft(10, 0, 1)).toBe(0);
  });
  it('ends at now + left', () => {
    expect(endsAt(0, 42 * 60, 1, at(22, 33))).toBe(at(23, 15));
    expect(endsAt(0, 84 * 60, 2, at(22, 33))).toBe(at(23, 15));
  });
  it('writes minutes rounded up', () => {
    expect(minutesText(30)).toBe('меньше минуты');
    expect(minutesText(60)).toBe('1 мин');
    expect(minutesText(61)).toBe('2 мин');
    expect(minutesText(42 * 60)).toBe('42 мин');
    expect(minutesText(65 * 60)).toBe('1 ч 05 мин');
    expect(minutesText(2 * 3600)).toBe('2 ч 00 мин');
  });
  it('builds the line from the example', () => {
    expect(endLine(0, 42 * 60, 1, at(22, 33))).toBe('Осталось 42 мин · закончится в 23:15');
  });
  it('recalculates after a seek, a pause and a speed change', () => {
    const d = 7200;
    expect(endLine(3600, d, 1, at(20, 0))).toBe('Осталось 1 ч 00 мин · закончится в 21:00');
    expect(endLine(5400, d, 1, at(20, 0))).toBe('Осталось 30 мин · закончится в 20:30'); // seek forward
    expect(endLine(3600, d, 1, at(20, 10))).toBe('Осталось 1 ч 00 мин · закончится в 21:10'); // paused 10 minutes
    expect(endLine(3600, d, 1.5, at(20, 0))).toBe('Осталось 40 мин · закончится в 20:40'); // 1.5×
  });
  it('crosses midnight and handles the very end and unknown length', () => {
    expect(endLine(0, 3600, 1, at(23, 30))).toBe('Осталось 1 ч 00 мин · закончится в 00:30');
    expect(endLine(3599.5, 3600, 1, at(20, 0))).toBe('Конец');
    expect(endLine(10, 0, 1, at(20, 0))).toBe('');
  });
});

describe('fast seek', () => {
  it('grows the step while the key is held', () => {
    expect(seekStep(0)).toBe(10);
    expect(seekStep(699)).toBe(10);
    expect(seekStep(1000)).toBe(20);
    expect(seekStep(2000)).toBe(30);
    expect(seekStep(4000)).toBe(60);
    expect(seekStep(6000)).toBe(120);
    expect(seekStep(20000)).toBe(300);
    expect(seekStep(0, 30)).toBe(30);
    expect(seekStep(1000, 30)).toBe(30);
  });
  it('steps never shrink while held', () => {
    let prev = 0;
    for (let t = 0; t < 12000; t += 100) { const s = seekStep(t); expect(s).toBeGreaterThanOrEqual(prev); prev = s; }
  });
  it('tracks a hold across repeats and keyups, resets on pause or direction change', () => {
    const h = holdTracker(400);
    expect(h.press(1, 1000)).toBe(0);
    expect(h.press(1, 1100)).toBe(100);
    expect(h.press(1, 1450)).toBe(450); // a keyup between repeats does not break the hold
    expect(h.press(1, 2000)).toBe(0); // let go for longer than the gap
    expect(h.press(-1, 2100)).toBe(0); // other direction
    expect(h.press(-1, 2300)).toBe(200);
    h.reset();
    expect(h.press(-1, 2350)).toBe(0);
  });
  it('holding for 3 s covers far more than 10 s steps would', () => {
    const h = holdTracker(); let pos = 0;
    for (let t = 0; t <= 3000; t += 50) pos += seekStep(h.press(1, t));
    expect(pos).toBeGreaterThan(61 * 10 * 1.5);
  });
  it('keeps the target inside the file', () => {
    expect(clampSeek(-5, 100)).toBe(0);
    expect(clampSeek(50, 100)).toBe(50);
    expect(clampSeek(500, 100)).toBe(97);
    expect(clampSeek(500, 0)).toBe(500);
  });
});

describe('digit keys', () => {
  it('reads top row, numpad and key names', () => {
    expect(digitOf(48)).toBe(0);
    expect(digitOf(53)).toBe(5);
    expect(digitOf(57)).toBe(9);
    expect(digitOf(96)).toBe(0);
    expect(digitOf(101)).toBe(5);
    expect(digitOf(105)).toBe(9);
    expect(digitOf(0, '7')).toBe(7);
    expect(digitOf(37)).toBe(-1);
    expect(digitOf(13, 'Enter')).toBe(-1);
  });
  it('maps 0..9 to 0..90 %', () => {
    expect(digitTarget(0, 6000)).toBe(0);
    expect(digitTarget(5, 6000)).toBe(3000);
    expect(digitTarget(9, 6000)).toBe(5400);
    expect(digitTarget(1, 0)).toBe(-1);
    expect(digitTarget(10, 6000)).toBe(-1);
  });
});

describe('premature end', () => {
  it('tells a broken stream from the real end', () => {
    expect(prematureEnd(1200, 6000)).toBe(true);
    expect(prematureEnd(5990, 6000)).toBe(false);
    expect(prematureEnd(5900, 6000)).toBe(false); // credits: within 3 % of a long film
    expect(prematureEnd(100, 200)).toBe(true);
    expect(prematureEnd(150, 200)).toBe(false); // less than a minute left
    expect(prematureEnd(0, 6000)).toBe(false); // nothing known
    expect(prematureEnd(1200, 0)).toBe(false);
  });
});
