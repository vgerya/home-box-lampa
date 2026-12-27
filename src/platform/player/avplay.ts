import type { PlayItem } from '../../core/types';
import type { Engine, EngineEvents, Track, Tracks } from './engine';
import { cleanSub, langName } from './engine';

const W = window as any;
const quiet = (fn: () => void) => { try { fn(); } catch { /* option not supported by this firmware */ } };
const ERR: Record<string, string> = {
  PLAYER_ERROR_NO_SUCH_FILE: 'Файл не найден. Проверьте, что TorrServer запущен и раздача ещё активна.',
  PLAYER_ERROR_INVALID_URI: 'Неверный адрес видео.',
  PLAYER_ERROR_NOT_SUPPORTED_FILE: 'Телевизор не поддерживает этот файл. Попробуйте другую раздачу (H.264 или HEVC, звук AC3 или AAC).',
  PLAYER_ERROR_NOT_SUPPORTED_FORMAT: 'Телевизор не поддерживает этот формат. Попробуйте другую раздачу (H.264 или HEVC, звук AC3 или AAC).',
  PLAYER_ERROR_CONNECTION_FAILED: 'Нет связи с источником. Проверьте TorrServer и сеть, у раздачи может не быть сидов.',
  PLAYER_ERROR_SEEK_FAILED: 'Не удалось перемотать.',
  PLAYER_ERROR_INVALID_OPERATION: 'Плеер телевизора не смог выполнить действие.',
  PLAYER_ERROR_INVALID_STATE: 'Плеер телевизора не готов. Попробуйте ещё раз.',
};
export function avError(e: unknown): string {
  const n = String((e && ((e as any).name || (e as any).message)) || e || '');
  const k = Object.keys(ERR).filter((x) => n.indexOf(x) >= 0)[0];
  return k ? ERR[k] : 'Плеер телевизора сообщил об ошибке' + (n ? ': ' + n : '') + '.';
}
const unsupported = (e: unknown) => /NOT_SUPPORTED/.test(String((e as any)?.name || e));
export const is4k = (i: PlayItem) => /2160p|\b4k\b|\buhd\b/i.test([i.title, i.subtitle, i.url].join(' '));

/** Samsung AVPlay. Video is drawn on a plane under the page, so the page must be transparent. */
export function avplayEngine(host: HTMLElement): Engine {
  const av = W.webapis.avplay;
  const obj = document.createElement('object');
  obj.type = 'application/avplayer'; host.insertBefore(obj, host.firstChild);
  let ev: EngineEvents | null = null, url = '', gen = 0, seekId = 0, lastMs = 0, waiting: (() => void)[] = [], starting: (() => void) | null = null, known: Tracks = { audio: [], text: [] }, prepared = false, busy = false, queued = -1, pending = -1, want = true, durMs = 0;
  let audioId = '', textId = '', startMs = 0, retried = false;
  const state = (): string => { try { return av.getState(); } catch { return 'NONE'; } };
  const saver = (off: boolean) => quiet(() => { const c = W.webapis.appcommon, s = c.AppCommonScreenSaverState; c.setScreenSaver(off ? s.SCREEN_SAVER_OFF : s.SCREEN_SAVER_ON); });
  const extra = (s: unknown): any => { try { return typeof s === 'string' ? JSON.parse(s) : s || {}; } catch { return {}; } };

  function rect() { quiet(() => av.setDisplayRect(0, 0, 1920, 1080)); }
  /** AVPlay accepts no other call until a seek has answered, so everything else waits here. */
  const whenIdle = (fn: () => void) => { if (busy) waiting.push(fn); else fn(); };
  function begin(ms: number, done: (failed: boolean) => void) {
    const g = gen, id = ++seekId; busy = true; pending = ms;
    const fin = (failed: boolean) => { if (g !== gen || id !== seekId) return; busy = false; if (!failed) lastMs = ms; done(failed); };
    try { av.seekTo(Math.floor(ms), () => fin(false), () => fin(true)); } catch { fin(true); }
  }
  function settled() {
    pending = -1; const l = waiting; waiting = [];
    l.forEach((f) => { if (prepared) f(); });
    if (prepared && want && state() === 'PAUSED') quiet(() => av.play());
  }
  function seek(ms: number) {
    if (!prepared) { startMs = ms; return; }
    if (busy) { queued = ms; return; }
    if (ev) ev.buffering(-1);
    begin(ms, () => {
      if (queued >= 0) { const q = queued; queued = -1; seek(q); return; }
      settled(); if (ev) ev.buffering(null);
    });
  }
  function start() {
    want = true; saver(true);
    try { av.play(); ev && ev.playing(true); } catch (e) { ev && ev.error(avError(e), unsupported(e)); }
  }
  function open(item: PlayItem, events: EngineEvents) {
    waiting = []; starting = null; known = { audio: [], text: [] }; ev = events; url = item.url; const g = ++gen; prepared = false; busy = false; queued = pending = -1; want = true; durMs = 0; audioId = textId = '';
    startMs = lastMs = Math.max(0, (item.startAt || 0) * 1000); retried = false;
    const alive = () => g === gen && !!ev;
    const boot = () => {
      try {
        av.open(url);
        av.setListener({
          onbufferingstart: () => { if (alive()) ev!.buffering(0); },
          onbufferingprogress: (p: number) => { if (alive()) ev!.buffering(Number(p) || 0); },
          onbufferingcomplete: () => { if (alive() && !busy) ev!.buffering(null); },
          onstreamcompleted: () => { if (!alive()) return; quiet(() => av.stop()); prepared = false; ev!.ended(); },
          oncurrentplaytime: (ms: number) => { if (alive() && !busy && Number(ms) > 0) lastMs = Number(ms); },
          onerror: (e: unknown) => { if (alive()) { startMs = queued >= 0 ? queued : pending >= 0 ? pending : lastMs; /* resume and history continue from here */ prepared = false; busy = false; ev!.error(avError(e), unsupported(e)); } },
          onevent: () => {},
          onsubtitlechange: (ms: number, text: string, type: unknown) => { if (alive() && String(type) !== '1') ev!.subtitle(cleanSub(text), Number(ms) || 4000); },
          ondrmevent: () => {},
          onresourceconflicted: () => { if (alive()) { want = false; ev!.playing(false); } },
        });
        rect(); quiet(() => av.setDisplayMethod('PLAYER_DISPLAY_MODE_LETTER_BOX'));
        // 4K plane has to be requested in IDLE, before prepare. Newer firmware ignores or rejects it and picks 4K itself.
        if (is4k(item) && ud()) { quiet(() => av.setStreamingProperty('SET_MODE_4K', 'TRUE')); }
        quiet(() => av.setBufferingParam('PLAYER_BUFFER_FOR_PLAY', 'PLAYER_BUFFER_SIZE_IN_SECOND', 6));
        quiet(() => av.setBufferingParam('PLAYER_BUFFER_FOR_RESUME', 'PLAYER_BUFFER_SIZE_IN_SECOND', 6));
        quiet(() => av.setTimeoutForBuffering(60)); // a torrent may need time to find peers
        av.prepareAsync(() => {
          if (!alive()) return;
          prepared = true; durMs = 0; quiet(() => { durMs = Number(av.getDuration()) || 0; });
          quiet(() => av.setSilentSubtitle(true));
          const go = () => { if (!alive()) return; starting = null; const q = queued; queued = -1; pending = -1; const l = waiting; waiting = []; ev!.buffering(null); if (want) start(); l.forEach((f) => f()); ev!.ready(); setTimeout(() => alive() && ev!.tracks(), 1500); if (q >= 0) seek(q); };
          if (startMs > 0 && !item.live && (!durMs || startMs < durMs - 5000)) {
            starting = go; begin(startMs, go);
          } else go();
        }, (e: unknown) => {
          if (!alive()) return;
          // TorrServer can drop the first request while it is still collecting pieces: try once more.
          if (!retried && !unsupported(e)) { retried = true; quiet(() => av.close()); setTimeout(() => alive() && boot(), 1500); return; }
          ev!.error(avError(e), unsupported(e));
        });
      } catch (e) { if (alive()) ev!.error(avError(e), unsupported(e)); }
    };
    ev.buffering(-1); quiet(() => av.close()); boot();
  }
  let resumeAt = 0, wasPlaying = false, asleep = false;
  const vis = () => {
    if (!prepared || !ev) return;
    if (document.hidden) {
      if (asleep) return;
      asleep = true; wasPlaying = want; resumeAt = lastMs;
      // the answer to an unfinished seek may never come
      if (busy) { resumeAt = queued >= 0 ? queued : pending; seekId++; busy = false; queued = pending = -1; waiting = []; } else quiet(() => { resumeAt = av.getCurrentTime(); });
      quiet(() => av.suspend());
    } else if (asleep) {
      asleep = false;
      const back = () => { rect(); if (!wasPlaying) quiet(() => av.pause()); if (starting) starting(); /* went to the background before the first picture */ else if (ev) { ev.buffering(null); ev.playing(wasPlaying); } };
      try { av.restore(url, resumeAt, !wasPlaying); back(); } catch (e) { ev.error('Не удалось продолжить после паузы приложения. Нажмите «Повторить».'); }
    }
  };
  document.addEventListener('visibilitychange', vis);
  const info = (): any[] => { try { const l = av.getTotalTrackInfo(); return l ? Array.prototype.slice.call(l) : []; } catch { return []; } };
  const close = () => { gen++; ev = null; prepared = false; quiet(() => av.stop()); quiet(() => av.close()); saver(false); };
  return {
    open, close,
    play: () => { want = true; if (prepared) whenIdle(() => { if (want) start(); }); },
    pause: () => { want = false; if (!prepared) return; whenIdle(() => { if (!want) quiet(() => av.pause()); }); saver(false); ev && ev.playing(false); },
    seek: (s) => seek(s * 1000),
    position: () => { if (!prepared) return startMs / 1000; if (queued >= 0) return queued / 1000; if (pending >= 0) return pending / 1000; try { return (Number(av.getCurrentTime()) || 0) / 1000; } catch { return lastMs / 1000; } },
    duration: () => { if (!durMs && prepared && !busy) quiet(() => { durMs = Number(av.getDuration()) || 0; }); return durMs / 1000; },
    tracks(): Tracks {
      if (busy) return known;
      const audio: Track[] = [], text: Track[] = [], cur: Record<string, string> = {};
      try { Array.prototype.slice.call(av.getCurrentStreamInfo() || []).forEach((t: any) => { cur[t.type] = String(t.index); }); } catch { /* not playing yet */ }
      info().forEach((t: any) => {
        const x = extra(t.extra_info), id = String(t.index);
        if (t.type === 'AUDIO') {
          const ch = Number(x.channels) || 0;
          const bits = [langName(x.language), String(x.codec || x.fourCC || '').toUpperCase(), ch ? (ch === 6 ? '5.1' : ch === 8 ? '7.1' : ch === 2 ? '2.0' : ch + ' кан.') : ''].filter(Boolean);
          audio.push({ id, label: audio.length + 1 + '. ' + (bits.join(' · ') || 'Дорожка'), active: audioId ? audioId === id : cur.AUDIO === id });
        } else if (t.type === 'TEXT') text.push({ id, label: text.length + 1 + '. ' + (langName(x.track_lang || x.language) || 'Субтитры'), active: textId === id });
      });
      if (audio.length && !audio.some((a) => a.active)) audio[0].active = true;
      return (known = { audio, text });
    },
    selectAudio: (id) => whenIdle(() => {
      const paused = state() === 'PAUSED';
      try { if (paused) av.play(); av.setSelectTrack('AUDIO', Number(id)); audioId = id; if (paused) av.pause(); }
      catch (e) { ev && ev.subtitle('', 0); }
    }),
    selectText(id) {
      textId = id || '';
      whenIdle(() => {
        if (id == null) { quiet(() => av.setSilentSubtitle(true)); return; }
        quiet(() => av.setSilentSubtitle(false)); quiet(() => av.setSelectTrack('TEXT', Number(id)));
      });
    },
    aspects: () => [{ id: 'PLAYER_DISPLAY_MODE_LETTER_BOX', label: 'Вписать целиком' }, { id: 'PLAYER_DISPLAY_MODE_AUTO_ASPECT_RATIO', label: 'Автоматически' }, { id: 'PLAYER_DISPLAY_MODE_FULL_SCREEN', label: 'Растянуть на весь экран' }],
    // no crop mode: AVPlay rejects a picture rectangle that leaves the screen
    setAspect: (id) => whenIdle(() => quiet(() => av.setDisplayMethod(id))),
    destroy() { document.removeEventListener('visibilitychange', vis); if (obj.parentNode) obj.parentNode.removeChild(obj); },
  };
}
function ud(): boolean { try { return !!W.webapis.productinfo.isUdPanelSupported(); } catch { return false; } }
