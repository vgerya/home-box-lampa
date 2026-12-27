import { expect, it, vi } from 'vitest';
import { parseChapters } from '../../src/core/torrserver';
import type { Platform } from '../../src/core/types';
import { H, type Mock, core, matrix, memory, message, platform, serve } from './helpers';

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** A TorrServer that knows every torrent. */
const ts = (o: { pass?: string; delay?: number; down?: () => boolean; chapters?: any; ffpDelay?: number } = {}): Promise<Mock> => serve((r) => {
  if (o.down && o.down()) return { status: 502 };
  if (r.path === '/echo') return { text: 'MatriX.141', delay: o.delay };
  if (o.pass && r.headers.authorization !== 'Basic ' + Buffer.from('u:' + o.pass).toString('base64')) return { status: 401 };
  if (r.path === '/settings') return { json: { CacheSize: 1 }, delay: o.delay };
  if (r.path === '/viewed') return { json: [] };
  if (r.path.indexOf('/ffp/') === 0) return o.chapters ? { json: o.chapters, delay: o.ffpDelay } : { status: 404, json: { error: 'ffprobe binary not found' } };
  if (r.path !== '/torrents') return;
  const t = { hash: H('a'), title: 'Матрица', stat: 3, file_stats: [{ id: 1, path: 'matrix.mkv', length: 9 }] };
  return { json: r.json.action === 'list' ? [t] : t };
});
const A = '192.168.77.5', B = '192.168.77.6';
const lan = (a: Mock, b: Mock, extra: Partial<Platform> = {}) => platform({ [A + ':8090']: a, [B + ':8090']: b }, extra);
const names = (c: ReturnType<typeof core>) => c.torrserver.servers().items.map((x) => x.name);

it('moves the former single address into the list', () => {
  const mem = memory();
  mem.setItem('hb.settings', JSON.stringify({ torrserverUrl: { v: A, t: 5 }, torrserverUser: { v: 'u', t: 6 }, torrserverPass: { v: 'p', t: 6 }, omdbKey: { v: 'O', t: 1 } }));
  const c = core(platform(), {}, mem);
  const s = c.torrserver.servers();
  expect(s.items).toEqual([{ id: s.activeId, name: A + ':8090', url: A, user: 'u', pass: 'p' }]);
  expect(c.settings.get()).toMatchObject({ torrserverUrl: A, torrserverUser: 'u', torrserverPass: 'p', omdbKey: 'O', torrserverId: s.activeId });
  c.dispose!();
  expect(core(platform(), {}, mem).torrserver.servers()).toEqual(s);
});

it('single-server fields update a mistyped entry and add a new server otherwise', async () => {
  const [a, b] = [await ts(), await ts()];
  const c = core(lan(a, b));
  c.settings.set({ torrserverUser: 'early' }); // login before the address
  c.settings.set({ torrserverUrl: '192.168.77.55' });
  expect(c.settings.get().torrserverUser).toBe('early');
  c.settings.set({ torrserverUrl: A }); // it has never answered: a correction
  expect(names(c)).toEqual([A + ':8090']);
  expect(await c.torrserver.test()).toMatchObject({ ok: true });
  c.settings.set({ torrserverUrl: 'http://' + B + ':8090' }); // e.g. found by discovery
  expect(names(c)).toEqual([A + ':8090', B + ':8090']);
  expect(c.settings.get()).toMatchObject({ torrserverUrl: 'http://' + B + ':8090', torrserverUser: '' }); // no password for a stranger
  c.settings.set({ torrserverUrl: 'http://' + A + ':8090/' });
  expect(names(c)).toHaveLength(2);
  expect(c.settings.get().torrserverUser).toBe('early');
  c.settings.set({ torrserverUrl: '' });
  expect(c.torrserver.servers().activeId).toBeUndefined();
  expect(names(c)).toHaveLength(2);
  expect(await message(c.torrserver.list())).toMatch(/Не указан адрес/);
});

it('add, rename, switch, remove; bad address', () => {
  const c = core(platform());
  let events = 0; c.on('settings', () => { events++; });
  const a = c.torrserver.saveServer({ name: 'Дом', url: A });
  const b = c.torrserver.saveServer({ name: 'Дача', url: 'http://u:SECRET@' + B });
  expect(b).toMatchObject({ url: 'http://' + B + ':8090', user: 'u', pass: 'SECRET' });
  expect(c.torrserver.servers().activeId).toBe(a.id);
  expect(c.torrserver.saveServer({ name: 'Дом', url: A }).id).toBe(a.id); // no duplicate
  expect(c.torrserver.saveServer({ id: b.id, name: 'Дача 2', url: B })).toMatchObject({ id: b.id, pass: 'SECRET' });
  events = 0; c.torrserver.useServer(b.id); c.torrserver.useServer(b.id); c.torrserver.useServer('nope');
  expect([events, c.settings.get().torrserverUrl]).toEqual([1, B]);
  c.torrserver.removeServer(b.id);
  expect(c.torrserver.servers()).toMatchObject({ activeId: a.id, items: [{ name: 'Дом' }] });
  expect(() => c.torrserver.saveServer({ name: 'x', url: 'ftp://x' })).toThrow(/Неверный адрес/);
  expect(c.torrserver.saveServer({ name: '', url: A }).name).toBe('Дом');
});

it('an open torrent stays on its server after switching', async () => {
  const [a, b] = [await ts({ chapters: { chapters: [] } }), await ts()];
  const c = core(lan(a, b));
  const ida = c.torrserver.saveServer({ name: 'A', url: A }).id, idb = c.torrserver.saveServer({ name: 'B', url: B }).id;
  const add = () => c.torrserver.add('magnet:?xt=urn:btih:' + H('a'), { title: 'x', card: matrix });
  const hash = await add();
  const file = (await c.torrserver.waitFiles(hash)).files[0];
  c.torrserver.useServer(idb);
  expect(c.torrserver.streamUrl(hash, file)).toContain('//' + A);
  await c.torrserver.status(hash); await c.torrserver.chapters(hash, file);
  c.library.saveProgress({ card: matrix, position: 99, duration: 100, hash, fileIndex: 1 });
  await wait(50);
  expect(b.log).toHaveLength(0);
  expect(a.log.some((r) => r.path === '/viewed' && r.json.action === 'set')).toBe(true);
  await c.torrserver.list(); // looking through the list of B does not touch the playback
  expect(c.torrserver.streamUrl(hash, file)).toContain('//' + A);
  await c.torrserver.waitFiles(hash); // opened from that list
  expect(c.torrserver.streamUrl(hash, file)).toContain('//' + B);
  c.torrserver.useServer(ida); await add();
  expect(c.torrserver.streamUrl(hash, file)).toContain('//' + A);
});

it('health of all servers at once; passwords go only to their owners', async () => {
  const a = await ts({ pass: 'p', delay: 60 }), b = await ts({ pass: 'other' });
  const c = core(lan(a, b));
  const ids = [{ name: 'A', url: A, user: 'u', pass: 'p' }, { name: 'B', url: B }, { name: 'C', url: '192.168.77.7' }].map((x) => c.torrserver.saveServer(x).id);
  const h = await c.torrserver.health();
  expect(h.map((x) => x.id)).toEqual(ids);
  expect(h[0]).toMatchObject({ online: true, version: 'MatriX.141' }); expect(h[0].latencyMs).toBeGreaterThanOrEqual(50);
  expect(h[1]).toMatchObject({ online: false, message: expect.stringMatching(/защищён паролем/) });
  expect(h[2]).toMatchObject({ online: false, message: expect.stringMatching(/недоступен/) });
  await c.torrserver.test(B);
  expect(b.log.every((r) => !r.headers.authorization)).toBe(true);
});

it('a new device takes the first server that answers and never switches by itself', async () => {
  let down = false;
  const a = await ts({ down: () => true }), b = await ts({ down: () => down });
  const from = core(platform(), { torrserverUrl: 'localhost:8090' });
  from.torrserver.saveServer({ name: 'A', url: A }); from.torrserver.saveServer({ name: 'B', url: B, user: 'u', pass: 'p' });
  const c = core(lan(a, b));
  c.settings.importJson(from.settings.exportJson());
  await wait(100);
  const s = c.torrserver.servers();
  expect(s.items.filter((x) => x.id === s.activeId)[0]).toMatchObject({ name: 'B', user: 'u', pass: 'p' });
  down = true;
  expect(await message(c.torrserver.list())).toMatch(/502/);
  expect(c.torrserver.servers().activeId).toBe(s.activeId);
});

it('pairing turns localhost into the LAN address and keeps this device intact', async () => {
  let payload: any;
  const c = core(platform({}, { localIps: async () => ['192.168.77.2'], hostPairing: async (p) => { payload = JSON.parse(p); return { code: '1', expiresAt: 1, stop() { /* */ } }; } }), { torrserverUrl: 'localhost:8090' });
  c.torrserver.saveServer({ name: 'Дача', url: B });
  await c.pairing.host();
  expect(payload.settings.torrservers.map((x: any) => [x.name, x.url])).toEqual([['', 'http://192.168.77.2:8090'], ['Дача', B]]);
  expect(payload.settings.torrserverId).toBeUndefined();
  expect(payload.settings.torrservers[0].id).not.toBe(c.torrserver.servers().activeId);
});

it('chapters come from ffprobe; anything else gives an empty list', async () => {
  const chapters = { chapters: [{ start_time: '300.5', tags: { title: ' Погоня ' } }, { start_time: '0.000000', tags: {} }, { start_time: '300.5' }] };
  const a = await ts({ chapters }), b = await ts();
  const c = core(lan(a, b));
  c.torrserver.saveServer({ name: 'A', url: A }); const idb = c.torrserver.saveServer({ name: 'B', url: B }).id;
  const f = { index: 1, path: 'm.mkv', name: 'm.mkv', size: 1 };
  expect(await c.torrserver.chapters(H('a'), f)).toEqual([{ start: 0 }, { title: 'Погоня', start: 300.5 }]);
  await c.torrserver.chapters(H('a'), f);
  expect(a.hits(`/ffp/${H('a')}/1`)).toHaveLength(1);
  c.torrserver.useServer(idb);
  expect(await c.torrserver.chapters(H('a'), f)).toEqual([]);
  expect(await core(platform()).torrserver.chapters(H('a'), f)).toEqual([]);
  expect([parseChapters(null), parseChapters({ chapters: [{ start_time: '0' }] })]).toEqual([[], []]);
});

it('TorrServer from the build: used on a fresh install after a real check, gives way to everything else', { timeout: 15000 }, async () => {
  const [a, b] = [await ts(), await ts()];
  vi.stubEnv('VITE_TORRSERVER_URL', 'http://' + A + ':8090');
  try {
    const mem = memory(), c = core(lan(a, b), {}, mem);
    expect(c.settings.get().torrserverUrl).toBe(''); // not before it has answered
    await vi.waitFor(() => expect(c.settings.get().torrserverUrl).toBe('http://' + A + ':8090'));
    expect(a.hits('/settings').length).toBe(1);
    c.dispose!();
    // settings received from another device decide which server is used
    const net = lan(a, b);
    const c2 = core({ ...net, http: (r) => (r.url.indexOf(A) >= 0 ? Promise.reject(new Error('network')) : net.http(r)) }, {}, mem);
    c2.settings.importJson(JSON.stringify({ app: 'homebox', settings: { torrservers: [{ id: 'x', name: 'Дом', url: 'http://' + B + ':8090' }] } }));
    await vi.waitFor(() => expect(c2.settings.get().torrserverUrl).toBe('http://' + B + ':8090'));

    const saved = core(lan(a, b), { torrserverUrl: B }); await wait(150); // a saved address
    expect(names(saved)).toEqual([B + ':8090']);
    const m3 = memory(), c3 = core(lan(a, b), { torrserverUrl: B }, m3); c3.torrserver.removeServer(c3.torrserver.servers().activeId!); c3.dispose!();
    const c4 = core(lan(a, b), {}, m3); await wait(150);
    expect(names(c4)).toEqual([]); // removed on purpose
    let up = false; const late = lan(a, b), c5 = core({ ...late, http: (r) => (up ? late.http(r) : Promise.reject(new Error('network'))) }); // the network comes up after the app
    await wait(300); expect(c5.settings.get().torrserverUrl).toBe(''); up = true;
    await vi.waitFor(() => expect(c5.settings.get().torrserverUrl).toBe('http://' + A + ':8090'), 6000);
    const dead = core(platform()); await wait(150); // nobody answers
    expect(names(dead)).toEqual([]);
  } finally { vi.unstubAllEnvs(); }
});

it('qBittorrent from the build: a default that saved, cleared and received values replace; it never travels by itself', () => {
  vi.stubEnv('VITE_QBIT_URL', 'http://' + A + ':8091');
  try {
    const mem = memory(), c = core(platform(), {}, mem);
    expect(c.settings.get().qbitUrl).toBe('http://' + A + ':8091');
    expect(c.settings.exportJson()).not.toContain('8091');
    c.settings.importJson(JSON.stringify({ app: 'homebox', settings: { qbitUrl: 'http://nas:9000' } }));
    expect(c.settings.get().qbitUrl).toBe('http://nas:9000');
    c.settings.set({ qbitUrl: '' }); c.dispose!();
    expect(core(platform(), {}, mem).settings.get().qbitUrl).toBe('');
  } finally { vi.unstubAllEnvs(); }
});
