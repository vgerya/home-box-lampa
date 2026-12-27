// A very small test runner: journeys run in order, every check is recorded, one failure does not hide the rest.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { shots, sleep, tmp } from './env.ts';
import type { Dev } from './env.ts';

export interface Res { group: string; name: string; ok: boolean; ms: number; note?: string }
export const results: Res[] = [];
let group = '';
const only = process.env.HB_E2E_ONLY ? new RegExp(process.env.HB_E2E_ONLY, 'i') : null;
export async function journey(name: string, fn: () => Promise<void>) {
  if (only && !only.test(name)) return;
  group = name; console.log('\n■ ' + name);
  try { await fn(); } catch (e) { results.push({ group, name: 'journey ran to its end', ok: false, ms: 0, note: String((e as Error).message || e).split('\n').slice(0, 6).join(' ') }); console.log('  ✗ stopped: ' + String((e as Error).stack || e).slice(0, 900)); }
}
export class Fail extends Error {}
export function assert(v: unknown, msg: string): asserts v { if (!v) throw new Fail(msg); }
export const eq = (a: unknown, b: unknown, msg = '') => assert(JSON.stringify(a) === JSON.stringify(b), `${msg} expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`.trim());
export async function check(name: string, fn: () => unknown, dev?: Dev): Promise<boolean> {
  const t = Date.now();
  try { await fn(); results.push({ group, name, ok: true, ms: Date.now() - t }); console.log(`  ✓ ${name} (${Date.now() - t} ms)`); return true; } catch (e) {
    const note = String((e as Error).message || e).split('\n').slice(0, 5).join(' ').slice(0, 600);
    results.push({ group, name, ok: false, ms: Date.now() - t, note }); console.log(`  ✗ ${name}: ${note}`);
    if (dev) await dev.page.screenshot({ path: join(tmp, 'fail-' + results.length + '.png') }).then(() => console.log('    see ' + join(tmp, 'fail-' + results.length + '.png')), () => {});
    return false;
  }
}
/** A check without which the rest of the journey makes no sense. */
export async function must(name: string, fn: () => unknown, dev?: Dev) { if (!await check(name, fn, dev)) throw new Fail('cannot go on after: ' + name); }
export async function until<T>(fn: () => T | Promise<T>, msg: string, ms = 10000): Promise<NonNullable<T>> {
  const end = Date.now() + ms; let last: unknown;
  for (;;) { try { const v = await fn(); if (v) return v as NonNullable<T>; } catch (e) { last = e; } if (Date.now() > end) throw new Fail('timed out: ' + msg + (last ? ' (' + String(last).split('\n')[0] + ')' : '')); await sleep(80); }
}
export const shot = (d: Dev, name: string) => d.page.screenshot({ path: join(shots, name + '.png') });
export function finish(): number {
  results.forEach((r) => { if (r.note) r.note = r.note.replace(/\u001b\[\d+m/g, ''); });
  const bad = results.filter((r) => !r.ok);
  writeFileSync(join(tmp, 'results.json'), JSON.stringify(results, null, 1));
  console.log(`\n${results.length - bad.length} passed, ${bad.length} failed`); bad.forEach((r) => console.log(`  ✗ ${r.group.slice(0, 40)}: ${r.name}`));
  return bad.length ? 1 : 0;
}
