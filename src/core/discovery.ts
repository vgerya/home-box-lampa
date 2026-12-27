import type { Found, HttpResponse, Platform, Settings } from './types';
import { type Http, isOk } from './http';
import { builtInServer } from './torrserver';
import { endpoint, isIp, isObj, str, within } from './util';

type Kind = Found['kind'];
export const PAIR_PORT = 8097;
const PORTS: [Kind, number][] = [['torrserver', 8090], ['homebox', PAIR_PORT], ['jackett', 9117], ['prowlarr', 9696], ['qbittorrent', 8080]];
/** Second usual places, tried only where something has answered: a full scan of one more port would take several seconds. */
const EXTRA: [Kind, number][] = [['qbittorrent', 8091]];
const PATHS: Record<Kind, string> = { torrserver: '/echo', homebox: '/homebox/hello', jackett: '/UI/Login', prowlarr: '/', qbittorrent: '/' };

/** Recognises a service by its answer, so an unrelated web server on the same port is not offered. */
function identify(kind: Kind, res: HttpResponse): string | null {
  const t = res.text.slice(0, 200000);
  switch (kind) {
    case 'torrserver': return isOk(res) && /^(?:TorrServer\s*)?MatriX[\w. -]{0,30}$/i.test(t.trim()) ? 'TorrServer ' + t.trim().replace(/^TorrServer\s*/i, '') : null;
    case 'jackett': return /jackett/i.test(t) ? 'Jackett' : null;
    case 'prowlarr': return /prowlarr/i.test(t) ? 'Prowlarr' : null;
    case 'qbittorrent': return /qbittorrent/i.test(t) ? 'qBittorrent' : null;
    case 'homebox':
      try { const j = JSON.parse(t); return isObj(j) && j.app === 'homebox' ? 'Хоум Бокс: ' + (str(j.name).slice(0, 60) || 'устройство') : null; } catch { return null; }
  }
}
export function isPrivateIp(ip: string): boolean {
  return isIp(ip) && /^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|169\.254\.|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/.test(ip);
}

export function createDiscovery(platform: Platform, http: Http, settings: () => Settings) {
  async function scan(onFound: (f: Found) => void, onProgress?: (done: number, total: number) => void, signal?: AbortSignal, only?: Kind): Promise<Found[]> {
    const found: Found[] = [];
    const seen: Record<string, true> = {};
    const jobs: { kind: Kind; base: string; ms: number }[] = [];
    const push = (kind: Kind, base: string, ms: number) => {
      if ((only && kind !== only) || seen[kind + base]) return;
      seen[kind + base] = true;
      jobs.push({ kind, base, ms });
    };
    const ports = PORTS.filter(([k]) => !only || k === only);
    const own = (await within(platform.localIps(), 3000, [] as string[])).filter(isPrivateIp);

    // 1. addresses used before; this device by its LAN address (other devices can use that one), then localhost
    const s = settings();
    const known: [Kind, string, number][] = [['torrserver', s.torrserverUrl || builtInServer(), 8090], ['qbittorrent', s.qbitUrl, 8080]];
    (s.torrservers || []).forEach((x) => known.push(['torrserver', x.url, 8090]));
    s.indexers.forEach((i) => { if (i.kind === 'jackett' || i.kind === 'prowlarr') known.push([i.kind, i.url, i.kind === 'jackett' ? 9117 : 9696]); });
    known.forEach(([k, url, port]) => {
      const e = endpoint(url, port);
      if (e) push(k, e.base.replace(/\/(?:UI|api)(?:\/.*)?$/i, ''), 3000);
    });
    ports.forEach(([k, p]) => own.forEach((ip) => push(k, `http://${ip}:${p}`, 2000)));
    ports.forEach(([k, p]) => push(k, `http://127.0.0.1:${p}`, 2000));
    const first = jobs.length;

    // 2. the whole /24, service by service, so that TorrServer is found first
    const nets = (own.length ? own : ['192.168.0.0', '192.168.1.0', '10.0.0.0']).map((ip) => ip.replace(/\.\d+$/, '.'));
    ports.forEach(([k, p]) => nets.filter((n, i) => nets.indexOf(n) === i).slice(0, 3).forEach((n) => {
      for (let i = 1; i < 255; i++) push(k, `http://${n}${i}:${p}`, 1200);
    }));

    let done = 0, next = 0;
    const alive: Record<string, true> = {};
    const probe = async (j: { kind: Kind; base: string; ms: number }): Promise<void> => {
      try {
        const res = await http({ url: j.base + PATHS[j.kind], timeoutMs: j.ms, signal }, 'Поиск');
        const label = identify(j.kind, res);
        const local = /\/\/127\./.test(j.base);
        // the same service on this device, already found by its LAN address
        const dup = found.some((f) => f.kind === j.kind && (f.url === j.base || (local && own.some((ip) => f.url.indexOf(`//${ip}:`) >= 0))));
        if (label && !dup && !(signal && signal.aborted)) { const f = { kind: j.kind, url: j.base, label }; found.push(f); onFound(f); }
        const host = new URL(j.base).hostname;
        if (!alive[host]) {
          alive[host] = true;
          for (const [k, p] of EXTRA) if ((!only || k === only) && !seen[k + `http://${host}:${p}`]) { seen[k + `http://${host}:${p}`] = true; await probe({ kind: k, base: `http://${host}:${p}`, ms: 2000 }); }
        }
      } catch { /* nobody there */ }
    };
    const work = async (end: number) => {
      while (next < end && !(signal && signal.aborted)) {
        await probe(jobs[next++]);
        done++;
        if (onProgress && !(signal && signal.aborted) && (done % 10 === 0 || done === jobs.length)) onProgress(done, jobs.length);
      }
    };
    const pool = (n: number, end: number) => Promise.all(Array.from({ length: n }, () => work(end)));
    // localhost must come after the LAN address of the same device, so the first group runs in two steps
    const localStart = jobs.findIndex((j) => /\/\/127\.0\.0\.1:/.test(j.base) && j.ms === 2000);
    await pool(8, localStart < 0 ? first : localStart);
    await pool(8, first);
    await pool(48, jobs.length);
    return found;
  }
  return { scan };
}
