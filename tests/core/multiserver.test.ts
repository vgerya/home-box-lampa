import { describe, expect, it } from 'vitest';
import { createSettings } from '../../src/core/settings';
import type { Store } from '../../src/core/store';
import { cleanDoc, emptyDoc } from '../../src/core/merge';
import { pickActive, sameServer, serverId, unionServers, withLocalServers } from '../../src/core/servers';
import { H, type Reply, type Req, core, memory, message, platform, serve } from './helpers';

/** A TorrServer that answers /echo with its version and checks the password on everything else. */
function ts(o: { version?: string; pass?: string; down?: boolean; notTs?: boolean } = {}) {
  return serve((r: Req): Reply | void => {
    if (o.down) return { status: 502, text: 'Bad gateway' };
    if (r.path === '/echo') return { text: o.notTs ? '<html>router</html>' : o.version || 'MatriX.137' };
    if (o.pass && r.headers.authorization !== 'Basic ' + Buffer.from('admin:' + o.pass).toString('base64')) return { status: 401 };
    if (r.path === '/torrents') {
      if (r.json.action === 'list') return { json: [] };
      if (r.json.action === 'add') return { json: { hash: H('b') } };
      if (r.json.action === 'get') return { json: { hash: H('b'), title: 'x', stat: 3, file_stats: [{ id: 1, path: 'film.mkv', length: 5 }] } };
    }
  });
}
const closed = '127.0.0.1:1'; // nobody listens there

function memStore(init: Record<string, unknown> = {}): Store & { mem: Record<string, unknown> } {
  const mem: Record<string, unknown> = JSON.parse(JSON.stringify(init));
  return { mem, read: (k) => mem[k], write: (k, get) => { mem[k] = JSON.parse(JSON.stringify(get())); }, remove: (k) => { delete mem[k]; }, flush: () => undefined, dispose: () => undefined };
}
const box = (init?: Record<string, unknown>) => createSettings(memStore(init), () => undefined);

describe('list of servers', () => {
  it('migrates the single TorrServer of the older version into the list', () => {
    const s = box({ 'hb.settings': { torrserverUrl: { v: '192.168.1.5', t: 100 }, torrserverUser: { v: 'admin', t: 100 }, torrserverPass: { v: 'pw', t: 100 }, tmdbKey: { v: 'K', t: 5 } } });
    const g = s.get();
    expect(g.servers).toEqual([{ id: serverId('192.168.1.5'), name: 'TorrServer', url: '192.168.1.5', user: 'admin', pass: 'pw' }]);
    expect(g.activeServer).toBe(g.servers[0].id);
    expect([g.torrserverUrl, g.torrserverUser, g.torrserverPass, g.tmdbKey]).toEqual(['192.168.1.5', 'admin', 'pw', 'K']);
    // the old keys are gone from storage, the list keeps the old time stamp
    expect(Object.keys(s.stamped())).not.toContain('torrserverUrl');
    expect(s.stamped().servers.t).toBe(100);
  });

  it('two devices migrating the same server end up with one entry', () => {
    expect(serverId('192.168.1.5')).toBe(serverId('http://192.168.1.5:8090/'));
    expect(serverId('192.168.1.5', [serverId('192.168.1.5')])).not.toBe(serverId('192.168.1.5'));
    expect(sameServer('nas', 'http://NAS:8090')).toBe(true);
    expect(sameServer('nas', 'nas:9000')).toBe(false);
  });

  it('the old fields still work: they edit the active server or add the first one', () => {
    const s = box();
    s.set({ torrserverUrl: '10.0.0.2' });
    expect(s.get().servers).toHaveLength(1);
    s.set({ torrserverPass: 'x' });
    expect(s.get().servers[0]).toMatchObject({ url: '10.0.0.2', pass: 'x' });
    s.set({ torrserverUrl: '' });
    expect(s.get().servers).toEqual([]);
    expect(s.get().torrserverUrl).toBe('');
  });

  it('the active server is the chosen one, else the first enabled', () => {
    const a = { id: 'a', name: 'Дом', url: 'h1', user: '', pass: '' }, b = { id: 'b', name: 'Роутер', url: 'h2', user: '', pass: '' };
    expect(pickActive({ servers: [a, b], activeServer: 'b', offServers: [] })).toBe(b);
    expect(pickActive({ servers: [a, b], activeServer: 'b', offServers: ['b'] })).toBe(a);
    expect(pickActive({ servers: [a, b], activeServer: 'gone', offServers: [] })).toBe(a);
    expect(pickActive({ servers: [a], activeServer: '', offServers: ['a'] })).toBe(null);
  });

  it('add, rename, switch, disable here, remove; every call goes to the active server', async () => {
    const home = await ts(), router = await ts({ version: 'MatriX.135' });
    const c = core(platform());
    const h = c.servers.add({ name: 'Дом', url: home.url });
    expect(c.servers.add({ url: home.host + '/' }).id).toBe(h.id); // the same address is not added twice
    const r = c.servers.add({ name: 'Роутер', url: router.host });
    expect(c.servers.list().map((x) => [x.name, x.active, x.enabled])).toEqual([['Дом', true, true], ['Роутер', false, true]]);

    await c.torrserver.list();
    expect(home.hits('/torrents')).toHaveLength(1);
    c.servers.setActive(r.id);
    await c.torrserver.add('magnet:?xt=urn:btih:' + H('b'), { title: 'x' });
    expect(router.hits('/torrents').map((x) => x.json.action)).toEqual(['add']);
    expect(c.settings.get().torrserverUrl).toBe(router.host);

    c.servers.update(r.id, { name: 'Роутер на даче' });
    expect(c.servers.active()!.name).toBe('Роутер на даче');
    c.servers.setEnabled(r.id, false); // off on this device: the next enabled one serves
    expect(c.servers.active()!.id).toBe(h.id);
    c.servers.setActive(r.id); // choosing it turns it back on
    expect(c.servers.active()!.id).toBe(r.id);
    c.servers.remove(r.id);
    expect(c.servers.list().map((x) => x.name)).toEqual(['Дом']);
    expect(c.servers.active()!.id).toBe(h.id);
  });
});

describe('health', () => {
  it('online with latency and version; wrong password is not "offline"', async () => {
    const ok = await ts(), locked = await ts({ pass: 'right' }), html = await ts({ notTs: true });
    const c = core(platform());
    const a = c.servers.add({ name: 'Дом', url: ok.url });
    const b = c.servers.add({ name: 'Роутер', url: locked.url, user: 'admin', pass: 'wrong' });
    const d = c.servers.add({ name: 'Нет', url: closed });
    const e = c.servers.add({ name: 'Роутер', url: html.url });
    const ha = await c.servers.check(a.id);
    expect(ha).toMatchObject({ state: 'online', version: 'MatriX.137' });
    expect(ha.latency).toBeGreaterThan(0);
    expect(c.servers.health(a.id)).toBe(ha);
    const hb = await c.servers.check(b.id);
    expect(hb.state).toBe('auth');
    expect(hb.message).toMatch(/^Неверный пароль: TorrServer «Роутер»/);
    expect(await c.servers.check(d.id)).toMatchObject({ state: 'offline', message: expect.stringMatching(/Нет связи: TorrServer «Нет» недоступен/) });
    expect((await c.servers.check(e.id)).state).toBe('wrong');
    c.servers.update(b.id, { pass: 'right' });
    expect(c.servers.health(b.id)).toBeUndefined(); // a new password makes the old verdict stale
    expect((await c.servers.check(b.id)).state).toBe('online');
    const old = await ts({ version: '1.1.77' });
    expect((await c.servers.check(c.servers.add({ url: old.url }).id)).state).toBe('old');
  });

  it('a real call that fails marks the server and keeps the distinct password error', async () => {
    const locked = await ts({ pass: 'right' });
    const c = core(platform());
    const s = c.servers.add({ url: locked.url, user: 'admin', pass: 'bad' });
    expect(await message(c.torrserver.list())).toMatch(/^Неверный пароль/);
    expect(c.servers.health(s.id)!.state).toBe('auth');
    let events = 0;
    c.on('servers', () => events++);
    c.servers.update(s.id, { url: closed });
    expect(await message(c.torrserver.list())).toMatch(/недоступен/);
    expect(c.servers.health(s.id)!.state).toBe('offline');
    expect(events).toBeGreaterThan(0);
  });

  it('offers another working server, the fastest one, and never switches by itself', async () => {
    const slow = serve((r) => (r.path === '/echo' ? { text: 'MatriX.137', delay: 150 } : { json: [] }));
    const fast = await ts();
    const c = core(platform());
    const dead = c.servers.add({ name: 'Дом', url: closed });
    c.servers.add({ name: 'Дача', url: (await slow).url });
    const f = c.servers.add({ name: 'Роутер', url: fast.url });
    const off = c.servers.add({ name: 'Выключен', url: fast.host + '/x' });
    c.servers.setEnabled(off.id, false);
    expect(await message(c.torrserver.list())).toMatch(/недоступен/);
    const alt = await c.servers.alternative();
    expect(alt!.server.id).toBe(f.id);
    expect(alt!.health.state).toBe('online');
    expect(c.servers.active()!.id).toBe(dead.id); // still the chosen one
    c.servers.setActive(f.id);
    expect(await c.servers.alternative()).toMatchObject({ server: { name: 'Дача' } });
    c.servers.remove(dead.id); c.servers.remove(c.servers.list()[0].id);
    expect(await c.servers.alternative()).toBe(null);
  });

  it('resume on another server adds the same torrent there; the position lives in the library', async () => {
    const a = await ts(), b = await ts();
    const c = core(platform());
    const card = { type: 'movie' as const, id: 'tmdb:1', title: 'Фильм' };
    c.servers.add({ name: 'Дом', url: a.url });
    const r = c.servers.add({ name: 'Роутер', url: b.url });
    c.library.saveProgress({ card, position: 1234, duration: 6000, hash: H('b'), fileIndex: 1, link: 'magnet:?xt=urn:btih:' + H('b') });
    c.servers.setActive(r.id);
    const e = c.library.continueWatching()[0];
    const hash = await c.torrserver.add(e.link!, { title: 'Фильм', card, save: true });
    const st = await c.torrserver.waitFiles(hash);
    expect(b.hits('/torrents').map((x) => x.json.action)).toEqual(['add', 'get']);
    expect(c.torrserver.streamUrl(hash, st.files[0])).toMatch(new RegExp('^' + b.url));
    expect(c.library.progress(card)!.position).toBe(1234);
  });
});

describe('sync of the list', () => {
  const T = (o: Record<string, unknown>) => JSON.parse(JSON.stringify(o));
  it('the list travels, the active server and "off here" do not', () => {
    const a = box(), b = box();
    a.set({ torrserverUrl: '192.168.1.5' });
    a.set({ servers: a.get().servers.concat({ id: 'r', name: 'Роутер', url: '192.168.1.1', user: '', pass: 'p' }) });
    a.set({ activeServer: 'r', offServers: [a.get().servers[0].id] });
    b.applyStamped(T(a.stamped()));
    expect(b.get().servers.map((x) => x.name)).toEqual(['TorrServer', 'Роутер']);
    expect(b.get().activeServer).toBe('');
    expect(b.get().offServers).toEqual([]);
    expect(b.get().torrserverUrl).toBe('192.168.1.5');
    expect(a.get().torrserverUrl).toBe('192.168.1.1');
  });

  it('a removal reaches every device; localhost servers stay on their device', () => {
    const a = box(), b = box();
    a.set({ servers: [{ id: 'h', name: 'Дом', url: '192.168.1.5', user: '', pass: '' }, { id: 'r', name: 'Роутер', url: '192.168.1.1', user: '', pass: '' }] });
    b.applyStamped(T(a.stamped()));
    b.set({ servers: b.get().servers.concat({ id: 'me', name: 'Это устройство', url: 'localhost:8090', user: '', pass: '' }) });
    expect(b.stamped().servers.v).toHaveLength(2); // localhost is cut out of what leaves the device
    b.set({ servers: b.get().servers.filter((x) => x.id !== 'r') });
    a.applyStamped(T(b.stamped()));
    expect(a.get().servers.map((x) => x.id)).toEqual(['h']);
    a.set({ servers: a.get().servers.concat({ id: 'n', name: 'Новый', url: '10.0.0.9', user: '', pass: '' }) });
    b.applyStamped(T(a.stamped()));
    expect(b.get().servers.map((x) => x.id)).toEqual(['h', 'n', 'me']);
    const doc = emptyDoc();
    doc.settings.servers = { v: [{ id: 'x', name: 'x', url: '127.0.0.1:8090' }, { id: 'y', name: 'y', url: 'nas' }], t: 5 };
    expect((cleanDoc(doc).settings.servers.v as { id: string }[]).map((x) => x.id)).toEqual(['y']);
    expect(withLocalServers([], [{ id: 'q', name: '', url: 'localhost', user: '', pass: '' }]).map((x) => x.id)).toEqual(['q']);
  });

  it('a device on the old version still hands its server over', () => {
    const b = box();
    b.applyStamped({ torrserverUrl: { v: '192.168.1.7', t: 9 }, torrserverPass: { v: 'p', t: 9 } });
    expect(b.get().servers).toMatchObject([{ url: '192.168.1.7', pass: 'p' }]);
    b.applyStamped({ torrserverUrl: { v: '192.168.1.8', t: 10 } }); // once there is a list, the old fields are ignored
    expect(b.get().servers).toHaveLength(1);
  });

  it('settings files: the old format migrates, a new one is merged, nothing of ours is lost', () => {
    const s = box();
    s.set({ servers: [{ id: 'h', name: 'Дом', url: '192.168.1.5', user: '', pass: '' }] });
    s.importJson(JSON.stringify({ app: 'homebox', settings: { servers: [{ id: 'z', name: 'Дом новый', url: 'http://192.168.1.5:8090', user: 'u', pass: 'p' }, { id: 'r', name: 'Роутер', url: '192.168.1.1' }], torrserverUrl: 'ignored' } }));
    expect(s.get().servers.map((x) => [x.id, x.name, x.user])).toEqual([['h', 'Дом новый', 'u'], ['r', 'Роутер', '']]);
    const exp = JSON.parse(s.exportJson()).settings;
    expect(exp.servers).toHaveLength(2);
    expect(exp).not.toHaveProperty('torrserverUrl');
    expect(exp).not.toHaveProperty('activeServer');
    const old = box();
    old.importJson(JSON.stringify({ app: 'homebox', settings: { torrserverUrl: '10.1.1.1', torrserverUser: 'a', torrserverPass: 'b' } }));
    expect(old.get().servers).toMatchObject([{ url: '10.1.1.1', user: 'a', pass: 'b' }]);
    expect(unionServers([], [])).toEqual([]);
  });

  it('two Core devices: the list comes through storage, the active choice survives a restart', () => {
    const st = memory();
    const a = core(platform(), {}, st);
    a.servers.add({ name: 'Дом', url: '192.168.1.5' });
    const r = a.servers.add({ name: 'Роутер', url: '192.168.1.1' });
    a.servers.setActive(r.id);
    a.dispose!();
    const again = core(platform(), {}, st);
    expect(again.servers.active()!.name).toBe('Роутер');
  });
});
