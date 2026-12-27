import type { Platform } from '../core/types';
import { avplayEngine } from './player/avplay';
import { runPlayer } from './player/overlay';
import { isHttp, privateIp, rtcIps, xhr, youtubeId } from './util';

const W = window as any;
// Volume, Home and the arrows work without registration.
const KEYS = ['MediaPlayPause', 'MediaPlay', 'MediaPause', 'MediaStop', 'MediaRewind', 'MediaFastForward', 'MediaTrackPrevious', 'MediaTrackNext', 'ChannelUp', 'ChannelDown'];

export function tizenPlatform(): Platform {
  KEYS.forEach((k) => { try { W.tizen.tvinputdevice.registerKey(k); } catch { /* not on this remote */ } });
  let model = ''; try { model = W.webapis.productinfo.getRealModel() || W.webapis.productinfo.getModel(); } catch { /* privilege or old firmware */ }
  let backCb: (() => boolean) | null = null;
  const exit = () => { try { W.tizen.application.getCurrentApplication().exit(); } catch { /* emulator */ } };
  window.addEventListener('keydown', (e) => { if (e.keyCode === 10009 && backCb && !e.repeat && !/^(INPUT|TEXTAREA)$/.test((e.target as HTMLElement).tagName)) { if (!backCb()) exit(); } });
  return {
    id: 'tizen', deviceName: 'Телевизор Samsung' + (model ? ' ' + model : ''),
    http: (r) => xhr(r, true), // cookies (qBittorrent session) are kept by the TV web engine itself
    localIps: () => {
      try { const ip = W.webapis.network.getIp(); if (ip && privateIp(ip)) return Promise.resolve([ip]); } catch { /* fall through */ }
      return new Promise((ok) => {
        const rtc = () => rtcIps().then(ok, () => ok([]));
        const ask = (kinds: string[]) => {
          const k = kinds.shift(); if (!k) return rtc();
          try { W.tizen.systeminfo.getPropertyValue(k, (n: any) => (n && n.ipAddress && privateIp(n.ipAddress) ? ok([n.ipAddress]) : ask(kinds)), () => ask(kinds)); } catch { ask(kinds); }
        };
        ask(['WIFI_NETWORK', 'ETHERNET_NETWORK']);
      });
    },
    players: () => Promise.resolve([{ id: 'internal', name: 'Плеер телевизора' }]),
    play(items, index, o) {
      // digits are taken only while a film is open, so typing elsewhere stays with the TV keyboard
      const digits = (fn: string) => { for (let i = 0; i < 10; i++) try { W.tizen.tvinputdevice[fn](String(i)); } catch { /* no digits on this remote */ } };
      digits('registerKey');
      const done = () => digits('unregisterKey');
      const p = runPlayer(avplayEngine, items, index, { tv: true, plane: true, onProgress: o.onProgress }); p.then(done, done); return p;
    },
    openExternal(url) {
      if (!isHttp(url)) return;
      const T = W.tizen, yt = youtubeId(url), VIEW = 'http://tizen.org/appcontrol/operation/view';
      const web = () => { try { T.application.launchAppControl(new T.ApplicationControl(VIEW, url), null, () => {}, () => {}, null); } catch { /* no browser */ } };
      if (!yt) return web();
      // YouTube app id on Samsung TVs. If the deep link is refused the TV browser opens the same page.
      try { T.application.launchAppControl(new T.ApplicationControl(VIEW, null, null, null, [new T.ApplicationControlData('PAYLOAD', ['#play?v=' + yt])]), '111299001912', () => {}, web, null); } catch { web(); }
    },
    onBack: (cb) => { backCb = cb; },
    exit,
  };
}
