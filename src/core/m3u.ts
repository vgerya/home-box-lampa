import type { Channel, Settings } from './types';
import { type Http, isOk } from './http';
import { Cache, CoreError, endpoint, hashStr, settle } from './util';

/** Extended M3U: tvg-name, tvg-logo, group-title, commas inside quotes, #EXTGRP, BOM, relative links. */
export function parseM3u(text: string, baseUrl = '', idPrefix = ''): Channel[] {
  const out: Channel[] = [];
  const used: Record<string, number> = {};
  let name = '', logo = '', group = '', pending = false;
  const m3u = /^\s*#EXT/i.test(text.replace(/^\uFEFF/, '')); // otherwise only full links count: a login page is not a list of channels
  text.replace(/^\uFEFF/, '').split(/\r\n|\n|\r/).forEach((rawLine) => {
    const line = rawLine.trim();
    if (!line) return;
    if (/^#EXTINF/i.test(line)) {
      const attrs: Record<string, string> = {};
      // take the attributes out first: a comma inside quotes must not end them
      const rest = line.replace(/^#EXTINF\s*:?\s*/i, '').replace(/([\w-]+)=(?:"([^"]*)"|'([^']*)'|([^\s",]+))/g, (_, k: string, a, b, c) => {
        attrs[k.toLowerCase()] = String(a !== undefined ? a : b !== undefined ? b : c).trim(); return '';
      });
      const comma = rest.indexOf(',');
      name = (comma >= 0 ? rest.slice(comma + 1).trim() : '') || attrs['tvg-name'] || '';
      logo = attrs['tvg-logo'] || attrs.logo || '';
      group = attrs['group-title'] || '';
      pending = true;
      return;
    }
    if (/^#EXTGRP\s*:/i.test(line)) { if (!group) group = line.replace(/^#EXTGRP\s*:\s*/i, ''); return; }
    if (line[0] === '#') return;
    let url = line.split('|')[0].trim(); // "url|User-Agent=..." is a player-specific extension
    if (!/^[a-z][a-z0-9+.-]*:/i.test(url)) { if (!m3u && !pending) return; try { url = new URL(url, baseUrl).href; } catch { url = ''; } }
    if (/^(?:https?|rtmps?|rtsp|rtp|udp|mms|mmsh):/i.test(url)) {
      let id = idPrefix + hashStr(url);
      used[id] = (used[id] || 0) + 1;
      if (used[id] > 1) id += '-' + used[id];
      const c: Channel = { id, name: (pending && name) || url.split('/').pop() || url, url };
      if (group) c.group = group;
      if (/^https?:/i.test(logo)) c.logo = logo;
      out.push(c);
    }
    name = logo = group = ''; pending = false;
  });
  return out;
}

export function createChannels(http: Http, settings: () => Settings) {
  const cache = new Cache(20);
  return {
    async list(): Promise<Channel[]> {
      const lists = settings().playlists.filter((p) => p.url.trim());
      const got = await settle(lists.map((p) => cache.get(p.id + '|' + p.url, 600000, async () => {
        const url = /^https?:\/\//i.test(p.url.trim()) ? p.url.trim() : (endpoint(p.url, 80) || { base: '' }).base;
        const label = `Плейлист «${p.name || 'без названия'}»`;
        const res = await http({ url, timeoutMs: 30000 }, label);
        if (!isOk(res)) throw new CoreError(`${label} не загрузился: ошибка ${res.status}`, 'http');
        const channels = parseM3u(res.text, res.finalUrl || url, p.id + ':');
        if (!channels.length) throw new CoreError(`${label}: каналов не найдено. Нужна ссылка на файл M3U или M3U8`, 'format');
        return channels;
      })));
      const out: Channel[] = [];
      got.forEach((g) => { if (g.ok) out.push(...g.value); });
      const bad = got.filter((g) => !g.ok)[0];
      if (!out.length && bad && !bad.ok) throw bad.error;
      return out;
    },
  };
}
