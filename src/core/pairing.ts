import type { Core, Found, Platform, Settings } from './types';
import { type Http, isOk } from './http';
import type { SettingsBox } from './settings';
import type { GoogleAccess } from './sync';
import { PAIR_PORT, type createDiscovery, isPrivateIp } from './discovery';
import { CoreError, endpoint, isLoopback, isObj, str } from './util';

export function createPairing(platform: Platform, http: Http, settings: SettingsBox, discovery: ReturnType<typeof createDiscovery>,
  sync: { access(): GoogleAccess | null; adopt(a: GoogleAccess): void }): Core['pairing'] {
  /** On the other device "localhost" would mean that device, so replace it with this one's LAN address. */
  const toLan = (url: string, ip: string | undefined, port: number): string => {
    const e = endpoint(url, port);
    if (!e || !isLoopback(url)) return url;
    if (!ip) return '';
    const u = new URL(e.base);
    u.hostname = ip;
    return u.href.replace(/\/+$/, '');
  };
  return {
    canHost: () => typeof platform.hostPairing === 'function',
    async host() {
      if (!platform.hostPairing) throw new CoreError('Это устройство не может передавать настройки. Начните с телефона или компьютера', 'unsupported');
      const ip = (await platform.localIps().catch((): string[] => [])).filter(isPrivateIp)[0];
      const o = JSON.parse(settings.exportJson()) as { settings: Partial<Settings> };
      const s = o.settings;
      s.torrservers = (s.torrservers || []).filter((x) => ip || !isLoopback(x.url)).map((x) => {
        if (!isLoopback(x.url)) return x;
        const { id: _own, ...rest } = x; // a new id: the entry here must keep its localhost address
        return { ...rest, url: toLan(x.url, ip, 8090), name: isLoopback(x.name) ? '' : x.name } as typeof x;
      });
      (['torrserverUrl', 'torrserverUser', 'torrserverPass'] as const).forEach((k) => delete s[k]); // the list has it all
      s.qbitUrl = toLan(s.qbitUrl || '', ip, 8080);
      s.indexers = (s.indexers || []).map((i) => ({ ...i, url: toLan(i.url, ip, i.kind === 'jackett' ? 9117 : i.kind === 'prowlarr' ? 9696 : 8090) }));
      // values this device does not have must not erase the ones on the other device
      (Object.keys(s) as (keyof Settings)[]).forEach((k) => { const v = s[k]; if (v === '' || (Array.isArray(v) && !v.length)) delete s[k]; });
      return platform.hostPairing(JSON.stringify({ app: 'homebox', kind: 'pair', v: 1, settings: s, google: sync.access() || undefined }));
    },
    async receive(code, url) {
      const digits = code.replace(/\D/g, '');
      if (digits.length !== 6) throw new CoreError('Код состоит из 6 цифр', 'code');
      let bases: string[];
      if (url && url.trim()) {
        const e = endpoint(url, PAIR_PORT);
        if (!e) throw new CoreError('Неверный адрес устройства. Например: 192.168.1.5', 'config');
        bases = [e.base.replace(/\/homebox(?:\/.*)?$/, '')];
      } else {
        const found: Found[] = await discovery.scan(() => undefined, undefined, undefined, 'homebox');
        bases = found.map((f) => f.url);
        if (!bases.length) throw new CoreError('Второе устройство не найдено. Откройте на нём «Передать настройки» и проверьте, что оба подключены к одной сети. Можно ввести его адрес вручную', 'notfound');
      }
      let last: CoreError = new CoreError('Неверный код. Проверьте цифры на другом устройстве', 'code');
      for (const base of bases) {
        try {
          const res = await http({ url: base + '/homebox/pair', method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: digits }), timeoutMs: 8000 }, 'Второе устройство');
          if (res.status === 403) { last = new CoreError('Неверный код. Проверьте цифры на другом устройстве', 'code'); continue; }
          if (res.status === 410 || res.status === 429) { last = new CoreError('Код больше не действует. Получите новый на другом устройстве', 'expired'); continue; }
          if (!isOk(res)) { last = new CoreError(`Второе устройство ответило ошибкой ${res.status}`, 'http'); continue; }
          let p: unknown;
          try { p = JSON.parse(str(JSON.parse(res.text).payload)); } catch { p = null; }
          if (!isObj(p) || p.app !== 'homebox' || !isObj(p.settings)) { last = new CoreError('Второе устройство прислало непонятные данные. Обновите приложение на обоих', 'format'); continue; }
          settings.importJson(JSON.stringify({ app: 'homebox', settings: p.settings }));
          if (isObj(p.google) && str(p.google.refreshToken)) {
            const a: GoogleAccess = { refreshToken: str(p.google.refreshToken) };
            if (p.google.account) a.account = str(p.google.account);
            sync.adopt(a);
          }
          return;
        } catch (e) {
          // the other device closes its port after five wrong codes, after five minutes and when its screen is left
          last = e instanceof CoreError && (e.code === 'network' || e.code === 'timeout') ? new CoreError('Второе устройство не отвечает: код больше не действует или устройства в разных сетях. Получите на нём новый код', 'network')
            : e instanceof CoreError ? e : new CoreError('Не удалось получить настройки', 'error');
        }
      }
      throw last;
    },
  };
}
