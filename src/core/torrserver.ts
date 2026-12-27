import type { Card, Chapter, Core, TestResult, TorrFile, TorrServerEntry, TorrServerHealth, TorrStatus } from './types';
import { type Http, isOk, parseJson } from './http';
import type { LibraryBox } from './library';
import type { SettingsBox } from './settings';
import { isSample, isVideo, parseEpisode, parseRelease } from './parser';
import { Cache, CoreError, arr, base64Utf8, endpoint, errorText, isObj, magnetHash, normHash, num, sleep, slimCard, str, throwIfAborted, within } from './util';

const NAME = 'TorrServer';
const STATES = ['Добавлен', 'Получение данных', 'Буферизация', 'Работает', 'Закрыт', 'Сохранён'];

/** Optional address given at build time (VITE_TORRSERVER_URL), for a household that builds its own copy. */
export const builtInServer = (): string => String(import.meta.env.VITE_TORRSERVER_URL || '').trim();

export function createTorrserver(http: Http, box: SettingsBox, library: LibraryBox) {
  const servers = box.servers;
  // a reverse proxy in front of TorrServer may guard even /stream; learned once per address
  const guarded: Record<string, boolean> = {};

  interface Conn { id: string; base: string; user: string; pass: string; auth: Record<string, string> }
  function connect(s: Omit<TorrServerEntry, 'name'>): Conn {
    const e = endpoint(s.url, 8090);
    if (!e) throw new CoreError('Неверный адрес TorrServer. Например: 192.168.1.10:8090', 'config');
    const user = e.user || s.user || '';
    const pass = (e.user ? e.pass : s.pass) || '';
    return { id: s.id, base: e.base, user, pass, auth: user ? { Authorization: 'Basic ' + base64Utf8(user + ':' + pass) } : {} };
  }
  function current(): Conn {
    const s = servers.active();
    if (!s) throw new CoreError('Не указан адрес TorrServer. Укажите его в настройках, например 192.168.1.10:8090', 'config');
    return connect(s);
  }
  // A torrent stays with the server it was opened on, whatever the user switches to meanwhile
  const bound = new Map<string, Conn>();
  const listed = new Map<string, string>(); // hash -> address of the server whose list has shown it last
  const bind = (hash: string, c: Conn) => { bound.delete(hash); bound.set(hash, c); if (bound.size > 200) bound.delete(bound.keys().next().value as string); };
  /** Server of a torrent that is already open. */
  function connOf(hash: string): Conn {
    const c = bound.get(hash);
    if (!c) return current();
    const e = servers.get(c.id);
    if (e) { const now = connect(e); if (now.base === c.base) return now; } // the password may have been corrected
    return c;
  }
  /** Server for a torrent that is being opened now: picked from the list of the active server, or bound by add(). */
  function connFor(hash: string): Conn {
    const a = servers.active();
    if (a) { const c = connect(a); if (listed.get(hash) === c.base) return c; }
    return connOf(hash);
  }
  const HINT = 'Проверьте, что он запущен и устройства в одной сети';
  async function post(path: string, body: unknown, timeoutMs = 15000, c: Conn = current(), signal?: AbortSignal) {
    const res = await http({ url: c.base + path, method: 'POST', headers: { 'Content-Type': 'application/json', ...c.auth }, body: JSON.stringify(body), timeoutMs, signal }, NAME, HINT);
    if (res.status === 401 || res.status === 403) {
      throw new CoreError(c.user ? 'TorrServer не принял логин или пароль' : 'TorrServer защищён паролем. Укажите логин и пароль в настройках', 'auth');
    }
    servers.confirm(c.id);
    return res;
  }

  async function viewed(hash: string, c: Conn): Promise<Record<number, number>> {
    const out: Record<number, number> = {};
    try {
      const res = await post('/viewed', { action: 'list', hash }, 5000, c);
      if (isOk(res)) arr(parseJson(res, NAME)).forEach((v) => { if (v) out[num(v.file_index)] = num(v.timecode); });
    } catch { /* marks are optional */ }
    return out;
  }

  function mapStatus(j: any, marks: Record<number, number> = {}): TorrStatus {
    const hash = str(j.hash).toLowerCase();
    let card: Card | undefined;
    try { const d = JSON.parse(str(j.data)); if (isObj(d) && isObj(d.homebox) && str(d.homebox.id)) card = d.homebox as unknown as Card; } catch { /* data of another client */ }
    const release = parseRelease(str(j.name) || str(j.title));
    const alt = parseRelease(str(j.title));
    const all = arr(j.file_stats).map((f) => ({ index: num(f.id), path: str(f.path), size: num(f.length) }));
    const videos = all.filter((f) => isVideo(f.path));
    const main = videos.filter((f) => !isSample(f.path, f.size));
    const list = main.length ? main : videos;
    // "season 1" is assumed only for a series, otherwise the season stays unknown
    const only = release.seasons.length === 1 ? release.seasons[0] : alt.seasons.length === 1 ? alt.seasons[0] : card && card.type === 'tv' ? 1 : undefined;
    const files = list.map((f): TorrFile => {
      const o: TorrFile = { ...f, name: f.path.split('/').pop() || f.path };
      const ep = card && card.type === 'movie' ? {} : parseEpisode(f.path, only);
      if (ep.season !== undefined) o.season = ep.season;
      if (ep.episode !== undefined && list.length > 1 || ep.episode !== undefined && ep.season !== undefined) o.episode = ep.episode;
      if (marks[f.index] !== undefined) {
        o.viewedAt = 1;
        if (marks[f.index] > 0) o.timecode = marks[f.index];
      }
      return o;
    });
    const n = (x?: number) => (x === undefined ? 1e6 : x);
    files.sort((a, b) => n(a.season) - n(b.season) || n(a.episode) - n(b.episode) || a.index - b.index);
    const st: TorrStatus = {
      hash, title: str(j.title) || str(j.name), state: STATES[num(j.stat)] || str(j.stat_string) || 'Неизвестно', files,
      downSpeed: num(j.download_speed), upSpeed: num(j.upload_speed), peers: num(j.active_peers), seeds: num(j.connected_seeders),
      preloaded: num(j.preloaded_bytes), preloadSize: num(j.preload_size), size: num(j.torrent_size),
    };
    if (j.poster) st.poster = str(j.poster);
    if (card) st.card = card;
    return st;
  }

  async function raw(hash: string, c: Conn, signal?: AbortSignal): Promise<any> {
    const res = await post('/torrents', { action: 'get', hash }, 10000, c, signal);
    if (res.status === 404) throw new CoreError('Этого торрента больше нет в TorrServer. Откройте раздачу заново', 'notfound');
    if (!isOk(res)) throw new CoreError(`TorrServer ответил ошибкой ${res.status}`, 'http');
    return parseJson(res, NAME);
  }

  async function probeGuard(c: Conn): Promise<void> {
    if (!c.user || guarded[c.base] !== undefined) return;
    guarded[c.base] = false;
    // TorrServer itself always answers /echo and plays added torrents without a password
    try { guarded[c.base] = (await http({ url: c.base + '/echo', timeoutMs: 4000 }, NAME)).status === 401; } catch { delete guarded[c.base]; }
  }

  const api: Core['torrserver'] = {
    async test(url): Promise<TestResult> {
      try {
        const same = url ? servers.byBase(url) : undefined;
        // a saved password never goes to an address it was not entered for
        const c = !url ? current() : connect(same ? { ...same, url } : { id: '', url });
        const res = await http({ url: c.base + '/echo', headers: c.auth, timeoutMs: 6000 }, NAME, HINT);
        if (res.status === 401) throw new CoreError('Сервер просит логин и пароль', 'auth');
        const v = res.text.trim();
        if (!isOk(res) || !/^[\w. -]{1,40}$/.test(v)) throw new CoreError('По этому адресу отвечает не TorrServer', 'format');
        if (/^1\./.test(v)) throw new CoreError(`Слишком старая версия TorrServer (${v}). Нужна MatriX`, 'old');
        const list = await post('/torrents', { action: 'list' }, 8000, c); // /echo is open, this one checks the password
        if (!isOk(list)) throw new CoreError(`TorrServer ответил ошибкой ${list.status}`, 'http');
        return { ok: true, info: 'TorrServer ' + v.replace(/^TorrServer\s*/i, '') };
      } catch (e) { return { ok: false, message: errorText(e) }; }
    },
    async add(link, meta) {
      const data = meta.card ? JSON.stringify({ homebox: slimCard(meta.card) }) : '';
      await ready();
      const c = current();
      const [res] = await Promise.all([
        post('/torrents', { action: 'add', link, title: meta.title, poster: meta.poster || (meta.card && meta.card.poster) || '', data, save_to_db: !!meta.save }, 70000, c),
        probeGuard(c),
      ]);
      if (!isOk(res)) {
        throw new CoreError(/^magnet:/i.test(link) ? 'TorrServer не смог добавить эту раздачу'
          : 'TorrServer не смог скачать .torrent-файл. Проверьте, что с его устройства доступен адрес источника', 'link');
      }
      const hash = normHash(parseJson(res, NAME).hash) || magnetHash(link);
      if (!hash) throw new CoreError('TorrServer не вернул код раздачи', 'format');
      bind(hash, c);
      return hash;
    },
    async status(hash) {
      const st = mapStatus(await raw(hash, connOf(hash)));
      if (st.files.length) library.learnFiles(hash, st.files);
      return st;
    },
    async waitFiles(hash, onTick, signal) {
      const c = connFor(hash);
      bind(hash, c);
      const until = Date.now() + 90000;
      let errors = 0;
      for (;;) {
        throwIfAborted(signal);
        let j: any = null;
        try { j = await raw(hash, c, signal); errors = 0; } catch (e) {
          if (!(e instanceof CoreError) || (e.code !== 'network' && e.code !== 'timeout' && e.code !== 'http') || ++errors >= 4) throw e;
        }
        if (j) {
          if (arr(j.file_stats).length) {
            const st = mapStatus(j, await viewed(hash, c));
            if (!st.files.length) throw new CoreError('В этой раздаче нет видеофайлов', 'novideo');
            library.learnFiles(hash, st.files);
            if (onTick) onTick(st);
            return st;
          }
          if (onTick) onTick(mapStatus(j));
        }
        if (Date.now() > until) throw new CoreError('Не удалось получить список файлов: сейчас никто не раздаёт. Выберите другую раздачу', 'nopeers');
        await sleep(1000, signal);
      }
    },
    streamUrl(hash, file) {
      const c = connOf(hash);
      let base = c.base;
      if (guarded[base]) base = base.replace('://', `://${encodeURIComponent(c.user)}:${encodeURIComponent(c.pass)}@`);
      return `${base}/stream/${encodeURIComponent(file.name)}?link=${encodeURIComponent(hash)}&index=${file.index}&play`;
    },
    async preload(hash, file) {
      const c = connOf(hash);
      try {
        // answers when the buffer is full; progress is visible through status()
        const res = await http({ url: `${c.base}/stream/${encodeURIComponent(file.name)}?link=${encodeURIComponent(hash)}&index=${file.index}&preload`, headers: c.auth, timeoutMs: 120000 }, NAME, HINT);
        if (res.status === 401) throw new CoreError('TorrServer не принял логин или пароль', 'auth');
        if (!isOk(res)) throw new CoreError('TorrServer не смог начать загрузку: раздача не отвечает', 'nopeers');
      } catch (e) { if (!(e instanceof CoreError) || e.code !== 'timeout') throw e; } // a slow torrent keeps buffering anyway
    },
    async list() {
      await ready();
      const c = current();
      const res = await post('/torrents', { action: 'list' }, 15000, c);
      if (!isOk(res)) throw new CoreError(`TorrServer ответил ошибкой ${res.status}`, 'http');
      const out = arr(parseJson(res, NAME)).map((j) => mapStatus(j)).filter((s) => s.hash);
      listed.forEach((base, hash) => { if (base === c.base) listed.delete(hash); });
      out.forEach((s) => listed.set(s.hash, c.base));
      return out;
    },
    async remove(hash) {
      const res = await post('/torrents', { action: 'rem', hash }, 15000, connFor(hash));
      if (!isOk(res)) throw new CoreError(`TorrServer не удалил раздачу: ошибка ${res.status}`, 'http');
    },
    async boost(): Promise<TestResult> {
      try {
        const c = current();
        const load = async () => {
          const r = await post('/settings', { action: 'get' }, 15000, c);
          const s = isOk(r) ? parseJson(r, NAME) : null;
          if (!isObj(s) || s.CacheSize === undefined) throw new CoreError('TorrServer не отдал свои настройки', 'format');
          return s;
        };
        const cur = await load();
        const next: Record<string, unknown> = { ...cur }; // unknown fields travel back untouched
        const MB = 1048576;
        const cache = num(cur.CacheSize);
        const raise = (k: string, v: number) => { if (cur[k] !== undefined && num(cur[k]) < v) next[k] = v; };
        raise('CacheSize', 256 * MB);
        raise('ConnectionsLimit', 100);
        raise('ReaderReadAHead', 95);
        ['DownloadRateLimit', 'UploadRateLimit'].forEach((k) => { if (num(cur[k])) next[k] = 0; });
        // PreloadCache is a percentage: keep the same number of bytes, or a bigger cache would delay the start
        if (next.CacheSize !== cur.CacheSize && num(cur.PreloadCache) > 0 && cache > 0) {
          next.PreloadCache = Math.max(1, Math.round(num(cur.PreloadCache) * cache / num(next.CacheSize)));
        }
        const changed = Object.keys(next).filter((k) => next[k] !== cur[k]);
        const info = `кэш ${Math.round(num(next.CacheSize) / MB)} МБ, соединений ${num(next.ConnectionsLimit)}, без ограничений скорости`;
        if (!changed.length) return { ok: true, info: 'Уже настроено: ' + info };
        const res = await post('/settings', { action: 'set', sets: next }, 60000, c); // TorrServer restarts its client here
        if (!isOk(res)) throw new CoreError(`TorrServer не принял настройки: ошибка ${res.status}`, 'http');
        const after = await load();
        if (changed.some((k) => after[k] !== next[k])) throw new CoreError('TorrServer не сохранил настройки: похоже, он запущен в режиме «только чтение»', 'readonly');
        return { ok: true, info: 'Готово: ' + info };
      } catch (e) { return { ok: false, message: errorText(e) }; }
    },

    servers: () => { const id = servers.activeId(); return id ? { items: servers.items(), activeId: id } : { items: servers.items() }; },
    saveServer(e) { const s = servers.save(e); box.serversChanged(true); return s; },
    removeServer(id) { if (servers.remove(id)) box.serversChanged(true); },
    useServer(id) { if (servers.use(id)) box.serversChanged(false); },
    health,
    /** ffprobe on the TorrServer side reads the chapters (MatriX.135 and later, when the ffprobe program is installed there).
     *  The file itself cannot be parsed here: platform.http returns text, which corrupts binary data. */
    chapters(hash, file) {
      let c: Conn;
      try { c = connOf(hash); } catch { return Promise.resolve([]); }
      const url = `${c.base}/ffp/${encodeURIComponent(hash)}/${file.index}`;
      return within(chapterCache.get(url, 6 * 3600000, async (): Promise<Chapter[]> => {
        const res = await http({ url, headers: c.auth, timeoutMs: 30000 }, NAME);
        if (res.status === 404) return []; // no ffprobe there or an older TorrServer
        if (!isOk(res)) throw new CoreError('Не удалось прочитать главы', 'http');
        return parseChapters(parseJson(res, NAME));
      }), 15000, []);
    },
  };

  const chapterCache = new Cache(50);

  async function check(s: TorrServerEntry): Promise<TorrServerHealth> {
    const out: TorrServerHealth = { id: s.id, online: false };
    try {
      const c = connect(s);
      const t = Date.now();
      const res = await http({ url: c.base + '/echo', headers: c.auth, timeoutMs: 3000 }, NAME);
      const v = res.text.trim();
      if (res.status !== 401 && (!isOk(res) || !/^[\w. -]{1,40}$/.test(v))) throw new CoreError('По этому адресу отвечает не TorrServer', 'format');
      out.latencyMs = Date.now() - t;
      if (isOk(res)) out.version = v.replace(/^TorrServer\s*/i, '');
      // /echo is open to everyone, so ask for something that needs the password
      if (!isOk(await post('/settings', { action: 'get' }, 3000, c))) throw new CoreError('TorrServer отвечает с ошибкой', 'http');
      out.online = true;
    } catch (e) { out.message = errorText(e); }
    return out;
  }
  function health(): Promise<TorrServerHealth[]> { return Promise.all(servers.items().map(check)); }

  /** A new device has the list but no choice yet: take the first server that answers. An existing choice is never changed. */
  let picking: Promise<void> | null = null;
  let lastPick = 0, presetTries = 0;
  function ready(): Promise<void> {
    if (picking) return picking;
    const list = servers.items();
    const preset = builtInServer();
    if (preset && servers.fresh() && Date.now() - lastPick >= 15000) { // first run of a build that knows the home server: only if it really answers
      lastPick = Date.now();
      picking = check({ id: '', name: '', url: preset }).then((h) => { 
        picking = null;
        if (!servers.fresh()) return;
        if (h.online) { if (servers.adopt(preset)) box.serversChanged(true); return; }
        // right after a start the network of a TV may not be up yet
        if (++presetTries < 4) setTimeout(() => { lastPick = 0; void ready(); }, 4000);
      });
      return picking;
    }
    if (servers.chosen() || !list.length) return Promise.resolve();
    if (list.length === 1) { api.useServer(list[0].id); return Promise.resolve(); }
    if (Date.now() - lastPick < 15000) return Promise.resolve();
    lastPick = Date.now();
    picking = new Promise<void>((resolve) => {
      let left = list.length;
      const end = () => { picking = null; resolve(); };
      list.forEach((s) => check(s).then((h) => {
        left--;
        if (!picking) return;
        if (servers.chosen()) end();
        else if (h.online) { end(); api.useServer(s.id); } else if (!left) end();
      }));
    });
    return picking;
  }

  const marked: Record<string, true> = {};
  return {
    api, ready,
    /** Marks a finished file, so that other TorrServer clients see it too. Any entry there means "viewed",
     *  therefore unfinished positions are not sent. Never fails. */
    markViewed(hash: string, fileIndex: number, position: number): void {
      if (!/^[0-9a-f]{40}$/.test(hash)) return;
      let c: Conn;
      try { c = connOf(hash); } catch { return; }
      const k = c.base + '|' + hash + ':' + fileIndex;
      if (marked[k]) return;
      marked[k] = true;
      post('/viewed', { action: 'set', hash, file_index: fileIndex, timecode: Math.round(position) }, 5000, c).catch(() => { delete marked[k]; });
    },
  };
}

/** Chapters from ffprobe's JSON; its numbers come as strings. */
export function parseChapters(j: any): Chapter[] {
  const seen: Record<number, true> = {};
  const out = arr(j && j.chapters).filter((x) => isObj(x) && x.start_time !== undefined).map((x): Chapter => {
    const title = str(isObj(x.tags) ? x.tags.title : '').trim().slice(0, 120);
    const start = Math.max(0, num(x.start_time));
    return title ? { title, start } : { start };
  }).filter((x) => (seen[x.start] ? false : (seen[x.start] = true))).sort((a, b) => a.start - b.start);
  return out.length > 1 ? out.slice(0, 500) : []; // a single chapter covers the whole film
}
