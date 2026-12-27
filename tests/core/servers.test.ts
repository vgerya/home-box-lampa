import { expect, it } from 'vitest';
import { parseM3u } from '../../src/core/m3u';
import { endpoint, normHash } from '../../src/core/util';
import { H, type Reply, type Req, core, fargo, matrix, message, platform, serve } from './helpers';

const AUTH = 'Basic ' + Buffer.from('юзер:p@ss').toString('base64');
function torr(o: { auth?: boolean; readonly?: boolean; files?: any[]; polls?: number } = {}) {
  const state: any = { polls: 0, sets: { CacheSize: 67108864, PreloadCache: 50, ReaderReadAHead: 95, ConnectionsLimit: 25, DownloadRateLimit: 500, UploadRateLimit: 0, ForceEncrypt: true, FutureField: { a: [1] }, SslPort: 8091 }, viewed: [{ hash: H('a'), file_index: 2, timecode: 61.5 }] };
  return serve((r: Req): Reply | void => {
    if (r.path === '/echo') return { text: 'MatriX.137' };
    if (o.auth && r.headers.authorization !== AUTH) return { status: 401 };
    if (r.path === '/torrents') {
      if (r.json.action === 'add') return r.json.link === 'http://bad/x.torrent' ? { status: 400, json: { error: 'x' } } : { json: { hash: H('A'), stat: 1, stat_string: 'Torrent getting info', title: r.json.title } };
      if (r.json.action === 'get') {
        if (r.json.hash !== H('a')) return { status: 404 };
        const ready = ++state.polls > (o.polls || 0);
        return { json: { hash: H('a'), title: 'Фарго', name: 'Fargo.S02', stat: 3, data: JSON.stringify({ homebox: fargo }), torrent_size: 10, download_speed: 5, active_peers: 3, connected_seeders: 2,
          ...(ready ? { file_stats: o.files || [{ id: 1, path: 'Fargo.S02/Sample/sample.mkv', length: 1000 }, { id: 2, path: 'Fargo.S02/Fargo.S02E10.mkv', length: 5 }, { id: 3, path: 'Fargo.S02/Fargo.S02E02.mkv', length: 5 }, { id: 4, path: 'Fargo.S02/info.txt', length: 5 }] } : {}) } };
      }
      if (r.json.action === 'list') return { json: [{ hash: H('a'), title: 'T', stat: 5 }] };
      return {};
    }
    if (r.path === '/viewed') return r.json.action === 'list' ? { json: state.viewed } : {};
    if (r.path === '/settings') { if (r.json.action === 'set' && !o.readonly) state.sets = r.json.sets; return r.json.action === 'get' ? { json: state.sets } : {}; }
    if (r.path.indexOf('/stream/') === 0) return {};
  });
}

it('TorrServer: add, wait for files, viewed marks, stream URL', async () => {
  const t = await torr({ auth: true, polls: 1 });
  const c = core(platform(), { torrserverUrl: t.host, torrserverUser: 'юзер', torrserverPass: 'p@ss' });
  expect(await c.torrserver.test()).toEqual({ ok: true, info: 'TorrServer MatriX.137' });
  const hash = await c.torrserver.add('magnet:?xt=urn:btih:' + H('a'), { title: 'Фарго', card: fargo });
  expect(hash).toBe(H('a'));
  expect(t.log.filter((r) => r.json && r.json.action === 'add')[0].json).toMatchObject({ save_to_db: false, title: 'Фарго' });
  const ticks: number[] = [];
  const s = await c.torrserver.waitFiles(hash, (x) => ticks.push(x.files.length));
  expect(ticks).toEqual([0, 2]);
  expect(s.files.map((f) => [f.index, f.season, f.episode, f.viewedAt, f.timecode])).toEqual([[3, 2, 2, undefined, undefined], [2, 2, 10, 1, 61.5]]);
  expect(s.card).toMatchObject({ id: fargo.id });
  expect(c.torrserver.streamUrl(hash, s.files[0])).toBe(`${t.url}/stream/Fargo.S02E02.mkv?link=${H('a')}&index=3&play`); // no password inside
  await c.torrserver.preload(hash, s.files[0]);
  expect(t.log[t.log.length - 1].query.has('preload')).toBe(true);
  expect((await c.torrserver.list())[0].state).toBe('Сохранён');

  c.library.saveProgress({ card: fargo, season: 2, episode: 10, position: 95, duration: 100, hash, fileIndex: 2 });
  await new Promise((r) => setTimeout(r, 50));
  expect(t.hits('/viewed').map((r) => r.json).filter((j) => j.action === 'set')).toEqual([{ action: 'set', hash, file_index: 2, timecode: 95 }]);
});

it('TorrServer: clear errors', async () => {
  const t = await torr({ auth: true });
  const c = core(platform(), { torrserverUrl: t.host, torrserverUser: 'x', torrserverPass: 'SECRET' });
  expect(await c.torrserver.test()).toEqual({ ok: false, message: 'TorrServer не принял логин или пароль' });
  expect(await c.torrserver.test('127.0.0.1:1')).toMatchObject({ ok: false, message: expect.stringMatching(/недоступен по адресу 127\.0\.0\.1:1/) });
  expect(await message(core(platform()).torrserver.list())).toMatch(/Не указан адрес/);
  const open = await torr({ files: [{ id: 1, path: 'a.txt', length: 1 }] });
  const d = core(platform(), { torrserverUrl: open.url });
  expect(await message(d.torrserver.add('http://bad/x.torrent', { title: 'x' }))).toMatch(/\.torrent/);
  expect(await message(d.torrserver.waitFiles(H('a')))).toMatch(/нет видеофайлов/);
  expect(await message(d.torrserver.status(H('f')))).toMatch(/больше нет/);
  const ac = new AbortController();
  const slow = await torr({ polls: 99 });
  const p = core(platform(), { torrserverUrl: slow.url }).torrserver.waitFiles(H('a'), () => ac.abort(), ac.signal);
  await expect(p).rejects.toMatchObject({ name: 'AbortError' });
});

it('TorrServer boost touches only speed fields', async () => {
  const t = await torr();
  const c = core(platform(), { torrserverUrl: t.url });
  expect(await c.torrserver.boost()).toMatchObject({ ok: true });
  const sent = t.log.filter((r) => r.json && r.json.action === 'set')[0].json.sets;
  expect(sent).toEqual({ CacheSize: 268435456, PreloadCache: 13, ReaderReadAHead: 95, ConnectionsLimit: 100, DownloadRateLimit: 0, UploadRateLimit: 0, ForceEncrypt: true, FutureField: { a: [1] }, SslPort: 8091 });
  expect((await c.torrserver.boost() as any).info).toMatch(/Уже настроено/);
  const ro = await torr({ readonly: true });
  expect(await core(platform(), { torrserverUrl: ro.url }).torrserver.boost()).toMatchObject({ ok: false, message: expect.stringMatching(/только чтение/) });
});

function qbit(v: '4' | '5', o: { alt?: boolean; key?: string; csrf?: boolean } = {}) {
  const st: any = { alt: o.alt ? 1 : 0, sid: 'abc', torrents: [
    { hash: H('a'), name: 'Fargo.S02', progress: 0.5, size: 100, dlspeed: 10, upspeed: 1, eta: 60, num_seeds: 4, num_leechs: 2, ratio: 0.1, state: v === '5' ? 'stoppedDL' : 'pausedDL', magnet_uri: 'magnet:?xt=urn:btih:' + H('a'), save_path: '/dl', added_on: 1 },
    { hash: H('b'), name: 'Done', progress: 1, size: 100, eta: 8640000, ratio: 2, state: 'stalledUP', save_path: '/dl', content_path: '/dl/Done.mkv', added_on: 2 }] };
  const s = serve((r) => {
    const p = r.path.replace('/api/v2/', '');
    if (o.csrf) return { status: 401, text: 'Unauthorized' };
    if (o.key) { if (r.headers.authorization !== 'Bearer ' + o.key) return { status: 401 }; } else if (p === 'auth/login') {
      if (r.form.get('password') !== 'pass') return v === '5' ? { status: 401 } : { text: 'Fails.' };
      return { status: v === '5' ? 204 : 200, text: v === '5' ? '' : 'Ok.', headers: { 'Set-Cookie': (v === '5' ? 'QBT_SID_8080=' : 'SID=') + st.sid + '; HttpOnly; SameSite=Strict; path=/' } };
    } else if ((r.headers.cookie || '').indexOf('SID' + (v === '5' ? '_8080' : '') + '=' + st.sid) < 0) return { status: 403, text: 'Forbidden' };
    if (p === 'app/version') return { text: v === '5' ? 'v5.2.0' : 'v4.6.7' };
    if (p === 'app/webapiVersion') return { text: v === '5' ? '2.13.0' : '2.9.3' };
    if (p === 'torrents/info') { const h = r.query.get('hashes'); return { json: st.torrents.filter((t: any) => !h || t.hash === h) }; }
    if (p === 'torrents/add') { st.torrents.push({ hash: H('c'), name: 'New', progress: 0, state: 'metaDL', added_on: 3 }); return { text: 'Ok.' }; }
    if (p === 'torrents/createCategory') return { status: 409 };
    if (p === 'torrents/files') return { json: [{ index: 0, name: 'Fargo.S02/Fargo.S02E01.mkv', size: 5, progress: 1 }, { index: 1, name: 'Fargo.S02/Fargo.S02E02.mkv', size: 5, progress: 0.2 }, { index: 2, name: 'Fargo.S02/a.srt', size: 1, progress: 1 }] };
    if (p === (v === '5' ? 'torrents/stop' : 'torrents/pause') || p === (v === '5' ? 'torrents/start' : 'torrents/resume') || p === 'torrents/delete') return {};
    if (p === 'app/preferences') return { json: { dl_limit: 1024, up_limit: 0, max_connec: 100, max_connec_per_torrent: -1, queueing_enabled: true, max_active_downloads: 3, max_active_uploads: 3, max_active_torrents: 50, dont_count_slow_torrents: false, encryption: 1, web_ui_port: 8080, scheduler_enabled: true } };
    if (p === 'app/setPreferences') return {};
    if (p === 'transfer/speedLimitsMode') return { text: String(st.alt) };
    if (p === 'transfer/toggleSpeedLimitsMode') { st.alt = 1 - st.alt; return {}; }
  });
  return s.then((m) => ({ ...m, st }));
}

it.each(['4', '5'] as const)('qBittorrent v%s: session, list, pause, add, boost', async (v) => {
  const q = await qbit(v, { alt: true });
  const c = core(platform(), { qbitUrl: q.host, qbitUser: 'admin', qbitPass: 'pass' });
  expect(await c.downloads.test()).toMatchObject({ ok: true });
  const l = await c.downloads.list();
  expect(l.map((d) => [d.name, d.state, d.eta])).toEqual([['Done', 'done', undefined], ['Fargo.S02', 'paused', undefined]]);
  await c.downloads.pause(H('a')); await c.downloads.resume(H('a'));
  const names = q.log.map((r) => r.path);
  expect(names).toContain('/api/v2/torrents/' + (v === '5' ? 'stop' : 'pause'));
  expect(names).toContain('/api/v2/torrents/' + (v === '5' ? 'start' : 'resume'));

  q.st.sid = 'renewed'; // the session expires: one silent login
  await c.downloads.add('http://jackett/dl/1.torrent', matrix);
  const add = q.hits('/api/v2/torrents/add').pop()!;
  expect([add.form.get('urls'), add.form.get('category'), add.headers.referer]).toEqual(['http://jackett/dl/1.torrent', 'homebox', q.url + '/']);
  expect((await c.downloads.list())[0].card).toMatchObject({ id: matrix.id });
  expect((await c.downloads.files(H('a'))).map((f) => [f.season, f.episode])).toEqual([[2, 1], [2, 2]]);
  await c.downloads.remove(H('a'), true);
  expect(q.hits('/api/v2/torrents/delete')[0].form.get('deleteFiles')).toBe('true');

  const b = await c.downloads.boost();
  expect(b).toMatchObject({ ok: true, info: expect.stringMatching(/расписание/) });
  expect(JSON.parse(q.hits('/api/v2/app/setPreferences')[0].form.get('json')!)).toEqual({ dl_limit: 0, max_connec: 500, max_active_downloads: 8, max_active_uploads: 8, dont_count_slow_torrents: true });
  expect(q.st.alt).toBe(0);
});

it('qBittorrent: API key, clear errors, play through TorrServer, local files', async () => {
  const key = 'qbt_' + 'k'.repeat(28);
  const q = await qbit('5', { key });
  const t = await torr();
  const c = core(platform({}, { id: 'mac' }), { qbitUrl: q.url, qbitPass: key, torrserverUrl: t.url });
  const d = (await c.downloads.list()).filter((x) => x.hash === H('a'))[0];
  expect(q.hits('/api/v2/auth/login')).toHaveLength(0);
  expect(await c.downloads.play(d)).toBe(H('a'));
  expect(t.log.filter((r) => r.json)[0].json.link).toBe('magnet:?xt=urn:btih:' + H('a'));
  expect((await c.downloads.localFiles!(d)).map((x) => x.url)).toEqual(['file:///dl/Fargo.S02/Fargo.S02E01.mkv']); // finished files only

  const q4 = await qbit('4');
  expect(await core(platform(), { qbitUrl: q4.url, qbitUser: 'a', qbitPass: 'SECRET' }).downloads.test()).toEqual({ ok: false, message: 'Неверный логин или пароль qBittorrent' });
  expect(await core(platform(), { qbitUrl: q4.url }).downloads.test()).toMatchObject({ ok: false, message: expect.stringMatching(/белого списка/) });
  const blocked = await qbit('5', { csrf: true });
  expect(await core(platform(), { qbitUrl: blocked.url, qbitUser: 'a', qbitPass: 'b' }).downloads.test()).toMatchObject({ ok: false, message: expect.stringMatching(/CSRF/) });
});

it('playlists', async () => {
  const text = '\uFEFF#EXTM3U\r\n#EXTINF:-1 tvg-name="One" tvg-logo="http://l/1.png" group-title="Новости, спорт",Канал, первый\r\nhttp://s/1.m3u8\r\n#EXTINF:0,Два\n#EXTGRP:Кино\nstreams/2.ts|User-Agent=x\n#EXTINF:-1 tvg-name="Три",\nhttp://s/1.m3u8\njavascript:alert(1)\n';
  const xs = parseM3u(text, 'http://h/a/list.m3u');
  expect(xs.map((x) => [x.name, x.group, x.url, x.logo])).toEqual([['Канал, первый', 'Новости, спорт', 'http://s/1.m3u8', 'http://l/1.png'], ['Два', 'Кино', 'http://h/a/streams/2.ts', undefined], ['Три', undefined, 'http://s/1.m3u8', undefined]]);
  expect(new Set(xs.map((x) => x.id)).size).toBe(3);
  const m = await serve((r) => (r.path === '/ok.m3u' ? { text } : { status: 404 }));
  const c = core(platform(), { playlists: [{ id: '1', name: 'A', url: m.url + '/ok.m3u' }, { id: '2', name: 'B', url: m.url + '/no' }] });
  expect(await c.channels.list()).toHaveLength(3);
  c.settings.set({ playlists: [{ id: '2', name: 'B', url: m.url + '/no' }] });
  expect(await message(c.channels.list())).toMatch(/«B» не загрузился/);
});

it('addresses and hashes', () => {
  const b = (s: string) => { const e = endpoint(s, 8090); return e && e.base; };
  expect(['192.168.1.5', 'nas', 'http://192.168.1.5/', 'https://ts.example.com', 'http://ts.example.com', 'ts.local:80/x/', ' 10.0.0.2:9000 ', '', 'ftp://x'].map(b))
    .toEqual(['http://192.168.1.5:8090', 'http://nas:8090', 'http://192.168.1.5:8090', 'https://ts.example.com', 'http://ts.example.com', 'http://ts.local/x', 'http://10.0.0.2:9000', null, null]);
  expect(endpoint('http://u:p%40@h:1', 1)).toEqual({ base: 'http://h:1', user: 'u', pass: 'p@' });
  expect(normHash('MFRGGZDFMZTWQ2LKNNWG23TPOBYXE43U')).toBe(Buffer.from('abcdefghijklmnopqrst').toString('hex'));
});

it('an HTML page is not a playlist, a plain list of links and a bare #EXTM3U with relative links are', () => {
  expect(parseM3u('<!doctype html>\n<html>login</html>\nplease sign in', 'http://h/x.m3u')).toEqual([]);
  expect(parseM3u('http://h/a.m3u8\nhttp://h/b.ts', 'http://h/x.m3u').length).toBe(2);
  expect(parseM3u('#EXTM3U\nlive/a.m3u8', 'http://h/x.m3u')[0].url).toBe('http://h/live/a.m3u8');
});
