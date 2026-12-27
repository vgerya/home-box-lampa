import { describe, expect, it } from 'vitest';
import { aheadBytes, buildStats, fileRange, formatPair, formatSize, formatSpeed, loadedSegments, mergeSegs, parseCache, parseStatus, percent, pieceSpan, piecesOf, statsLine, statsRows, statsSource } from '../../src/platform/player/stats';
import { tsTarget } from '../../src/platform/player/chapters';
import type { HttpRequest, HttpResponse } from '../../src/core/types';

const HASH = '0123456789abcdef0123456789abcdef01234567';
const MB = 1048576, GB = 1073741824;
const STATUS = {
  title: 'x', hash: HASH, stat: 3, stat_string: 'Torrent working',
  download_speed: 4.2 * MB, upload_speed: 120 * 1024, active_peers: 12, total_peers: 52, pending_peers: 5, connected_seeders: 37, half_open_peers: 2,
  loaded_size: 1.3 * GB, preloaded_bytes: 30 * MB, preload_size: 32 * MB, torrent_size: 4.7 * GB, bytes_read_data: 1,
  file_stats: [{ id: 2, path: 'b.mkv', length: 300 }, { id: 1, path: 'a.mkv', length: 250 }, { id: 3, path: 'c.mkv', length: 450 }],
};

describe('parseStatus', () => {
  it('reads numbers and sorts files by id', () => {
    const t = parseStatus(JSON.stringify(STATUS))!;
    expect(t.speed).toBe(4.2 * MB); expect(t.seeds).toBe(37); expect(t.peers).toBe(12); expect(t.totalPeers).toBe(52); expect(t.stat).toBe(3);
    expect(t.files.map((f) => f.id)).toEqual([1, 2, 3]);
  });
  it('is defensive', () => {
    expect(parseStatus('not json')).toBeNull();
    expect(parseStatus(null)).toBeNull();
    expect(parseStatus([1, 2])).toBeNull();
    expect(parseStatus({ foo: 1 })).toBeNull();
    const t = parseStatus({ torrent_size: '100', download_speed: 'x', file_stats: [null, { id: 'a' }, { id: 1, length: -5 }, { id: 2, length: '10' }] })!;
    expect(t.size).toBe(100); expect(t.speed).toBe(0); expect(t.seeds).toBeNaN();
    expect(t.files).toEqual([{ id: 2, length: 10 }]);
  });
});

describe('parseCache', () => {
  it('keeps completed pieces only, by Id or by key', () => {
    const c = parseCache({ Capacity: 1000, Filled: 400, PiecesLength: 100, PiecesCount: 10, Pieces: { '5': { Id: 5, Completed: true }, '2': { Completed: true }, '3': { Id: 3, Completed: false, Size: 50 }, x: null }, Readers: [{ Start: 0, End: 500, Reader: 210 }, {}] })!;
    expect(c.done).toEqual([2, 5]); expect(c.readers).toEqual([210]); expect(c.pieceLen).toBe(100); expect(c.capacity).toBe(1000);
  });
  it('null without a piece size; an empty Pieces is fine', () => {
    expect(parseCache({ Pieces: {} })).toBeNull();
    expect(parseCache('<html>')).toBeNull();
    expect(parseCache({ PiecesLength: 16, Pieces: null })!.done).toEqual([]);
  });
});

describe('file range → pieces → segments', () => {
  const files = parseStatus(STATUS)!.files;
  it('offset is the sum of the files before it', () => {
    expect(fileRange(files, 1)).toEqual({ off: 0, len: 250 });
    expect(fileRange(files, 2)).toEqual({ off: 250, len: 300 });
    expect(fileRange(files, 3)).toEqual({ off: 550, len: 450 });
    expect(fileRange(files, 9)).toBeNull();
    expect(fileRange([], 1, 1000)).toEqual({ off: 0, len: 1000 });
    expect(fileRange([{ id: 1, length: 77 }], 5)).toEqual({ off: 0, len: 77 });
  });
  it('piece span covers partial pieces at both ends', () => {
    expect(pieceSpan({ off: 250, len: 300 }, 100)).toEqual({ first: 2, last: 5 });
    expect(pieceSpan({ off: 0, len: 100 }, 100)).toEqual({ first: 0, last: 0 });
  });
  it('maps pieces into the file and clips the ends', () => {
    // file 2: bytes 250..550, pieces 2..5; piece 2 holds 250..300 of it
    const segs = loadedSegments({ done: [0, 1, 2, 3, 5, 6, 9], pieceLen: 100 }, { off: 250, len: 300 });
    expect(segs.length).toBe(2);
    expect(segs[0][0]).toBeCloseTo(0); expect(segs[0][1]).toBeCloseTo(150 / 300);
    expect(segs[1][0]).toBeCloseTo(250 / 300); expect(segs[1][1]).toBeCloseTo(1);
  });
  it('nothing loaded, nothing to draw', () => {
    expect(loadedSegments({ done: [], pieceLen: 100 }, { off: 0, len: 1000 })).toEqual([]);
    expect(loadedSegments({ done: [50], pieceLen: 100 }, { off: 0, len: 1000 })).toEqual([]);
  });
  it('many scattered pieces become a few ranges', () => {
    const done: number[] = []; for (let i = 0; i < 2000; i += 2) done.push(i);
    const segs = loadedSegments({ done, pieceLen: 1 }, { off: 0, len: 2000 }, 40);
    expect(segs.length).toBeLessThanOrEqual(40);
    expect(segs[0][0]).toBe(0);
    for (let i = 1; i < segs.length; i++) expect(segs[i][0]).toBeGreaterThan(segs[i - 1][1]);
  });
  it('mergeSegs closes the smallest gaps first', () => {
    expect(mergeSegs([[0, 0.1], [0.11, 0.2], [0.5, 0.6], [0.9, 1]], 3, 0)).toEqual([[0, 0.2], [0.5, 0.6], [0.9, 1]]);
    expect(mergeSegs([[0, 0.1], [0.1005, 0.2]], 40)).toEqual([[0, 0.2]]);
    expect(mergeSegs([], 3)).toEqual([]);
  });
  it('counts pieces of the file and the loaded bytes ahead of the reader', () => {
    const c = { done: [2, 3, 4, 7], pieceLen: 100, readers: [320, 9999] };
    expect(piecesOf(c, { off: 250, len: 300 })).toEqual({ done: 3, total: 4 });
    expect(aheadBytes(c, { off: 250, len: 300 })).toBe(180); // 320 → end of piece 4 (500)
    expect(aheadBytes(c, { off: 0, len: 450 })).toBe(130); // clipped at the end of the file
    expect(aheadBytes({ ...c, readers: [] }, { off: 0, len: 450 })).toBeNaN();
    expect(aheadBytes({ ...c, readers: [550] }, { off: 0, len: 1000 })).toBe(0);
  });
});

describe('text', () => {
  it('speed and sizes in Russian', () => {
    expect(formatSpeed(0)).toBe('0 КБ/с');
    expect(formatSpeed(640 * 1024)).toBe('640 КБ/с');
    expect(formatSpeed(4.2 * MB)).toBe('4,2 МБ/с');
    expect(formatSize(820 * 1024)).toBe('820 КБ');
    expect(formatSize(9.5 * MB)).toBe('9,5 МБ');
    expect(formatSize(120 * MB)).toBe('120 МБ');
    expect(formatSize(1.3 * GB)).toBe('1,3 ГБ');
    expect(formatPair(1.3 * GB, 4.7 * GB)).toBe('1,3 из 4,7 ГБ');
    expect(formatPair(120 * MB, 4.7 * GB)).toBe('120 МБ из 4,7 ГБ');
    expect(percent(1.3, 4.7)).toBe(28); expect(percent(4.69, 4.7)).toBe(99); expect(percent(5, 4.7)).toBe(100); expect(percent(1, 0)).toBe(0);
  });
  it('the compact line and the panel rows', () => {
    const t = parseStatus(STATUS)!;
    const s = buildStats(t, { capacity: 256 * MB, filled: 200 * MB, pieceLen: 100, count: 10, done: [3, 4], readers: [300] }, 2);
    expect(statsLine({ ...s, ahead: 120 * MB })).toBe('↓ 4,2 МБ/с · сиды 37 · пиры 12/52 · загружено 1,3 из 4,7 ГБ (28 %) · буфер 120 МБ');
    const rows = statsRows(s).map((r) => r[0]);
    expect(rows).toContain('Части файла в кэше'); expect(rows).toContain('Кэш'); expect(rows[0]).toBe('Состояние');
    const bare = buildStats(parseStatus({ download_speed: 0 })!, null, 1);
    expect(statsLine(bare)).toBe('↓ 0 КБ/с');
    expect(bare.segs).toEqual([]); expect(bare.pieces).toBeNull();
  });
});

describe('statsSource', () => {
  const target = tsTarget({ url: 'http://u:p@192.168.1.20:8090/stream/film.mkv?link=' + HASH + '&index=2&play' })!;
  const res = (status: number, body: unknown): HttpResponse => ({ status, headers: {}, text: typeof body === 'string' ? body : JSON.stringify(body) });
  it('one /cache request when it carries the status', async () => {
    const seen: HttpRequest[] = [];
    const src = statsSource(async (r) => { seen.push(r); return res(200, { PiecesLength: 100, Pieces: { 3: { Id: 3, Completed: true } }, Torrent: STATUS }); }, target);
    const s = await src.next();
    expect(s && s.segs.length).toBe(1);
    expect(seen.length).toBe(1);
    expect(seen[0].url).toBe('http://192.168.1.20:8090/cache');
    expect(seen[0].method).toBe('POST');
    expect(JSON.parse(seen[0].body!)).toEqual({ action: 'get', hash: HASH });
    expect(seen[0].headers!.Authorization).toBe('Basic ' + btoa('u:p'));
  });
  it('falls back to /torrents for good when /cache is missing', async () => {
    const seen: string[] = [];
    const src = statsSource(async (r) => { seen.push(r.url.replace(/^.*\//, '')); return r.url.endsWith('/cache') ? res(404, 'not found') : res(200, STATUS); }, target);
    expect(await src.next()).toBeTruthy();
    expect(await src.next()).toBeTruthy();
    expect(seen).toEqual(['cache', 'torrents', 'torrents']);
  });
  it('an old server or an unknown torrent: false; network trouble: null, then false', async () => {
    expect(await statsSource(async () => res(404, ''), target).next()).toBe(false);
    expect(await statsSource(async () => res(200, '<html>'), target).next()).toBe(false);
    const flaky = statsSource(async () => { throw new Error('net'); }, target);
    expect(await flaky.next()).toBeNull(); expect(await flaky.next()).toBeNull(); expect(await flaky.next()).toBeNull();
    expect(await flaky.next()).toBe(false);
  });
  it('no target for direct files and channels', () => {
    expect(tsTarget({ url: 'https://archive.org/download/x/film.mp4' })).toBeNull();
    expect(tsTarget({ url: 'http://192.168.1.20:8090/stream?link=' + HASH + '&index=1', live: true })).toBeNull();
  });
});
