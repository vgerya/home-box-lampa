import type { PlayItem } from '../../core/types';
import type { Engine, EngineEvents, Track, Tracks } from './engine';
import { cleanSub, langName } from './engine';
import { playerNames } from '../util';

const W = window as any;
let hlsLoad: Promise<any> | null = null;
/** hls.js ships next to the page as a local file, so TV/Android packages can leave it out. */
function loadHls(): Promise<any> {
  if (W.Hls) return Promise.resolve(W.Hls);
  if (!hlsLoad) hlsLoad = new Promise((ok, no) => {
    const s = document.createElement('script'); s.src = './vendor/hls.min.js';
    s.onload = () => ok(W.Hls); s.onerror = () => { hlsLoad = null; no(new Error('hls.js')); }; document.head.appendChild(s);
  });
  return hlsLoad;
}
const isHls = (u: string) => /\.m3u8?(\?|#|$)/i.test(u);

export function html5Engine(host: HTMLElement): Engine {
  const v = document.createElement('video');
  v.playsInline = true; v.preload = 'auto'; host.insertBefore(v, host.firstChild);
  let ev: EngineEvents | null = null, hls: any = null, gen = 0, startAt = 0, ready = false, live = false, stall = 0;
  let cueOff: (() => void) | null = null;
  try { const s = Number(localStorage.getItem('hb.volume')); if (s > 0 && s <= 1) v.volume = s; } catch { /* default volume */ }

  const failText = () => {
    const c = v.error ? v.error.code : 0;
    if (c === 2) return ['Связь с источником прервалась. Проверьте TorrServer и сеть.', false] as const;
    if (c === 3) return ['Браузер не смог декодировать видео. Часто помогает другой плеер (' + playerNames() + ') или другая раздача.', true] as const;
    return ['Браузер не открыл этот файл: либо он не знает формат (MKV с HEVC, звук AC3/DTS), либо TorrServer недоступен. Откройте в ' + playerNames() + '.', true] as const;
  };
  const on = (n: string, f: () => void) => v.addEventListener(n, () => { if (ev) f(); });
  on('loadedmetadata', () => {
    if (ready) return;
    ready = true;
    if (!live && startAt > 0 && (!isFinite(v.duration) || startAt < v.duration - 5)) v.currentTime = startAt;
    ev!.ready();
    // A file whose picture is undecodable still "plays" with sound only.
    const g = gen; setTimeout(() => { if (g === gen && ev && !v.videoWidth && v.readyState >= 2 && !/audio/.test(v.currentSrc)) ev.error('Есть звук, но видеокодек браузер не поддерживает (часто это HEVC). Откройте в другом плеере.', true); }, 2500);
    setTimeout(() => { if (g === gen && ev && W.chrome && (v as any).webkitAudioDecodedByteCount === 0 && !v.paused && v.currentTime > startAt + 2) { ev.tracks(); ev.subtitle('', 0); soundless = true; notice(); } }, 6000);
  });
  let soundless = false;
  const notice = () => {
    if (!soundless) return;
    const n = document.createElement('div'); n.textContent = 'Похоже, браузер не умеет звук этого файла (AC3/DTS). Нажмите «Другой плеер», чтобы открыть в ' + playerNames() + '.';
    n.setAttribute('style', 'position:absolute;left:50%;top:14%;transform:translateX(-50%);max-width:36em;padding:.8em 1.2em;border-radius:.8em;background:rgba(20,16,30,.94);text-align:center;pointer-events:none');
    host.appendChild(n); setTimeout(() => { if (n.parentNode) n.parentNode.removeChild(n); }, 9000);
  };
  on('playing', () => { clearTimeout(stall); ev!.buffering(null); ev!.playing(true); });
  on('pause', () => { if (!v.ended) ev!.playing(false); });
  on('waiting', () => { clearTimeout(stall); stall = window.setTimeout(() => ev && ev.buffering(-1), 250); });
  on('seeked', () => { clearTimeout(stall); if (v.readyState >= 3) ev!.buffering(null); });
  on('canplay', () => { clearTimeout(stall); ev!.buffering(null); });
  on('ended', () => ev!.ended());
  on('error', () => { if (!hls || !v.error || v.error.code !== 3) { const f = failText(); ev!.error(f[0], f[1]); } });
  if ((v as any).audioTracks) (v as any).audioTracks.onchange = () => ev && ev.tracks();
  v.textTracks.onaddtrack = () => ev && ev.tracks();

  const go = () => { const p = v.play(); if (p && p.catch) p.catch((e: Error) => { if (ev && e.name === 'NotAllowedError') { ev.buffering(null); ev.playing(false); } }); };
  function open(item: PlayItem, e: EngineEvents) {
    const g = ++gen; ev = e; ready = false; soundless = false; live = !!item.live; startAt = item.startAt || 0; e.buffering(-1);
    const direct = () => { v.src = item.url; go(); };
    if ((isHls(item.url) || item.live) && !(isHls(item.url) && !W.MediaSource && v.canPlayType('application/vnd.apple.mpegurl'))) {
      loadHls().then((H) => {
        if (g !== gen) return;
        if (!H || !H.isSupported()) return direct();
        let media = 0;
        const start = () => {
          hls = new H({ maxBufferLength: 40, backBufferLength: 60, enableWorker: false });
          hls.on(H.Events.ERROR, (_: unknown, d: any) => {
            if (!d.fatal || g !== gen || !ev) return;
            if (d.type === H.ErrorTypes.MEDIA_ERROR && media++ < 2) return hls.recoverMediaError();
            if (d.details === 'manifestParsingError' && !isHls(item.url)) { hls.destroy(); hls = null; return direct(); } // a plain TS stream, not a playlist
            const code = d.response && d.response.code;
            ev.error(d.type === H.ErrorTypes.NETWORK_ERROR ? 'Канал не отвечает' + (code ? ' (код ' + code + ')' : '') + '. Возможно, источник отключён или запрещает просмотр из браузера.' : 'Браузер не смог воспроизвести этот поток.', d.type !== H.ErrorTypes.NETWORK_ERROR || !code);
          });
          hls.on(H.Events.AUDIO_TRACKS_UPDATED, () => ev && ev.tracks()); hls.on(H.Events.SUBTITLE_TRACKS_UPDATED, () => ev && ev.tracks());
          hls.on(H.Events.MANIFEST_PARSED, () => { hls.subtitleTrack = -1; go(); });
          hls.loadSource(item.url); hls.attachMedia(v);
        };
        start();
      }, () => { if (g === gen) direct(); });
    } else direct();
  }
  function close() {
    gen++; ev = null; ready = false; clearTimeout(stall); if (cueOff) { cueOff(); cueOff = null; }
    if (hls) { hls.destroy(); hls = null; }
    v.pause(); v.removeAttribute('src'); v.load();
  }
  const texts = () => (Array.prototype.slice.call(v.textTracks) as TextTrack[]).filter((t) => t.kind === 'subtitles' || t.kind === 'captions');
  return {
    open, close, play: go, pause: () => v.pause(),
    seek: (s) => { v.currentTime = s; },
    position: () => (ready ? v.currentTime : startAt), duration: () => (isFinite(v.duration) ? v.duration || 0 : 0),
    buffered: () => { const b = v.buffered, t = v.currentTime; for (let i = 0; i < b.length; i++) if (b.start(i) <= t + 0.5 && b.end(i) >= t) return b.end(i); return 0; },
    tracks(): Tracks {
      const native = (v as any).audioTracks;
      const audio: Track[] = hls && hls.audioTracks.length ? hls.audioTracks.map((t: any, i: number) => ({ id: String(i), label: t.name || langName(t.lang) || 'Дорожка ' + (i + 1), active: i === hls.audioTrack }))
        : native ? (Array.prototype.slice.call(native) as any[]).map((t, i) => ({ id: String(i), label: i + 1 + '. ' + ([langName(t.language), t.label].filter(Boolean).join(' · ') || 'Дорожка'), active: t.enabled })) : [];
      const text = hls && hls.subtitleTracks.length ? hls.subtitleTracks.map((t: any, i: number) => ({ id: 'h' + i, label: t.name || langName(t.lang), active: i === hls.subtitleTrack }))
        : texts().map((t, i) => ({ id: String(i), label: t.label || langName(t.language) || 'Субтитры ' + (i + 1), active: t.mode !== 'disabled' }));
      return { audio, text };
    },
    selectAudio(id) { const i = Number(id); if (hls && hls.audioTracks.length) hls.audioTrack = i; else { const a = (v as any).audioTracks; if (a) for (let k = 0; k < a.length; k++) a[k].enabled = k === i; } },
    selectText(id) {
      if (cueOff) { cueOff(); cueOff = null; }
      if (hls && hls.subtitleTracks.length) hls.subtitleTrack = id == null ? -1 : Number(id.slice(1));
      const l = texts(); l.forEach((t) => { t.mode = 'disabled'; });
      const t = id == null ? null : id[0] === 'h' ? l[Number(id.slice(1))] : l[Number(id)];
      if (!t) return;
      t.mode = 'hidden';
      const f = () => { const c = t.activeCues; ev && ev.subtitle(c ? (Array.prototype.slice.call(c) as any[]).map((x) => cleanSub(x.text || '')).join('\n') : '', 0); };
      t.addEventListener('cuechange', f); cueOff = () => t.removeEventListener('cuechange', f); f();
    },
    aspects: () => [{ id: 'contain', label: 'Вписать целиком' }, { id: 'cover', label: 'Увеличить без полос' }, { id: 'fill', label: 'Растянуть на весь экран' }],
    setAspect: (id) => { v.style.objectFit = id as any; },
    speeds: () => [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2], setSpeed: (s) => { v.playbackRate = v.defaultPlaybackRate = s; },
    volume: (x) => { if (x != null) { v.volume = x; v.muted = false; try { localStorage.setItem('hb.volume', String(x || 0.05)); } catch { /* private mode */ } } return v.volume; },
    mute: (x) => { if (x != null) v.muted = x; return v.muted; },
    fullscreen: () => { const d = document as any; const p = d.fullscreenElement || d.webkitFullscreenElement ? (d.exitFullscreen || d.webkitExitFullscreen).call(d) : ((host.requestFullscreen || (host as any).webkitRequestFullscreen) as () => any).call(host); if (p && p.catch) p.catch(() => {}); },
    destroy() { if (document.fullscreenElement === host) document.exitFullscreen().catch(() => {}); if (v.parentNode) v.parentNode.removeChild(v); },
  };
}
