import { describe, expect, it } from 'vitest';
import { type Doc, cleanDoc, emptyDoc, mergeDocs } from '../../src/core/merge';
import { stable } from '../../src/core/util';
import type { Card, Core } from '../../src/core/types';
import { type Mem, type Mock, core, fargo, matrix, memory, message, platform, serve } from './helpers';

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const GOOGLE = { googleClientId: 'cid', googleClientSecret: 'CSECRET' };

/** Google OAuth and Drive with the documented responses. */
async function google() {
  const st: any = { files: {} as Record<string, { body: string; version: number; created: string }>, n: 0, polls: 0, revoked: false, beforePatch: null as null | (() => void) };
  const m = await serve((r) => {
    if (r.path === '/device/code') return r.form.get('client_id') === 'cid' ? { json: { device_code: 'DC', user_code: 'ABCD-EFGH', verification_url: 'https://www.google.com/device', expires_in: 1800, interval: 0 } } : { status: 401, json: { error: 'invalid_client' } };
    if (r.path === '/token') {
      if (r.form.get('grant_type') === 'refresh_token') return st.revoked ? { status: 400, json: { error: 'invalid_grant' } } : { json: { access_token: 'AT', expires_in: 3599 } };
      if (++st.polls < 3) return { status: 428, json: { error: 'authorization_pending' } };
      return { json: { access_token: 'AT', refresh_token: 'REFRESH', expires_in: 3599, scope: 'https://www.googleapis.com/auth/drive.appdata' } };
    }
    if (r.headers.authorization !== 'Bearer AT') return { status: 401, json: { error: { code: 401 } } };
    if (r.path === '/drive/v3/about') return { json: { user: { emailAddress: 'me@example.com' } } };
    if (r.path === '/drive/v3/files') return r.query.get('spaces') === 'appDataFolder' ? { json: { files: Object.keys(st.files).map((id) => ({ id, version: String(st.files[id].version), createdTime: st.files[id].created })) } } : { json: { files: [] } };
    if (r.path === '/upload/drive/v3/files' && r.method === 'POST') {
      const parts = r.body.split(/\r\n\r\n|\r\n--/);
      expect(JSON.parse(parts[1])).toMatchObject({ parents: ['appDataFolder'] });
      const id = 'f' + ++st.n; st.files[id] = { body: parts[3], version: 1, created: '2026-01-01T00:00:0' + st.n + 'Z' };
      return { json: { id }, delay: 30 };
    }
    const f = /\/files\/(\w+)$/.exec(r.path);
    const file = f && st.files[f[1]];
    if (!file) return { status: 404, json: { error: { code: 404 } } };
    if (r.method === 'PATCH') { if (st.beforePatch) { const b = st.beforePatch; st.beforePatch = null; b(); } file.body = r.body; file.version++; return { json: { id: f![1] } }; }
    if (r.method === 'DELETE') { delete st.files[f![1]]; return { status: 204 }; }
    return r.query.get('alt') === 'media' ? { text: file.body } : { json: { version: String(file.version) } };
  });
  return { m, st, only: () => JSON.parse(Object.values<any>(st.files)[0].body) };
}
const device = (m: Mock, storage?: Mem, s = {}) => core(platform({ 'oauth2.googleapis.com': m, 'www.googleapis.com': m }), { ...GOOGLE, ...s }, storage);
const connect = async (c: Core) => { let code = ''; await c.sync.connect((x) => { code = x.userCode; }); return code; };
const card = (n: number): Card => ({ type: 'movie', id: 'tmdb:' + n, title: 'Фильм ' + n });

it('two devices share lists, positions, deletions and settings', async () => {
  const g = await google();
  const a = device(g.m, undefined, { tmdbKey: 'TK', torrserverUrl: '192.168.1.5', qbitUrl: 'http://localhost:8080', player: 'mpv' });
  a.library.toggle('favorite', matrix); a.library.toggle('later', fargo);
  expect(await connect(a)).toBe('ABCD-EFGH');
  expect(a.sync.status()).toMatchObject({ state: 'idle', account: 'me@example.com' });

  const b = device(g.m);
  b.library.saveProgress({ card: fargo, season: 1, episode: 3, position: 100, duration: 3000 });
  g.st.polls = 0;
  await connect(b);
  expect(b.library.lists('favorite')[0]).toMatchObject({ id: matrix.id, title: 'Матрица' });
  expect(b.settings.get()).toMatchObject({ tmdbKey: 'TK', torrserverUrl: '192.168.1.5', qbitUrl: '', player: 'internal' });

  b.library.toggle('favorite', matrix); // a deletion must win over the older copy
  await b.sync.now(); await a.sync.now();
  expect(a.library.has('favorite', matrix)).toBe(false);
  expect(a.library.progress(fargo)).toMatchObject({ season: 1, episode: 3, position: 100 });
  const text = JSON.stringify(g.only());
  expect(text).not.toMatch(/REFRESH|"AT"|localhost|mpv|syncEnabled/);
  expect(Object.keys(g.st.files)).toHaveLength(1);
});

it('TorrServer list: merged per entry, deletions travel, the choice and localhost do not', async () => {
  const g = await google();
  const a = device(g.m); const home = a.torrserver.saveServer({ name: 'Дом', url: '192.168.1.5', pass: 'p', user: 'u' });
  a.torrserver.saveServer({ name: 'Мой Mac', url: 'localhost' });
  await connect(a);
  g.st.polls = 0;
  const b = device(g.m); const dacha = b.torrserver.saveServer({ name: 'Дача', url: '10.0.0.5' });
  await connect(b); await a.sync.now();
  const names = (c: Core) => c.torrserver.servers().items.map((x) => x.name);
  expect(names(a)).toEqual(['Дача', 'Дом', 'Мой Mac']);
  expect(names(b)).toEqual(['Дача', 'Дом']);
  expect([a.torrserver.servers().activeId, b.torrserver.servers().activeId]).toEqual([home.id, dacha.id]);
  a.torrserver.saveServer({ ...home, name: 'Квартира' }); b.torrserver.removeServer(dacha.id);
  await b.sync.now(); await a.sync.now(); await b.sync.now();
  expect(names(a)).toEqual(['Квартира', 'Мой Mac']); expect(names(b)).toEqual(['Квартира']);
  expect(JSON.stringify(g.only())).not.toMatch(/localhost|Мой Mac|torrserverId/);
  // a file written by the first version, with a single address
  const old = { app: 'homebox', v: 1, settings: { torrserverUrl: { v: '192.168.1.9', t: 5 } } };
  expect(Object.values(cleanDoc(old).servers)[0]).toMatchObject({ t: 5, s: { url: '192.168.1.9' } });
});

it('concurrent writers lose nothing, a duplicate file is folded into one', async () => {
  const g = await google();
  const devs = [1, 2, 3].map((n) => { const c = device(g.m); c.library.toggle('favorite', card(n)); return c; });
  g.st.polls = 5;
  await Promise.all(devs.map((d) => connect(d)));
  for (const d of devs) await d.sync.now();
  for (const d of devs) await d.sync.now();
  expect(Object.keys(g.st.files)).toHaveLength(1);
  devs.forEach((d) => expect(d.library.lists('favorite').map((c) => c.id).sort()).toEqual(['tmdb:1', 'tmdb:2', 'tmdb:3']));
});

it('someone writes between our check and our write', async () => {
  const g = await google();
  const a = device(g.m); await connect(a);
  const theirs = emptyDoc(); theirs.lists.later['movie:tmdb:9'] = { t: 5, card: card(9) };
  a.library.toggle('favorite', card(1));
  // their version lands right after ours and wipes it: read-back must notice
  const patch = g.st.files.f1;
  g.st.beforePatch = () => setTimeout(() => { patch.body = JSON.stringify(theirs); patch.version++; }, 0);
  await a.sync.now();
  await a.sync.now();
  expect(a.library.has('later', card(9))).toBe(true);
  expect(Object.keys(g.only().lists.favorite)).toEqual(['movie:tmdb:1']);
});

it('revoked access asks to reconnect; no secrets in messages; newer format is not overwritten', async () => {
  const g = await google();
  const mem = memory();
  const a = device(g.m, mem); await connect(a);
  a.dispose!();
  const again = device(g.m, mem);
  expect(again.sync.status().state).toBe('idle');
  g.st.files.f1.body = '{"app":"homebox","v":2}';
  expect(await message(again.sync.now())).toMatch(/Обновите приложение/);
  expect(g.st.files.f1.body).toBe('{"app":"homebox","v":2}');
  again.dispose!();
  g.st.revoked = true;
  const c = device(g.m, mem);
  const m = await message(c.sync.now());
  expect(m).toMatch(/Подключите его заново/);
  expect(c.sync.status()).toMatchObject({ state: 'error', message: m });
  expect([...mem.m.keys()]).not.toContain('hb.google');
  const bad = device(g.m, undefined, { googleClientId: 'zzz' });
  const e = await message(connect(bad));
  expect(e).toMatch(/ограниченным вводом/); expect(e).not.toMatch(/CSECRET|zzz/);
  const ac = new AbortController(); g.st.polls = -100;
  await expect(device(g.m).sync.connect(() => ac.abort(), ac.signal)).rejects.toMatchObject({ name: 'AbortError' });
});

describe('merge', () => {
  it('is commutative, associative, idempotent on random documents', () => {
    let seed = 7; const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
    const make = (): Doc => {
      const d = emptyDoc();
      for (let i = 0; i < 12; i++) {
        const k = rnd(6), t = 1e12 + rnd(4);
        d.lists.favorite['movie:tmdb:' + k] = rnd(2) ? { t, d: 1 } : { t, card: { ...card(k), title: 'v' + rnd(3) } };
        d.history['k' + k] = rnd(3) ? { t, e: { card: card(k), position: rnd(9), duration: 9, updatedAt: t } } : { t, d: 1 };
        d.settings.tmdbKey = { v: 'k' + rnd(3), t };
        d.servers['ts-' + k] = rnd(3) ? { t, s: { id: 'ts-' + k, name: 'n' + rnd(3), url: 'h' + k } } : { t, d: 1 };
      }
      d.clearedAt = 1e12 + rnd(2);
      return d;
    };
    const now = 1e12 + 100;
    for (let i = 0; i < 200; i++) {
      const [a, b, c] = [make(), make(), make()];
      const m = (x: Doc, y: Doc) => mergeDocs(x, y, now);
      expect(stable(m(a, b))).toBe(stable(m(b, a)));
      expect(stable(m(m(a, b), c))).toBe(stable(m(a, m(b, c))));
      expect(stable(m(m(a, b), b))).toBe(stable(m(a, b)));
    }
  });
  it('drops malformed remote data', () => {
    const d = cleanDoc(JSON.parse('{"lists":{"favorite":{"__proto__":{"t":1,"d":1},"a":5,"b":{"t":1,"card":{"id":1}}}},"history":[],"settings":{"player":{"v":"x","t":1},"tmdbKey":{"v":{},"t":1},"evil":{"v":"x","t":1}}}'));
    expect(stable(d)).toBe(stable(emptyDoc()));
  });
});

describe('library', () => {
  it('persists, caps history, clears', async () => {
    const mem = memory();
    const a = core(platform(), {}, mem);
    let events = 0; const off = a.on('library', () => { events++; });
    expect(a.library.toggle('favorite', { ...matrix, cast: [1] } as any)).toBe(true);
    off();
    for (let i = 0; i < 510; i++) a.library.saveProgress({ card: card(i), position: 1, duration: 10 });
    expect(events).toBe(1);
    expect(a.library.history()).toHaveLength(500);
    expect(a.library.history()[0].card.id).toBe('tmdb:509');
    a.dispose!();
    const b = core(platform(), {}, mem);
    expect(b.library.history()).toHaveLength(500);
    expect(b.library.lists('favorite')).toEqual([matrix]);
    expect(b.library.has('favorite', { type: 'movie', id: 'imdb:tt0133093' })).toBe(true); // same film, other catalog
    b.library.removeHistory(card(509)); expect(b.library.progress(card(509))).toBeUndefined();
    b.library.clearHistory(); expect(b.library.history()).toEqual([]);
    b.library.saveProgress({ card: card(1), position: 1, duration: 10 }); expect(b.library.history()).toHaveLength(1);
  });
  it('continue watching offers the next aired episode', async () => {
    const day = 86400000, iso = (d: number) => new Date(Date.now() + d * day).toISOString();
    const cm = await serve((r) => (r.path.indexOf('/meta/series/') === 0 ? { json: { meta: { id: 'tt2802850', type: 'series', name: 'Fargo', videos: [
      { season: 1, episode: 1, released: iso(-50) }, { season: 1, episode: 2, released: iso(-40) }, { season: 2, episode: 1, released: iso(-5) }, { season: 2, episode: 2, released: iso(5) }] } } } : undefined));
    const c = core(platform({ 'v3-cinemeta.strem.io': cm }));
    const see = (season: number, episode: number, position: number) => c.library.saveProgress({ card: fargo, season, episode, position, duration: 100 });
    see(1, 1, 95);
    expect(c.library.continueWatching()).toEqual([]); // nothing is known about the episodes yet
    await c.catalog.details({ type: 'tv', id: fargo.id, imdbId: fargo.imdbId } as Card);
    const next = () => c.library.continueWatching().map((e) => [e.season, e.episode, e.position]);
    expect(next()).toEqual([[1, 2, 0]]);
    see(1, 2, 50); expect(next()).toEqual([[1, 2, 50]]);
    see(1, 2, 99); expect(next()).toEqual([[2, 1, 0]]);
    see(2, 1, 99); expect(next()).toEqual([]); // the next one has not aired
    c.library.saveProgress({ card: matrix, position: 96, duration: 100 }); expect(next()).toEqual([]);
  });
});

describe('settings, discovery, pairing', () => {
  it('export is marked as secret, import validates', () => {
    const a = core(platform(), { qbitPass: 'pw', player: 'vlc' });
    const j = JSON.parse(a.settings.exportJson());
    expect(j).toMatchObject({ containsSecrets: true, warning: expect.stringMatching(/пароли/), settings: { qbitPass: 'pw' } });
    expect(j.settings.player).toBeUndefined();
    const b = core(platform()); b.settings.importJson(JSON.stringify(j)); expect(b.settings.get().qbitPass).toBe('pw');
    expect(() => b.settings.importJson('{}')).toThrow(/не файл настроек/);
    b.settings.set({ indexers: [{ id: 'x', kind: 'evil' } as any], tmdbKey: 5 as any }); expect(b.settings.get()).toMatchObject({ indexers: [], tmdbKey: '' });
  });
  it('finds services by their answers', async () => {
    const lan = '192.168.77.';
    const [ts, web, jk, qb, own] = await Promise.all([serve(() => ({ text: 'MatriX.137' })), serve(() => ({ text: '<html>router</html>' })),
      serve((r) => (r.path === '/UI/Login' ? { text: '<title>Jackett</title>' } : undefined)), serve(() => ({ text: '<title>qBittorrent WebUI</title>' })), serve(() => ({ text: 'MatriX.137' }))]);
    const c = core(platform({ [lan + '5:8090']: ts, [lan + '6:8090']: web, [lan + '5:9117']: jk, [lan + '7:8080']: qb, [lan + '2:8090']: own, '127.0.0.1:8090': own }, { localIps: async () => [lan + '2', '8.8.8.8'] }));
    const seen: string[] = []; let last = [0, 1];
    const r = await c.discovery.scan((f) => seen.push(f.kind), (...p) => { last = p; });
    expect(r.map((f) => f.url).sort()).toEqual([`http://${lan}2:8090`, `http://${lan}5:8090`, `http://${lan}5:9117`, `http://${lan}7:8080`]); // localhost is not repeated
    expect(seen).toHaveLength(4); expect(last[0]).toBe(last[1]);
    const ac = new AbortController(); ac.abort();
    expect(await c.discovery.scan(() => undefined, undefined, ac.signal)).toEqual([]);
  });
  it('passes settings and Google access to another device', async () => {
    const g = await google(); let payload = '';
    const hosts = { 'oauth2.googleapis.com': g.m, 'www.googleapis.com': g.m };
    const a = core(platform(hosts, { localIps: async () => ['192.168.77.2'], hostPairing: async (p) => { payload = p; return { code: '123456', expiresAt: 1, stop() { /* */ } }; } }), { ...GOOGLE, torrserverUrl: 'localhost:8090', omdbKey: 'O' });
    await connect(a);
    expect((await a.pairing.host()).code).toBe('123456');
    const h = await serve((r) => (r.path === '/homebox/hello' ? { json: { app: 'homebox', name: 'Mac' } } : r.json.code === '123456' ? { json: { payload } } : { status: 403 }));
    const b = core(platform({ ...hosts, '192.168.77.2:8097': h }, { localIps: async () => ['192.168.77.9'] }), { tmdbKey: 'mine' });
    expect(b.pairing.canHost()).toBe(false);
    expect(await message(b.pairing.receive('000000', '192.168.77.2'))).toMatch(/Неверный код/);
    expect(await message(b.pairing.receive('12'))).toMatch(/6 цифр/);
    await b.pairing.receive('123 456');
    expect(b.settings.get()).toMatchObject({ torrserverUrl: 'http://192.168.77.2:8090', omdbKey: 'O', tmdbKey: 'mine', syncEnabled: true });
    await wait(300);
    expect(b.sync.status().state).toBe('idle');
  });
});
