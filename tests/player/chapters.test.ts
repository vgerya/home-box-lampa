import { describe, expect, it } from 'vitest';
import { chapterAt, chapterJump, equalParts, ffprobeRequest, loadChapters, parseChapters, resolveChapters } from '../../src/platform/player/chapters';
import type { HttpRequest, HttpResponse, PlayItem } from '../../src/core/types';

const HASH = '0123456789abcdef0123456789abcdef01234567';
// Shape of `ffprobe -print_format json -show_format -show_streams -show_chapters`, as TorrServer's /ffp returns it.
const FFP = {
  streams: [{ index: 0, codec_type: 'video' }],
  chapters: [
    { id: 1, time_base: '1/1000000000', start: 0, start_time: '0.000000', end: 600000000000, end_time: '600.000000', tags: { title: 'Пролог' } },
    { id: 2, time_base: '1/1000000000', start: 600000000000, start_time: '600.000000', end: 1800000000000, end_time: '1800.000000', tags: { title: 'Chapter 02' } },
    { id: 3, time_base: '1/1000', start: 1800000, end: 3600000, tags: { TITLE: 'Финал' } },
  ],
  format: { filename: 'x', duration: '3600.000000' },
};

describe('parseChapters', () => {
  it('reads times, names and fills placeholders', () => {
    expect(parseChapters(FFP)).toEqual([
      { start: 0, end: 600, title: 'Пролог' },
      { start: 600, end: 1800, title: 'Глава 2' },
      { start: 1800, end: 3600, title: 'Финал' },
    ]);
  });
  it('accepts a JSON string and sorts', () => {
    const j = { chapters: [{ start_time: '100', end_time: '200', tags: { title: 'B' } }, { start_time: '0', end_time: '100', tags: { title: 'A' } }] };
    expect(parseChapters(JSON.stringify(j)).map((c) => c.title)).toEqual(['A', 'B']);
  });
  it('drops duplicates, entries past the end and timestamp names', () => {
    const j = { chapters: [
      { start_time: '0', end_time: '10', tags: { title: '00:00:00.000' } },
      { start_time: '0.4', end_time: '10' },
      { start_time: '300', end_time: '400', tags: { title: 'Середина' } },
      { start_time: '9999', end_time: '10000', tags: { title: 'Мусор' } },
    ] };
    expect(parseChapters(j, 1000)).toEqual([{ start: 0, end: 300, title: 'Глава 1' }, { start: 300, end: 1000, title: 'Середина' }]);
  });
  it('returns [] when there is nothing usable', () => {
    expect(parseChapters({ chapters: [] })).toEqual([]);
    expect(parseChapters({ chapters: [{ start_time: '0' }] })).toEqual([]); // one chapter is no chapters
    expect(parseChapters({ streams: [] })).toEqual([]);
    expect(parseChapters('not json')).toEqual([]);
    expect(parseChapters(null)).toEqual([]);
    expect(parseChapters({ chapters: [{ start: 'x' }, { foo: 1 }] })).toEqual([]);
  });
});

describe('fallback parts', () => {
  it('splits into ten equal parts', () => {
    const p = equalParts(6000);
    expect(p).toHaveLength(10);
    expect(p[0]).toEqual({ start: 0, end: 600, title: 'Часть 1 из 10' });
    expect(p[9]).toEqual({ start: 5400, end: 6000, title: 'Часть 10 из 10' });
    expect(equalParts(0)).toEqual([]);
  });
  it('uses real chapters when there are two or more', () => {
    const real = parseChapters(FFP);
    expect(resolveChapters(real, 3610)).toMatchObject({ real: true, list: [{ start: 0 }, { start: 600 }, { start: 1800, end: 3610 }] });
    expect(resolveChapters([], 1000)).toMatchObject({ real: false });
    expect(resolveChapters(null, 1000).list).toHaveLength(10);
    expect(resolveChapters([{ start: 0, end: 5, title: 'x' }], 1000).real).toBe(false);
  });
});

describe('moving between parts', () => {
  const l = equalParts(1000);
  it('finds the current part', () => {
    expect(chapterAt(l, 0)).toBe(0);
    expect(chapterAt(l, 99.5)).toBe(0);
    expect(chapterAt(l, 99.9)).toBe(1); // a seek to a part start may land a few frames early
    expect(chapterAt(l, 150)).toBe(1);
    expect(chapterAt(l, 999)).toBe(9);
    expect(chapterAt([], 5)).toBe(-1);
  });
  it('goes forward and back like a CD player', () => {
    expect(chapterJump(l, 150, 1)).toBe(200);
    expect(chapterJump(l, 150, -1)).toBe(100); // to the start of this part
    expect(chapterJump(l, 101, -1)).toBe(0); // within 3 s of the start: previous part
    expect(chapterJump(l, 1, -1)).toBe(0);
    expect(chapterJump(l, 950, 1)).toBe(-1); // nothing after the last one
    expect(chapterJump([], 10, 1)).toBe(-1);
  });
  it('repeated presses chain, because each starts from the previewed target', () => {
    let t = 150; t = chapterJump(l, t, 1); t = chapterJump(l, t, 1);
    expect(t).toBe(300);
    t = chapterJump(l, t, -1); t = chapterJump(l, t, -1);
    expect(t).toBe(100);
  });
});

describe('ffprobe request', () => {
  const file = (url: string, extra: Partial<PlayItem> = {}): PlayItem => ({ url, title: 't', ...extra });
  it('is built from the TorrServer stream link', () => {
    expect(ffprobeRequest(file(`http://192.168.1.5:8090/stream/Film%20(2020).mkv?link=${HASH}&index=2&play`))).toEqual({ url: `http://192.168.1.5:8090/ffp/${HASH}/2`, headers: {}, timeoutMs: 30000 });
  });
  it('keeps a path prefix (reverse proxy) and prefers the item fields', () => {
    const r = ffprobeRequest(file(`https://ts.example.home/torr/stream/a.mkv?link=${HASH.toUpperCase()}&index=1&play`, { hash: HASH, fileIndex: 4 }));
    expect(r!.url).toBe(`https://ts.example.home/torr/ffp/${HASH}/4`);
  });
  it('turns user:pass@ into a Basic header', () => {
    const r = ffprobeRequest(file(`http://us%C3%A9r:p%40ss@10.0.0.2:8090/stream/a.mkv?link=${HASH}&index=1&play`));
    expect(r!.url).toBe(`http://10.0.0.2:8090/ffp/${HASH}/1`);
    expect(r!.headers!.Authorization).toBe('Basic ' + Buffer.from('usér:p@ss', 'utf8').toString('base64'));
  });
  it('skips live channels, plain files and links without a hash', () => {
    expect(ffprobeRequest(file('http://iptv.example/ch1.m3u8', { live: true }))).toBeNull();
    expect(ffprobeRequest(file('https://archive.org/download/x/film.mp4'))).toBeNull();
    expect(ffprobeRequest(file('file:///Users/me/film.mkv'))).toBeNull();
    expect(ffprobeRequest(file('http://h:8090/stream/a.mkv?link=magnet&index=1'))).toBeNull();
    expect(ffprobeRequest(file(`http://h:8090/stream/a.mkv?link=${HASH}`))).toBeNull();
  });
});

describe('loadChapters', () => {
  const item: PlayItem = { url: `http://h:8090/stream/a.mkv?link=${HASH}&index=1&play`, title: 't', hash: HASH, fileIndex: 1 };
  const reply = (status: number, text: string) => (async (_: HttpRequest): Promise<HttpResponse> => ({ status, headers: {}, text, finalUrl: '' }));
  it('returns chapters from the server', async () => {
    let asked = '';
    const l = await loadChapters(async (r) => { asked = r.url; return reply(200, JSON.stringify(FFP))(r); }, item);
    expect(asked).toBe(`http://h:8090/ffp/${HASH}/1`);
    expect(l.map((c) => c.title)).toEqual(['Пролог', 'Глава 2', 'Финал']);
  });
  it('falls back to [] on old servers, errors and garbage', async () => {
    expect(await loadChapters(reply(404, '404 page not found'), item)).toEqual([]);
    expect(await loadChapters(reply(200, '<html>'), item)).toEqual([]);
    expect(await loadChapters(async () => { throw new Error('network'); }, item)).toEqual([]);
    expect(await loadChapters(undefined, item)).toEqual([]);
    expect(await loadChapters(reply(200, JSON.stringify(FFP)), { url: 'http://x/a.mp4', title: 't' })).toEqual([]);
  });
});
