import type { Card, Core, Download, DownloadState, PlayItem, Platform, Settings, TestResult, TorrFile } from './types';
import { type Http, header, isOk, parseJson } from './http';
import { isSample, isVideo, parseEpisode, parseRelease } from './parser';
import type { Store } from './store';
import { CoreError, arr, endpoint, errorText, form, isLoopback, isObj, magnetHash, num, slimCard, str } from './util';

const NAME = 'qBittorrent';
const BLOCKED = 'qBittorrent отклонил запрос. В его настройках «Веб-интерфейс» добавьте адрес этого устройства в «Пропускать аутентификацию клиентов из белого списка подсетей», '
  + 'а если не поможет — отключите «Защиту от CSRF» и «Проверку заголовка Host». В qBittorrent 5.2 и новее надёжнее вставить API-ключ (qbt_…) вместо пароля';

const STATES: Record<string, DownloadState> = {
  error: 'error', missingFiles: 'error',
  pausedDL: 'paused', stoppedDL: 'paused', queuedDL: 'queued',
  checkingDL: 'checking', checkingUP: 'checking', checkingResumeData: 'checking', moving: 'checking',
  downloading: 'downloading', stalledDL: 'downloading', metaDL: 'downloading', forcedDL: 'downloading', forcedMetaDL: 'downloading', allocating: 'downloading',
  uploading: 'done', stalledUP: 'done', queuedUP: 'done', forcedUP: 'done', pausedUP: 'done', stoppedUP: 'done',
};

export function createQbit(platform: Platform, http: Http, settings: () => Settings, store: Store, addToTorrserver: Core['torrserver']['add']) {
  let session: { id: string; cookie: string; v5?: boolean } | null = null;
  let login: Promise<void> | null = null;

  const cards: Record<string, Card> = {};
  const raw = store.read('hb.downloads');
  if (isObj(raw)) Object.keys(raw).forEach((k) => { if (isObj(raw[k])) cards[k] = raw[k] as unknown as Card; });
  /** Links to .torrent files carry no hash: the card is bound to the torrent that appears next. */
  let waiting: { card: Card; before: Record<string, true>; until: number }[] = [];
  const saveCards = () => store.write('hb.downloads', () => {
    const k = Object.keys(cards); if (k.length > 500) k.slice(0, k.length - 500).forEach((x) => delete cards[x]);
    return cards;
  });

  function conn() {
    const s = settings();
    const e = endpoint(s.qbitUrl, 8080);
    if (!e) throw new CoreError('Не указан адрес qBittorrent. Укажите его в настройках, например 192.168.1.10:8080', 'config');
    const user = s.qbitUser || e.user, pass = s.qbitPass || e.pass;
    const key = /^qbt_\w{28}$/.test(pass.trim()) ? pass.trim() : '';
    return { base: e.base, user, pass, key, id: e.base + '|' + user + '|' + pass };
  }
  const HINT = 'Проверьте, что он запущен и в нём включён веб-интерфейс';

  async function send(path: string, body: string | undefined, timeoutMs: number) {
    const c = conn();
    const origin = new URL(c.base).origin;
    const headers: Record<string, string> = { Referer: c.base + '/', Origin: origin };
    if (c.key) headers.Authorization = 'Bearer ' + c.key;
    else if (session && session.id === c.id && session.cookie) headers.Cookie = session.cookie;
    if (body !== undefined) headers['Content-Type'] = 'application/x-www-form-urlencoded; charset=UTF-8';
    return http({ url: `${c.base}/api/v2/${path}`, method: body === undefined ? 'GET' : 'POST', headers, body, timeoutMs }, NAME, HINT);
  }

  async function signIn(): Promise<void> {
    const c = conn();
    if (c.key || !c.user) { session = { id: c.id, cookie: '' }; return; } // a key, or access without a password
    session = null;
    const res = await send('auth/login', form({ username: c.user, password: c.pass }), 10000);
    const text = res.text.trim();
    if (res.status === 403) throw new CoreError('qBittorrent временно заблокировал это устройство после неудачных попыток входа. Подождите час или перезапустите qBittorrent', 'banned');
    // before 5.2 a wrong password gives 200 "Fails.", so 401 there means the CSRF or Host check
    if (/^Fails/i.test(text)) throw new CoreError('Неверный логин или пароль qBittorrent', 'auth');
    if (res.status === 401) throw new CoreError('qBittorrent не пустил: неверный логин или пароль либо сработала защита. ' + BLOCKED, 'auth');
    if (res.status === 404) throw new CoreError('По этому адресу отвечает не qBittorrent', 'notfound');
    if (!isOk(res)) throw new CoreError(`qBittorrent ответил ошибкой ${res.status}`, 'http');
    // shells with their own cookie jar may hide Set-Cookie: then the jar does the job
    const m = /(?:^|[\s,;])((?:SID|QBT_SID\w*)=[^;,\s]+)/.exec(header(res, 'set-cookie'));
    session = { id: c.id, cookie: m ? m[1] : '' };
  }
  const ensure = async () => {
    if (session && session.id === conn().id) return;
    if (!login) { login = signIn(); login.then(() => { login = null; }, () => { login = null; }); }
    return login;
  };

  async function call(path: string, params?: Record<string, string | number | boolean | undefined>, timeoutMs = 15000, okCodes: number[] = []) {
    await ensure();
    const body = params ? form(params) : undefined;
    let res = await send(path, body, timeoutMs);
    if ((res.status === 403 || res.status === 401) && !conn().key && conn().user) { // the session has expired
      session = null;
      await ensure();
      res = await send(path, body, timeoutMs);
    }
    if (okCodes.indexOf(res.status) >= 0 || isOk(res)) return res;
    if (res.status === 401 || res.status === 403) {
      const c = conn();
      if (c.key) throw new CoreError('qBittorrent не принял API-ключ. Создайте новый в его настройках веб-интерфейса', 'auth');
      throw new CoreError(!c.user ? 'qBittorrent отвечает, но требует вход: укажите в настройках логин и пароль его веб-интерфейса. В версии 5.2 и новее вместо них подойдёт API-ключ (qbt_…) в поле пароля. Без пароля можно войти, если в qBittorrent добавить адрес этого устройства в «Пропускать аутентификацию клиентов из белого списка подсетей»' : BLOCKED, 'auth');
    }
    if (res.status === 404) throw new CoreError('qBittorrent не нашёл эту загрузку: возможно, она удалена', 'notfound');
    if (res.status === 415) throw new CoreError('qBittorrent не смог прочитать торрент-файл', 'link');
    throw new CoreError(`qBittorrent ответил ошибкой ${res.status}`, 'http');
  }

  /** v5 renamed pause/resume to stop/start (Web API 2.11). */
  async function isV5(): Promise<boolean> {
    await ensure();
    if (session && session.v5 !== undefined) return session.v5;
    const m = /^(\d+)\.(\d+)/.exec((await call('app/webapiVersion')).text.trim());
    const v5 = !!m && (+m[1] > 2 || (+m[1] === 2 && +m[2] >= 11));
    if (session) session.v5 = v5;
    return v5;
  }
  async function toggle(hash: string, run: boolean) {
    const [a, b] = run ? ['start', 'resume'] : ['stop', 'pause'];
    const v5 = await isV5();
    const res = await call('torrents/' + (v5 ? a : b), { hashes: hash }, 15000, [404]);
    if (res.status === 404) await call('torrents/' + (v5 ? b : a), { hashes: hash });
  }
  const info = async (hash?: string) => arr(parseJson(await call('torrents/info' + (hash ? '?hashes=' + encodeURIComponent(hash) : '')), NAME)).filter((x) => x && x.hash);

  const bind = (list: any[]) => {
    if (!waiting.length) return;
    const now = Date.now();
    waiting = waiting.filter((w) => {
      const fresh = list.filter((x) => !w.before[x.hash] && !cards[x.hash]);
      if (fresh.length === 1) { cards[fresh[0].hash] = w.card; saveCards(); return false; }
      return now < w.until && fresh.length === 0; // several at once: guessing would mix up the cards
    });
  };

  const api: Core['downloads'] = {
    async test(): Promise<TestResult> {
      try {
        session = null;
        const v = (await call('app/version')).text.trim();
        if (!/^v?\d+\.\d+/.test(v)) throw new CoreError('По этому адресу отвечает не qBittorrent', 'format');
        return { ok: true, info: 'qBittorrent ' + v };
      } catch (e) { return { ok: false, message: errorText(e) }; }
    },
    async add(link, card) {
      const before = await info();
      const hash = magnetHash(link);
      if (hash && before.some((x) => x.hash === hash)) {
        if (card) { cards[hash] = slimCard(card); saveCards(); }
        await toggle(hash, true); // already there: just make sure it is running
        return;
      }
      const category = settings().qbitCategory.trim();
      if (category) await call('torrents/createCategory', { category, savePath: '' }, 15000, [400, 409]); // 409: it exists
      const res = await call('torrents/add', { urls: link, category: category || undefined, paused: false, stopped: false }, 60000, [409]);
      if (res.status === 409 || /^Fails/i.test(res.text.trim())) throw new CoreError('qBittorrent не принял раздачу. Возможно, она уже есть в списке или ссылка устарела', 'link');
      if (card) {
        if (hash) { cards[hash] = slimCard(card); saveCards(); } else {
          const known: Record<string, true> = {};
          before.forEach((x) => { known[x.hash] = true; });
          waiting.push({ card: slimCard(card), before: known, until: Date.now() + 180000 });
        }
      }
    },
    async list() {
      const xs = await info();
      bind(xs);
      return xs.sort((a, b) => num(b.added_on) - num(a.added_on)).map((x): Download => {
        const progress = Math.min(1, num(x.progress));
        const d: Download = {
          hash: str(x.hash), name: str(x.name), progress, size: num(x.size) > 0 ? num(x.size) : 0, downSpeed: num(x.dlspeed), upSpeed: num(x.upspeed),
          seeds: num(x.num_seeds), peers: num(x.num_leechs), ratio: Math.max(0, num(x.ratio)),
          state: STATES[str(x.state)] || (progress >= 1 ? 'done' : 'downloading'),
        };
        if (num(x.eta) > 0 && num(x.eta) < 8640000 && d.state === 'downloading') d.eta = num(x.eta); // 8640000 stands for infinity
        const path = str(x.content_path) || str(x.save_path); if (path) d.savePath = path;
        if (cards[d.hash]) d.card = cards[d.hash];
        return d;
      });
    },
    async files(hash) {
      const res = await call('torrents/files?hash=' + encodeURIComponent(hash));
      const all = arr(parseJson(res, NAME)).map((f, i): TorrFile => {
        const path = str(f.name).replace(/\\/g, '/');
        return { index: f.index === undefined ? i : num(f.index), path, name: path.split('/').pop() || path, size: num(f.size) };
      });
      const videos = all.filter((f) => isVideo(f.path) && !isSample(f.path, f.size));
      const card = cards[hash];
      const release = parseRelease(all.length ? all[0].path.split('/')[0] : '');
      return videos.map((f) => ({ ...f, ...(card && card.type === 'movie' ? {} : parseEpisode(f.path, release.seasons.length === 1 ? release.seasons[0] : undefined)) }));
    },
    pause: (hash) => toggle(hash, false),
    resume: (hash) => toggle(hash, true),
    async remove(hash, deleteFiles) {
      await call('torrents/delete', { hashes: hash, deleteFiles: !!deleteFiles });
      if (cards[hash]) { delete cards[hash]; saveCards(); }
    },
    async play(d) {
      const x = (await info(d.hash))[0];
      if (!x) throw new CoreError('Этой загрузки больше нет в qBittorrent', 'notfound');
      const card = d.card || cards[d.hash];
      return addToTorrserver(str(x.magnet_uri) || 'magnet:?xt=urn:btih:' + d.hash, card ? { title: card.title, poster: card.poster, card } : { title: d.name });
    },
    async localFiles(d): Promise<PlayItem[]> {
      if (platform.id !== 'mac' && platform.id !== 'android') return [];
      const { base } = conn();
      const ips = isLoopback(base) ? [] : await platform.localIps().catch((): string[] => []);
      if (!isLoopback(base) && ips.indexOf(new URL(base).hostname) < 0) return [];
      const x = (await info(d.hash))[0];
      const dir = x ? str(x.save_path).replace(/\\/g, '/').replace(/\/+$/, '') : '';
      if (!dir) return [];
      const list = arr(parseJson(await call('torrents/files?hash=' + encodeURIComponent(d.hash)), NAME));
      const done: Record<string, true> = {};
      list.forEach((f) => { if (num(f.progress) >= 1) done[str(f.name).replace(/\\/g, '/')] = true; });
      const card = d.card || cards[d.hash];
      return (await api.files(d.hash)).filter((f) => done[f.path]).map((f): PlayItem => {
        const p = `${dir}/${f.path}`;
        const item: PlayItem = { url: 'file://' + (p[0] === '/' ? '' : '/') + p.split('/').map(encodeURIComponent).join('/').replace(/^\/?([a-z])%3A/i, '$1:'), title: card ? card.title : f.name };
        if (card) { item.card = card; if (card.poster) item.poster = card.poster; }
        if (f.season !== undefined) item.season = f.season;
        if (f.episode !== undefined) item.episode = f.episode;
        return item;
      });
    },
    async boost(): Promise<TestResult> {
      try {
        const cur = parseJson(await call('app/preferences'), NAME);
        if (!isObj(cur) || cur.max_connec === undefined) throw new CoreError('qBittorrent не отдал свои настройки', 'format');
        const next: Record<string, unknown> = {};
        // -1 means "no limit" and is never lowered
        const raise = (k: string, v: number) => { if (cur[k] !== undefined && num(cur[k]) >= 0 && num(cur[k]) < v) next[k] = v; };
        ['dl_limit', 'up_limit'].forEach((k) => { if (num(cur[k]) > 0) next[k] = 0; });
        raise('max_connec', 500);
        raise('max_connec_per_torrent', 150);
        if (cur.queueing_enabled) {
          raise('max_active_downloads', 8); raise('max_active_uploads', 8); raise('max_active_torrents', 20);
          if (cur.dont_count_slow_torrents === false) next.dont_count_slow_torrents = true;
        }
        if (Object.keys(next).length) await call('app/setPreferences', { json: JSON.stringify(next) });
        const alt = (await call('transfer/speedLimitsMode')).text.trim() === '1';
        if (alt) await call('transfer/toggleSpeedLimitsMode', {});
        let text = Object.keys(next).length || alt ? 'Готово: ограничения скорости сняты, соединений больше' : 'Уже настроено на максимальную скорость';
        if (cur.scheduler_enabled) text += '. В qBittorrent включено расписание ограничений: по нему скорость может снова снижаться';
        return { ok: true, info: text };
      } catch (e) { return { ok: false, message: errorText(e) }; }
    },
  };
  return api;
}
