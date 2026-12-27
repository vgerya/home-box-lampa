// Remote-control regressions, driven in a real browser against the UI mock (tests/mock.html).
// Skipped when no Chrome/Chromium is found; set CHROME_BIN to point at one.
import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createServer } from 'vite';
import type { ViteDevServer } from 'vite';
import { chromium } from 'playwright-core';
import type { Browser, Page } from 'playwright-core';

function findChrome(): string | undefined {
  const list = [process.env.CHROME_BIN, '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'];
  const pw = join(homedir(), '.cache/ms-playwright');
  if (existsSync(pw)) for (const d of readdirSync(pw)) list.push(join(pw, d, 'chrome-linux/chrome'), join(pw, d, 'chrome-linux64/chrome'));
  return list.filter((x): x is string => !!x && existsSync(x))[0];
}
const chrome = findChrome();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe.skipIf(!chrome)('remote control (browser)', () => {
  let server: ViteDevServer, browser: Browser, base = '';
  beforeAll(async () => {
    server = await createServer({ configFile: resolve(__dirname, '../vite.mock.config.ts'), logLevel: 'silent', server: { port: 0, strictPort: false, hmr: false } });
    await server.listen();
    const a = server.httpServer!.address();
    base = `http://127.0.0.1:${typeof a === 'object' && a ? a.port : 0}/tests/mock.html`;
    browser = await chromium.launch({ executablePath: chrome, args: ['--no-sandbox'] });
  }, 60000);
  afterAll(async () => { if (browser) await browser.close(); if (server) await server.close(); });

  async function page(q: string, vp = { width: 1920, height: 1080 }): Promise<Page> {
    const p = await browser.newPage({ viewport: vp });
    await p.goto(base + '?' + q);
    await p.waitForFunction(() => !!(window as any).mock && !!document.querySelector('[data-screen="active"]'), undefined, { timeout: 20000 });
    return p;
  }
  const key = async (p: Page, k: string, n = 1) => { for (let i = 0; i < n; i++) { await p.keyboard.press(k); await sleep(120); } };
  const focused = (p: Page) => p.evaluate(() => (document.activeElement as HTMLElement).dataset.k || '');
  const root = (p: Page, name: string, section?: string) => p.evaluate(([n, s]) => (window as any).mock.router.root(n, s), [name, section]);

  it('settings: Down walks through every server card into the fields below, Up stays in the panel', async () => {
    const p = await page('ui=tv&fast=1');
    await root(p, 'settings'); await sleep(800);
    await key(p, 'ArrowRight');
    expect(await focused(p)).toBe('scan');
    const down: string[] = [];
    for (let i = 0; i < 8; i++) { await key(p, 'ArrowDown'); down.push(await focused(p)); }
    // the last button of the last card used to keep the focus: the panel's memory pointed at it
    expect(down).toContain('surl');
    expect(down).toContain('qurl');
    const up: string[] = [];
    for (let i = 0; i < 14; i++) { await key(p, 'ArrowUp'); up.push(await focused(p)); }
    expect(up[up.length - 1]).toBe('scan');
    expect(up.filter((k) => /^s(connect|sources|player|catalog|playlists|sync|transfer|about)$/.test(k))).toEqual([]);
    await p.close();
  }, 60000);

  it('sync: the code box takes the focus, not the side menu', async () => {
    const p = await page('ui=tv&fast=1');
    await root(p, 'settings', 'sync'); await sleep(800);
    await key(p, 'ArrowRight');
    expect(await focused(p)).toBe('google');
    await key(p, 'Enter'); await sleep(800);
    expect(await focused(p)).toBe('cancel');
    await p.close();
  }, 60000);

  it('phone: the server switch in a header with a long title keeps its name visible', async () => {
    const p = await page('ui=phone&fast=1', { width: 412, height: 860 });
    await p.evaluate(() => { const m = (window as any).mock; m.router.push({ name: 'torrents', card: m.CARDS[29] }); });
    await sleep(1500);
    const w = await p.evaluate(() => { const b = document.querySelector('[data-screen="active"] .srv-sw b'); return b ? b.getBoundingClientRect().width : -1; });
    expect(w).toBeGreaterThan(20);
    await p.close();
  }, 60000);

  it('player: a place reported right after a seek (an error) is saved at once', async () => {
    const p = await page('ui=tv&fast=1');
    const pos = await p.evaluate(async () => {
      const m = (window as any).mock, c = m.CARDS[4];
      m.core.platform.play = (_items: unknown, _i: number, x: { onProgress(r: object): void }) => new Promise((done) => {
        x.onProgress({ position: 100, duration: 3000, ended: false, index: 0 });
        x.onProgress({ position: 2000, duration: 3000, ended: false, index: 0 }); // seek, then the stream fails
        setTimeout(() => done({ position: 2000, duration: 3000, ended: false, index: 0 }), 5000);
      });
      m.resume({ card: c, position: 100, duration: 3000, updatedAt: Date.now(), link: 'https://archive.org/download/x/film.mp4' });
      await new Promise((r) => setTimeout(r, 300));
      return m.core.library.progress(c).position;
    });
    expect(pos).toBe(2000);
    await p.close();
  }, 60000);
  it('player: TorrServer loading statistics on the bar and in the panel (Info key), nothing for other sources', async () => {
    const p = await page('ui=tv&fast=1');
    await p.evaluate(() => { (window as any).mock.player(true); });
    await sleep(800);
    await key(p, 'ArrowDown'); await sleep(2600);
    const a = await p.evaluate(() => ({ line: document.querySelector('.hbp .sline')!.textContent, segs: document.querySelectorAll('.hbp .bar .segs u').length }));
    expect(a.line).toMatch(/^↓ [\d,]+ МБ\/с · сиды 37 · пиры 18\/52 · загружено .+ \(\d+ %\) · буфер \d+ МБ$/);
    expect(a.segs).toBeGreaterThan(1);
    await p.evaluate(() => window.dispatchEvent(new KeyboardEvent('keydown', { keyCode: 457, bubbles: true })));
    await sleep(300);
    expect(await p.evaluate(() => document.querySelector('.hbp .spanel')!.classList.contains('on'))).toBe(true);
    await key(p, 'Escape'); // Back closes the panel first
    expect(await p.evaluate(() => !!document.querySelector('.hbp') && !document.querySelector('.hbp .spanel')!.classList.contains('on'))).toBe(true);
    await key(p, 'Escape'); await key(p, 'Escape');
    await sleep(300);
    expect(await p.evaluate(() => !document.querySelector('.hbp'))).toBe(true);
    await p.evaluate(() => { (window as any).mock.player(true, 'https://archive.org/download/x/film.mp4'); });
    await sleep(2600);
    const b = await p.evaluate(() => ({ line: document.querySelector('.hbp .sline')!.textContent, btn: (document.querySelector('.hbp button[aria-label="Статистика"]') as HTMLElement).hidden }));
    expect(b).toEqual({ line: '', btn: true });
    await p.close();
  }, 60000);
});
