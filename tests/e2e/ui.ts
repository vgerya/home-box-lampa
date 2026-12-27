// Helpers that act like a person: by visible names, in the active screen or the open dialog.
import type { Locator, Page } from 'playwright-core';
import { FAKE } from './mocks.ts';
import { assert, until } from './runner.ts';
import type { Dev } from './env.ts';

export const T0 = 1000;
export const settings = (s: Record<string, unknown>) => { const o: Record<string, unknown> = {}; Object.keys(s).forEach((k) => { o[k] = { v: s[k], t: T0 }; }); return { 'hb.settings': JSON.stringify(o), 'hb.onboarded': '1', 'hb.tmdbhint': '1' }; };
export const TORR = 'http://192.168.77.10:8090';
export const JACKETT = { id: 'j1', kind: 'jackett', name: 'Jackett', url: 'http://192.168.77.20:9117', apiKey: FAKE.jackett, enabled: true };
export const ARCHIVE = { id: 'archive', kind: 'archive', name: 'Internet Archive', url: 'https://archive.org', apiKey: '', enabled: true };
export const full = (more: Record<string, unknown> = {}) => settings({ tmdbKey: FAKE.tmdb, torrserverUrl: TORR, indexers: [JACKETT, ARCHIVE], qbitUrl: 'http://192.168.77.10:8080', qbitUser: FAKE.qbUser, qbitPass: FAKE.qbPass, playlists: [{ id: 'm1', name: 'Мой плейлист', url: 'http://iptv.example.test/list.m3u' }], googleClientId: FAKE.gid, googleClientSecret: FAKE.gsec, ...more });

export const scr = (p: Page) => p.locator('[data-screen="active"]');
export const dlg = (p: Page) => p.locator('#overlay .modal').last();
export const btn = (l: Locator, name: string | RegExp) => l.getByRole('button', { name, exact: typeof name === 'string' }).first();
export const nav = async (p: Page, name: string) => { await p.locator(`[data-k="nav${name}"]`).click(); };
export const text = (l: Locator) => l.innerText();
export const has = async (l: Locator, s: string | RegExp, ms = 10000) => { await until(async () => { const t = await l.innerText(); return typeof s === 'string' ? t.includes(s) : s.test(t); }, 'text ' + s, ms).catch(async (e) => { throw new Error(e.message + ' in: ' + (await l.innerText().catch(() => '(gone)')).replace(/\s+/g, ' ').slice(0, 400)); }); };
export const field = async (p: Page, k: string, v: string) => { const i = scr(p).locator(`input[data-k="${k}"]`); await i.fill(v); await i.press('Enter'); };
export const ls = (p: Page, k: string) => p.evaluate((x) => JSON.parse(localStorage.getItem(x) || 'null'), k);
export const clean = async (d: Dev) => { const x = await d.page.evaluate(() => (window as any).__xss); assert(!x, 'hostile text was executed: ' + x); assert(!d.errors.length, 'page errors: ' + d.errors.slice(0, 4).join(' | ')); };
/** Player overlay state */
export const player = (p: Page) => p.evaluate(() => {
  const r = document.querySelector('.hbp'); if (!r) return null; const v = r.querySelector('video') as HTMLVideoElement | null, q = (s: string) => { const e = r.querySelector(s) as HTMLElement | null; return e ? e.textContent || '' : ''; };
  return { t1: q('.t1'), t2: q('.t2'), times: q('.times'), text: (r as HTMLElement).innerText, time: v ? v.currentTime : -1, dur: v ? v.duration : -1, paused: v ? v.paused : null, err: r.querySelector('.err.on') ? q('.err') : '', shown: r.classList.contains('show') };
});
export const playing = (p: Page, ms = 20000) => until(async () => { const s = await player(p); return s && s.time > 0.3 && !s.paused ? s : null; }, 'video is playing', ms);
export const openTitle = async (p: Page, q: string, name: string) => { await nav(p, 'search'); const i = scr(p).locator('input'); await i.fill(q); await scr(p).locator('.vgrid .poster', { hasText: name }).first().click(); await until(() => scr(p).locator('.d-name h1').innerText().then((t) => t.includes(name)), 'title page ' + name); };
/** Things wider than the window, and small touch targets. */
export const overflow = (p: Page) => p.evaluate(() => {
  const W = innerWidth, out: string[] = []; if (document.documentElement.scrollWidth > W) out.push('page ' + document.documentElement.scrollWidth);
  const s = document.querySelector('[data-screen="active"]')!; if (s.scrollWidth > s.clientWidth + 1) out.push('screen ' + s.scrollWidth + '>' + s.clientWidth);
  document.querySelectorAll('[data-screen="active"] *, #overlay *').forEach((e) => { const r = e.getBoundingClientRect(); if (r.width && r.right > W + 1 && !e.closest('[data-scroll="x"]') && getComputedStyle(e).position !== 'absolute' && !e.closest('.backdrop')) out.push((e as HTMLElement).className + ' ' + Math.round(r.right)); }); return out.slice(0, 6);
});
export const smallTargets = (p: Page, min = 44) => p.evaluate((m) => { const out: string[] = []; document.querySelectorAll('button,input,textarea,a').forEach((e) => { const r = e.getBoundingClientRect(); if (!r.width || !r.height || e.closest('[hidden]')) return; const b = e.closest('.inp') ? e.closest('.inp')!.getBoundingClientRect() : r; if (b.height < m - 0.5 || b.width < m - 0.5) out.push(`${(e.getAttribute('aria-label') || (e as HTMLElement).innerText || e.className).slice(0, 30)} ${Math.round(b.width)}x${Math.round(b.height)}`); }); return Array.from(new Set(out)).slice(0, 12); }, min);
