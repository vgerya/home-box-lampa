import type { HttpRequest, Platform } from '../core/types';
import { avplayEngine } from './player/avplay';
import { runPlayer } from './player/overlay';
import { isHttp, privateIp, rtcIps, xhr, youtubeId } from './util';

const W = window as any;
// Volume, Home and the arrows work without registration.
// Digits 0-9 jump to 0-90 % of the video in the player; Info and the yellow key show the loading statistics.
const KEYS = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', 'MediaPlayPause', 'MediaPlay', 'MediaPause', 'MediaStop', 'MediaRewind', 'MediaFastForward', 'MediaTrackPrevious', 'MediaTrackNext', 'ChannelUp', 'ChannelDown', 'Info', 'ColorF2Yellow'];

export function tizenPlatform(): Platform {
  KEYS.forEach((k) => { try { W.tizen.tvinputdevice.registerKey(k); } catch { /* not on this remote */ } });
  let model = ''; try { model = W.webapis.productinfo.getRealModel() || W.webapis.productinfo.getModel(); } catch { /* privilege or old firmware */ }
  let backCb: (() => boolean) | null = null;
  const http = (r: HttpRequest) => xhr(r, true); // cookies (qBittorrent session) are kept by the TV web engine itself
  const exit = () => { try { W.tizen.application.getCurrentApplication().exit(); } catch { /* emulator */ } };
  window.addEventListener('keydown', (e) => { if (e.keyCode === 10009 && backCb && !e.repeat && !/^(INPUT|TEXTAREA)$/.test((e.target as HTMLElement).tagName)) { if (!backCb()) exit(); } });
  return {
    id: 'tizen', deviceName: 'Телевизор Samsung' + (model ? ' ' + model : ''),
    http,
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
    play: (items, index, o) => runPlayer(avplayEngine, items, index, { tv: true, plane: true, onProgress: o.onProgress, http }),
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
