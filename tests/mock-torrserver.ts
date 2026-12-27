// Mock of what the player sees: a fake TorrServer answering /cache and /torrents, and an engine with no real video.
import type * as T from '../src/core/types';
import type { Engine, EngineEvents } from '../src/platform/player/engine';

const MB = 1048576;
export const MOCK_HASH = '5a1e7c0ffee5a1e7c0ffee5a1e7c0ffee5a1e7c0';
/** Three episodes; the player is on the second (id 2). */
const FILES = [{ id: 1, path: 'Ночной экспресс/S01E01.mkv', length: 2100 * MB }, { id: 2, path: 'Ночной экспресс/S01E02.mkv', length: 2400 * MB }, { id: 3, path: 'Ночной экспресс/S01E03.mkv', length: 2300 * MB }];
const PL = 8 * MB, SIZE = FILES.reduce((a, f) => a + f.length, 0);
const t0 = Date.now();

function state() {
  const sec = (Date.now() - t0) / 1000, off = FILES[0].length, len = FILES[1].length;
  const first = Math.floor(off / PL), last = Math.floor((off + len - 1) / PL), n = last - first + 1;
  const pieces: Record<string, object> = {};
  const add = (i: number, done = true) => { pieces[i] = { Id: i, Length: PL, Size: done ? PL : PL / 2, Completed: done, Priority: done ? 0 : 5 }; };
  // the start of the file (header), the stretch around the playing position, a piece of the end (index), a few scattered ones
  for (let i = first; i < first + 6; i++) add(i);
  const at = first + Math.floor(n * 0.31), ahead = 14 + Math.floor(sec / 2) % 8;
  for (let i = at - 22; i < at + ahead; i++) add(i);
  add(at + ahead, false);
  for (let i = last - 3; i <= last; i++) add(i);
  [0.55, 0.56, 0.72].forEach((f) => add(first + Math.floor(n * f)));
  const filled = Object.keys(pieces).length * PL;
  const status = {
    title: 'Ночной экспресс / Night Express', hash: MOCK_HASH, stat: 3, stat_string: 'Torrent working',
    download_speed: (3.6 + Math.sin(sec / 3) * 0.8) * MB, upload_speed: 180 * 1024, active_peers: 18, total_peers: 52, pending_peers: 6, connected_seeders: 37, half_open_peers: 3,
    loaded_size: 1.3 * 1024 * MB + sec * 3.6 * MB, preloaded_bytes: 32 * MB, preload_size: 32 * MB, torrent_size: SIZE, bytes_read_data: 900 * MB, file_stats: FILES,
  };
  return { Hash: MOCK_HASH, Capacity: 512 * MB, Filled: filled, PiecesLength: PL, PiecesCount: Math.ceil(SIZE / PL), Torrent: status, Pieces: pieces, Readers: [{ Start: (at - 22) * PL, End: (at + 40) * PL, Reader: (at - 2) * PL + 3 * MB }] };
}

/** null when the request is not for the fake TorrServer */
export async function mockTorrserverHttp(r: T.HttpRequest): Promise<T.HttpResponse | null> {
  const m = /^http:\/\/192\.168\.1\.20:8090\/(cache|torrents)$/.exec(r.url);
  if (!m || r.method !== 'POST') return null;
  await new Promise((ok) => setTimeout(ok, 60));
  let body: any = {}; try { body = JSON.parse(r.body || '{}'); } catch { /* bad body */ }
  if (body.action !== 'get' || body.hash !== MOCK_HASH) return { status: 404, headers: {}, text: 'Torrent not found' };
  const s = state();
  return { status: 200, headers: { 'content-type': 'application/json' }, text: JSON.stringify(m[1] === 'cache' ? s : s.Torrent) };
}
export const mockStreamItem = (title: string): T.PlayItem => ({ url: 'http://192.168.1.20:8090/stream/S01E02.mkv?link=' + MOCK_HASH + '&index=2&play', title, subtitle: 'Сезон 1, серия 2 · Чужой почерк', hash: MOCK_HASH, fileIndex: 2, startAt: 970 });

/** Plays nothing: a dark picture and a clock that moves. Enough to see the overlay. */
export function mockEngine(host: HTMLElement): Engine {
  const pic = document.createElement('div');
  pic.style.cssText = 'position:absolute;top:0;left:0;right:0;bottom:0;background:radial-gradient(ellipse at 30% 40%,#3a4a5c,#10151c 70%)';
  host.insertBefore(pic, host.firstChild);
  let ev: EngineEvents | null = null, at = 0, playing = false, timer = 0;
  const D = 3120;
  return {
    open(item, e) { ev = e; at = item.startAt || 0; setTimeout(() => { if (!ev) return; ev.ready(); playing = true; ev.playing(true); ev.buffering(null); }, 300); clearInterval(timer); timer = window.setInterval(() => { if (playing) at = Math.min(D, at + 0.25); }, 250); },
    play() { playing = true; if (ev) ev.playing(true); }, pause() { playing = false; if (ev) ev.playing(false); },
    seek(t) { at = t; }, position: () => at, duration: () => D, buffered: () => at + 95,
    tracks: () => ({ audio: [{ id: 'a1', label: 'Русский', active: true }, { id: 'a2', label: 'Английский', active: false }], text: [] }),
    selectAudio() {}, selectText() {}, aspects: () => [{ id: 'auto', label: 'Авто' }], setAspect() {},
    close() { ev = null; clearInterval(timer); }, destroy() { pic.remove(); },
  };
}
