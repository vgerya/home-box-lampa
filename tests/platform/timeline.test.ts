import { describe, expect, it } from 'vitest';
import { digitTarget, endsAt, holdStep, leftText, makeParts, partAt, remainText, settle, stepPart } from '../../src/platform/player/timeline';

describe('parts', () => {
  it('uses real chapters, sorted and cleaned', () => {
    const p = makeParts([{ start: 600, title: 'Б' }, { start: 0, title: ' А ' }, { start: 600.4, title: 'дубль' }, { start: 9000 }, { start: 900 }], 3600);
    expect(p).toEqual({ real: true, list: [{ start: 0, title: 'А' }, { start: 600, title: 'Б' }, { start: 900, title: 'Глава 3' }] });
  });
  it('falls back to ten equal parts', () => {
    for (const c of [null, [], [{ start: 0, title: 'x' }]]) {
      const p = makeParts(c, 1000);
      expect(p.real).toBe(false); expect(p.list.map((x) => x.start)).toEqual([0, 100, 200, 300, 400, 500, 600, 700, 800, 900]); expect(p.list[2].title).toBe('Часть 3 из 10');
    }
    expect(makeParts(null, 0).list).toEqual([]);
  });
  const l = makeParts(null, 1000).list;
  it('steps forward and back', () => {
    expect(partAt(l, 250)).toBe(2);
    expect(stepPart(l, 250, 1, 3)).toBe(3);
    expect(stepPart(l, 950, 1, 3)).toBe(-1);
    expect(stepPart(l, 250, -1, 3)).toBe(2); // to the start of this part first
    expect(stepPart(l, 202, -1, 3)).toBe(1);
    expect(stepPart(l, 1, -1, 3)).toBe(0);
  });
  it('is not trapped by a key frame before the mark', () => {
    expect(stepPart(l, settle(294, 300), 1, 3)).toBe(4);
    expect(stepPart(l, settle(294, 300), -1, 3)).toBe(2);
    expect(settle(280, 300)).toBe(280); expect(settle(305, 300)).toBe(305); expect(settle(5, -1)).toBe(5);
  });
});
describe('seeking', () => {
  const held = (ms: number, every: number, d: number) => { let sum = 0; for (let t = every; t <= ms; t += every) sum += holdStep(t, every, d); return sum; };
  it('accelerates with time, whatever the key repeat rate', () => {
    expect(holdStep(5000, 100, 7200)).toBeGreaterThan(holdStep(500, 100, 7200) * 4);
    const slow = held(4000, 200, 7200), fast = held(4000, 40, 7200);
    expect(Math.abs(slow - fast) / slow).toBeLessThan(0.1);
  });
  it('stays controllable in short videos', () => expect(holdStep(9000, 100, 300)).toBeCloseTo(2.5));
  it('digits', () => { expect(digitTarget(0, 5000)).toBe(0); expect(digitTarget(9, 5000)).toBe(4500); });
});
describe('remaining and end time', () => {
  const now = new Date(2026, 11, 27, 22, 33, 10).getTime();
  it('words', () => { expect(['59', '60', '2520', '3600', '3661', '7500'].map((x) => leftText(+x))).toEqual(['меньше минуты', '1 мин', '42 мин', '1 ч', '1 ч 2 мин', '2 ч 5 мин']); });
  it('text', () => expect(remainText(now, 1000, 3520, 1, 'ru')).toBe('Осталось 42 мин · закончится в 23:15'));
  it('accounts for speed', () => expect(remainText(now, 1000, 3520, 2, 'ru')).toBe('Осталось 21 мин · закончится в 22:54'));
  it('moves on while paused and passes midnight', () => {
    expect(endsAt(now + 60000, 1000, 3520, 1).getTime() - endsAt(now, 1000, 3520, 1).getTime()).toBe(60000);
    expect(remainText(now, 0, 7200, 1, 'ru')).toBe('Осталось 2 ч · закончится в 00:33');
  });
  it('is empty when the length is unknown', () => expect(remainText(now, 5, 0, 1)).toBe(''));
});
