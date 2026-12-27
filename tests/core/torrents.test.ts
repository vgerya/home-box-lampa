import { expect, it } from 'vitest';
import { parseTorznab } from '../../src/core/torrents';
import type { Settings } from '../../src/core/types';
import { H, core, fargo, matrix, platform, serve } from './helpers';

const ix = (kind: 'jackett' | 'prowlarr' | 'torrserver' | 'archive', url = '', apiKey = 'APIKEY'): Settings['indexers'][number] => ({ id: kind, kind, name: kind, url, apiKey, enabled: true });
const jr = (Title: string, more = {}) => ({ Title, Tracker: 'T', Size: 1e9, Seeders: 5, Peers: 8, Link: 'http://j/dl/' + encodeURIComponent(Title), ...more });

it('merges sources, dedupes by hash, drops unrelated releases, reports partial errors', async () => {
  const j = await serve((r) => (r.path === '/api/v2.0/indexers/all/results' && r.query.get('apikey') === 'APIKEY' ? { json: { Results: [
    jr('Матрица / The Matrix (1999) BDRip 1080p | D', { InfoHash: H('A'), Seeders: 50, Peers: 60 }),
    jr('The.Matrix.1999.2160p.UHD.BluRay.x265'), jr('The Matrix Reloaded (2003) BDRip'), jr('Матрица: Перезагрузка / The Matrix Reloaded (2003)'),
    jr('The Matrix Revisited Soundtrack 1999 FLAC'), jr('Анимация про Матрицу S01E02'), jr('Матрица (1999) DVDRip', { Link: 'javascript:alert(1)' }),
  ], Indexers: [{ Name: 'Good', Status: 2 }, { Name: 'Bad', Status: 1, Error: 'http://x?passkey=SECRET' }] } } : { status: 401 }));
  const p = await serve((r) => (r.headers['x-api-key'] === 'APIKEY' ? { json: [
    { title: 'The Matrix 1999 1080p BluRay', indexer: 'P', size: 2e9, seeders: 10, leechers: 1, infoHash: H('a'), guid: `magnet:?xt=urn:btih:${H('a')}`, downloadUrl: 'http://p/dl', protocol: 'torrent' },
    { title: 'The Matrix 1999 usenet', protocol: 'usenet', downloadUrl: 'http://p/nzb' }] } : { status: 401 }));
  const c = core(platform(), { indexers: [ix('jackett', j.url), ix('prowlarr', p.url), { ...ix('jackett', 'http://127.0.0.1:1'), id: 'dead', name: 'Мёртвый' }] });
  const r = await c.torrents.search({ card: matrix });
  expect(r.results.map((x) => x.title)).toEqual(['Матрица / The Matrix (1999) BDRip 1080p | D', 'The.Matrix.1999.2160p.UHD.BluRay.x265']);
  expect(r.results[0]).toMatchObject({ seeders: 50, leechers: 10, infoHash: H('a'), key: H('a'), link: `magnet:?xt=urn:btih:${H('a')}` });
  expect(r.errors.map((e) => e.source).sort()).toEqual(['jackett: Bad', 'Мёртвый']);
  expect(JSON.stringify(r.errors)).not.toMatch(/SECRET|APIKEY/);
  expect(j.log.map((x) => x.query.get('Query')).sort()).toEqual(['The Matrix 1999', 'Матрица 1999']);
  expect(j.log[0].query.getAll('Category[]')).toEqual(['2000', '5000']);
  expect(p.log[0].query.getAll('categories')).toEqual(['2000', '5000']);
});

it('series: season filter, packs, other shows', async () => {
  const j = await serve(() => ({ json: { Results: [
    jr('Фарго / Fargo / Сезон: 2 / Серии: 1-10 из 10 [2015, WEB-DL 1080p] LostFilm'), jr('Fargo.S01-S05.1080p', { Seeders: 99 }), jr('Fargo S03 720p'),
    jr('Fargo (1996) BDRip 1080p'), jr('Fargo Complete Series 720p', { Seeders: 500 }), jr('Wells Fargo Documentary S02'), jr('Fargo.S02E05.720p.HDTV', { Seeders: 7 })] } }));
  const c = core(platform(), { indexers: [ix('jackett', j.url)] });
  const r = await c.torrents.search({ card: fargo, season: 2 });
  expect(r.results.map((x) => x.title)).toEqual(['Fargo.S01-S05.1080p', 'Fargo.S02E05.720p.HDTV', 'Фарго / Fargo / Сезон: 2 / Серии: 1-10 из 10 [2015, WEB-DL 1080p] LostFilm', 'Fargo Complete Series 720p']);
  expect(j.log.map((x) => x.query.get('Query')).sort()).toEqual(['Fargo S02', 'Фарго']);
  const t = await c.torrents.search({ card: fargo, text: 'любой запрос' });
  expect(t.results).toHaveLength(7);
});

it('Internet Archive: public domain films only, official links, direct playback', async () => {
  const a = await serve((r) => {
    if (r.path === '/advancedsearch.php') return { json: { response: { docs: [
      { identifier: 'his_girl_friday', title: 'His Girl Friday', year: '1940', btih: H('b'), item_size: 4727178244, downloads: 5 }, { identifier: '../evil', title: 'His Girl Friday' }] } } };
    if (r.path === '/metadata/his_girl_friday') return { json: { files: [
      { name: 'a.mpeg', source: 'original', size: '9' }, { name: 'a.mp4', source: 'derivative', original: 'a.mpeg', height: '480', size: '5' }, { name: 'a_512kb.mp4', source: 'derivative', original: 'a.mpeg', height: '240', size: '3' }] } };
  });
  const c = core(platform({ 'archive.org': a }));
  const card = { type: 'movie' as const, id: 'tmdb:3085', title: 'Его девушка Пятница', originalTitle: 'His Girl Friday', year: 1940 };
  const r = await c.torrents.search({ card });
  expect(r.errors).toEqual([]);
  expect(r.results).toHaveLength(1);
  expect(r.results[0]).toMatchObject({ link: 'https://archive.org/download/his_girl_friday/his_girl_friday_archive.torrent', infoHash: H('b'), webSeed: true, seeders: 0 });
  expect(a.log[0].query.get('q')).toMatch(/licenseurl:\*publicdomain\*/);
  const items = await c.torrents.directPlay!(r.results[0], card);
  expect(items.map((x) => x.url)).toEqual(['https://archive.org/download/his_girl_friday/a.mp4']);
  expect((await c.torrents.search({ card: fargo })).results).toEqual([]);
});

it('TorrServer search and connection tests', async () => {
  const t = await serve((r) => {
    if (r.path === '/search/') return { json: [{ Title: 'Матрица / The Matrix (1999) WEB-DL 1080p', Size: '14.5 GB', Seed: 3, Peer: 1, Magnet: `magnet:?xt=urn:btih:${H('c')}`, Tracker: 'rutor', CreateDate: '2020-01-01T00:00:00Z' }] };
    if (r.path === '/torznab/search/') return { status: 400, json: [] };
    if (r.path === '/settings') return { json: { EnableRutorSearch: true } };
  });
  const c = core(platform(), { torrserverUrl: t.url, indexers: [ix('torrserver')] });
  const r = await c.torrents.search({ card: matrix });
  expect(r.results[0].size).toBe(Math.round(14.5 * 1024 ** 3));
  expect(await c.torrents.test(ix('torrserver'))).toMatchObject({ ok: true });

  const j = await serve((q) => (q.query.get('apikey') === 'APIKEY' ? { text: '<indexers><indexer id="a" configured="true"/><indexer id="b"/></indexers>' }
    : { text: '<?xml version="1.0"?><error code="100" description="Invalid API Key"/>', status: 401 }));
  expect(await c.torrents.test(ix('jackett', j.url))).toEqual({ ok: true, info: 'Jackett подключён, трекеров: 2' });
  expect(await c.torrents.test(ix('jackett', j.url, 'WRONG'))).toEqual({ ok: false, message: 'Неверный API-ключ' });
});

it('parses Torznab XML', () => {
  const [r] = parseTorznab(`<rss><channel><item><title><![CDATA[A & B 1080p]]></title><jackettindexer id="x">X</jackettindexer><size>100</size><link>http://j/dl?a=1&amp;b=2</link>
    <pubDate>Sat, 14 Mar 2015 17:10:42 -0400</pubDate><enclosure url="http://j/dl?a=1&amp;b=2" length="100" type="application/x-bittorrent"/>
    <torznab:attr name="seeders" value="4"/><torznab:attr name="peers" value="6"/></item></channel></rss>`);
  expect(r).toMatchObject({ title: 'A & B 1080p', link: 'http://j/dl?a=1&b=2', seeders: 4, leechers: 2, tracker: 'X', size: 100 });
});
