import type { Card, Core, PlayItem, Settings, TestResult, TorrentQuery, TorrentResult, TorrentSearch } from './types';
import { type Http, isOk, parseJson } from './http';
import { parseRelease } from './parser';
import {
  CoreError, type Endpoint, arr, base64Utf8, endpoint, errorText, form, hashStr, isObj, magnetHash, normHash, normTitle, num, settle, sizeToBytes, str,
} from './util';

type Indexer = Settings['indexers'][number];
interface Raw { title: string; tracker: string; size: number; seeders: number; leechers: number; date?: string; link: string; infoHash?: string; year?: number; webSeed?: boolean }
interface SourceResult { items: Raw[]; errors: { source: string; message: string }[] }

const SEARCH_TIMEOUT = 35000; // Jackett waits for the slowest tracker
const PORTS = { jackett: 9117, prowlarr: 9696, torrserver: 8090, archive: 443 };

// ---------- relevance ----------

/** Names inside a release title: "Матрица / The Matrix (1999) BDRip" -> ["матрица", "the matrix"]. */
function segments(title: string): string[] {
  const head = title.replace(/^\s*(?:\[[^\]]*\]\s*)+(?=\S)/, '') // "[Group] Name"
    .replace(/([a-zа-яё0-9])[._](?=[a-zа-яё0-9])/gi, '$1 ');
  return head.split(/[/|()[\]]/).map(normTitle).filter(Boolean);
}
const STOP = new RegExp('^(?:(?:18|19|20)\\d\\d|\\d{3,4}[pрi]|s\\d{1,2}(?:e\\d+)?|\\d{1,2}x\\d{2}|сезон[а-я]*|seasons?|сери[ия]|\\d{1,2}(?: \\d{1,2})? сезон|complete|4k|uhd|bd|web|hd|dvd|hdtv|bluray|blu'
  + '|bdrip|bdremux|remux|webrip|hdrip|dvdrip|web dl|тв|tv|фильм|сериал|the movie|режиссерск|расширенн|director|extended|remastered|unrated|imax|полный|все|все сезоны)', 'i');

/** Is this release about one of the names? What follows the name must be technical data, not another word. */
export function matchesTitle(title: string, names: string[]): boolean {
  const segs = segments(title);
  return names.some((n) => !!n && segs.some((s) => {
    if (s === n) return true;
    if (s.indexOf(n + ' ') !== 0) return false;
    return STOP.test(s.slice(n.length + 1));
  }));
}
/** Weaker rule for releases that carry the right year: the name may be anywhere in a segment. */
function containsTitle(title: string, names: string[]): boolean {
  const segs = segments(title);
  return names.some((n) => n.length > 3 && segs.some((s) => (' ' + s + ' ').indexOf(' ' + n + ' ') >= 0));
}
export function isRelevant(r: TorrentResult, q: TorrentQuery, names: string[], itemYear?: number): boolean {
  const { card } = q;
  const y = itemYear || r.info.year;
  if (/\b(?:soundtrack|ost|flac 16|pc game|repack by|fb2|epub|mp3 320)\b|саундтрек|аудиокниг/i.test(r.title)) return false;
  const exact = matchesTitle(r.title, names);
  if (card.type === 'movie') {
    if (r.info.seasons.length || r.info.episodesTotal) return false;
    if (card.year && y) return Math.abs(y - card.year) <= 1 && (exact || (y === card.year && containsTitle(r.title, names)));
    return exact;
  }
  if (!exact) return false;
  if (card.year && y && y < card.year - 1) return false; // another series with the same name
  if (q.season !== undefined && r.info.seasons.length) return r.info.seasons.indexOf(q.season) >= 0;
  // without seasons it is a series only when something says so; otherwise it may be a film of the same name
  return r.info.seasons.length > 0 || r.info.episodesFrom !== undefined || r.info.episodesTotal !== undefined || /сезон|сериал|season|complete|все серии/i.test(r.title);
}

// ---------- Torznab ----------

const unxml = (s: string) => s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, (_, x: string) => x.replace(/&/g, '&amp;'))
  .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16) || 32)).replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d || 32))
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&').trim();
export function parseTorznab(xml: string): Raw[] {
  const out: Raw[] = [];
  (xml.match(/<item[\s>][\s\S]*?<\/item>/gi) || []).forEach((it) => {
    const tag = (n: string) => { const m = new RegExp(`<${n}(?:\\s[^>]*)?>([\\s\\S]*?)</${n}>`, 'i').exec(it); return m ? unxml(m[1]) : ''; };
    const attrs: Record<string, string> = {};
    (it.match(/<(?:torznab|newznab):attr\b[^>]*>/gi) || []).forEach((a) => {
      const n = /\bname="([^"]*)"/.exec(a), v = /\bvalue="([^"]*)"/.exec(a);
      if (n && v) attrs[n[1].toLowerCase()] = unxml(v[1]);
    });
    const enc = /<enclosure\b[^>]*\burl="([^"]*)"/i.exec(it);
    const link = attrs.magneturl || (enc ? unxml(enc[1]) : '') || tag('link');
    const title = tag('title');
    if (!title || !link) return;
    const seeders = num(attrs.seeders);
    const r: Raw = {
      title, link, tracker: tag('jackettindexer') || tag('prowlarrindexer') || 'Torznab', size: num(tag('size')) || num(attrs.size),
      seeders, leechers: Math.max(0, num(attrs.peers) - seeders),
    };
    const d = Date.parse(tag('pubDate')); if (d) r.date = new Date(d).toISOString();
    if (attrs.infohash) r.infoHash = attrs.infohash;
    out.push(r);
  });
  return out;
}
function torznabError(text: string): CoreError | null {
  const m = /<error\b[^>]*\bcode="(\d+)"/i.exec(text);
  if (!m) return null;
  return +m[1] === 100 ? new CoreError('Неверный API-ключ', 'auth') : new CoreError(`Индексатор вернул ошибку ${m[1]}`, 'http');
}

export function createTorrents(http: Http, settings: () => Settings, englishTitle: (c: Card) => Promise<string | undefined>) {
  const point = (ix: Indexer): Endpoint => {
    const e = endpoint(ix.kind === 'torrserver' ? ix.url || settings().torrserverUrl : ix.url, PORTS[ix.kind]);
    if (!e) throw new CoreError('Не указан адрес. Например: 192.168.1.10:' + PORTS[ix.kind], 'config');
    return e;
  };
  const check = (status: number, service: string) => {
    if (status === 401 || status === 403) throw new CoreError(`${service} не принял API-ключ. Скопируйте его заново из веб-интерфейса`, 'auth');
    if (status === 404) throw new CoreError(`${service} не найден по этому адресу. Проверьте адрес и порт`, 'notfound');
    if (status === 429) throw new CoreError(`${service}: слишком много запросов, подождите минуту`, 'busy');
    if (status < 200 || status >= 300) throw new CoreError(`${service} ответил ошибкой ${status}`, 'http');
  };

  // ---------- connectors ----------

  const jackettBase = (ix: Indexer) => point(ix).base.replace(/\/(?:UI|api)(?:\/.*)?$/i, '');
  async function jackett(ix: Indexer, q: string): Promise<SourceResult> {
    const own = /\/results\/torznab/i.test(ix.url);
    if (own) { // the user pasted a Torznab feed of a single tracker
      const base = point(ix).base.replace(/\/api$/i, '');
      const res = await http({ url: `${base}/api?${form({ t: 'search', cat: '2000,5000', q, apikey: ix.apiKey })}`, timeoutMs: SEARCH_TIMEOUT }, 'Jackett');
      const err = torznabError(res.text); if (err) throw err;
      check(res.status, 'Jackett');
      return { items: parseTorznab(res.text), errors: [] };
    }
    const url = `${jackettBase(ix)}/api/v2.0/indexers/all/results?${form({ apikey: ix.apiKey, Query: q })}&Category%5B%5D=2000&Category%5B%5D=5000`;
    const res = await http({ url, timeoutMs: SEARCH_TIMEOUT }, 'Jackett');
    check(res.status, 'Jackett');
    const j = parseJson(res, 'Jackett');
    const items = arr(j.Results || j.results).map((x): Raw => {
      const seeders = num(x.Seeders);
      const r: Raw = {
        title: str(x.Title), tracker: str(x.Tracker) || str(x.TrackerId) || 'Jackett', size: num(x.Size),
        seeders, leechers: Math.max(0, num(x.Peers) - seeders), link: str(x.MagnetUri) || str(x.Link), infoHash: str(x.InfoHash),
      };
      if (x.PublishDate) r.date = str(x.PublishDate);
      return r;
    });
    const errors = arr(j.Indexers || j.indexers).filter((x) => num(x.Status) === 1)
      .map((x) => ({ source: `${ix.name}: ${str(x.Name) || str(x.ID)}`, message: 'Трекер вернул ошибку. Проверьте его в Jackett' }));
    return { items, errors };
  }
  async function prowlarr(ix: Indexer, q: string): Promise<SourceResult> {
    const url = `${point(ix).base}/api/v1/search?${form({ query: q, type: 'search', limit: 200 })}&categories=2000&categories=5000`;
    const res = await http({ url, headers: { 'X-Api-Key': ix.apiKey }, timeoutMs: SEARCH_TIMEOUT }, 'Prowlarr');
    check(res.status, 'Prowlarr');
    return {
      errors: [],
      items: arr(parseJson(res, 'Prowlarr')).filter((x) => x && (x.protocol === undefined || x.protocol === 'torrent')).map((x): Raw => {
        const r: Raw = {
          title: str(x.title), tracker: str(x.indexer) || 'Prowlarr', size: num(x.size), seeders: num(x.seeders), leechers: num(x.leechers),
          // magnetUrl may be Prowlarr's own http redirect; a real magnet is sometimes only in guid
          link: [x.magnetUrl, x.guid].map(str).filter((l) => /^magnet:/i.test(l))[0] || str(x.downloadUrl) || str(x.magnetUrl),
          infoHash: str(x.infoHash),
        };
        if (x.publishDate) r.date = str(x.publishDate);
        return r;
      }),
    };
  }
  const tsAuth = (e: Endpoint): Record<string, string> => {
    // the saved password goes only to the TorrServer it was entered for
    const mine = settings().servers.filter((x) => { const m = endpoint(x.url, 8090); return !!m && m.base === e.base; })[0];
    const user = e.user || (mine ? mine.user : '');
    const pass = e.user ? e.pass : mine ? mine.pass : '';
    return user ? { Authorization: 'Basic ' + base64Utf8(user + ':' + pass) } : {};
  };
  async function torrserver(ix: Indexer, q: string): Promise<SourceResult> {
    const e = point(ix);
    const got = await settle(['/search/', '/torznab/search/'].map(async (p) => {
      const res = await http({ url: `${e.base}${p}?query=${encodeURIComponent(q)}`, headers: tsAuth(e), timeoutMs: SEARCH_TIMEOUT }, 'TorrServer');
      if (res.status === 401) throw new CoreError('TorrServer просит логин и пароль', 'auth');
      if (res.status === 400 || res.status === 404) return null; // this kind of search is off
      check(res.status, 'TorrServer');
      return arr(parseJson(res, 'TorrServer'));
    }));
    const lists = got.filter((g) => g.ok && g.value).map((g) => (g as { value: any[] }).value);
    if (!lists.length) {
      const bad = got.filter((g) => !g.ok)[0];
      if (bad && !bad.ok) throw bad.error;
      throw new CoreError('Поиск в TorrServer выключен. Включите его в настройках TorrServer', 'config');
    }
    const items = lists.reduce((a, b) => a.concat(b), []).map((x): Raw => {
      const r: Raw = {
        title: str(x.Title) || str(x.Name), tracker: str(x.Tracker) || 'TorrServer', size: sizeToBytes(x.Size),
        seeders: num(x.Seed), leechers: num(x.Peer), link: str(x.Magnet) || str(x.Link), infoHash: str(x.Hash),
      };
      if (/^(?:19|20)\d\d-/.test(str(x.CreateDate))) r.date = str(x.CreateDate);
      return r;
    });
    return { items, errors: [] };
  }

  // Only feature films that the Archive marks as public domain
  const ARCHIVE_SCOPE = 'collection:feature_films AND mediatype:movies AND licenseurl:*publicdomain* AND format:"Archive BitTorrent"';
  async function archive(q: string, rows = 40): Promise<SourceResult> {
    const words = normTitle(q).split(' ').filter((w) => w && !/^(?:18|19|20)\d\d$/.test(w));
    const query = ARCHIVE_SCOPE + (words.length ? ` AND title:(${words.map((w) => `"${w}"`).join(' AND ')})` : '');
    const url = `https://archive.org/advancedsearch.php?${form({ q: query, fl: 'identifier,title,btih,item_size,year,publicdate,downloads', rows, output: 'json' })}&sort%5B%5D=${encodeURIComponent('downloads desc')}`;
    const res = await http({ url, timeoutMs: 20000 }, 'Internet Archive');
    check(res.status, 'Internet Archive');
    const j = parseJson(res, 'Internet Archive');
    if (!j.response) throw new CoreError('Internet Archive не смог выполнить поиск', 'http');
    return {
      errors: [],
      items: arr(j.response.docs).filter((d) => d && /^[\w.-]+$/.test(str(d.identifier))).map((d): Raw => {
        const y = num(d.year);
        const title = str(Array.isArray(d.title) ? d.title[0] : d.title);
        const r: Raw = {
          title: y && title.indexOf(String(y)) < 0 ? `${title} (${y})` : title, tracker: 'Internet Archive', size: num(d.item_size),
          seeders: 0, leechers: 0, link: `https://archive.org/download/${d.identifier}/${d.identifier}_archive.torrent`,
          infoHash: str(Array.isArray(d.btih) ? d.btih[0] : d.btih), webSeed: true,
        };
        if (y) r.year = y;
        if (d.publicdate) r.date = str(d.publicdate);
        return r;
      }),
    };
  }

  function run(ix: Indexer, q: string): Promise<SourceResult> {
    if (ix.kind === 'jackett') return jackett(ix, q);
    if (ix.kind === 'prowlarr') return prowlarr(ix, q);
    if (ix.kind === 'torrserver') return torrserver(ix, q);
    return archive(q);
  }

  const toResult = (r: Raw): TorrentResult => {
    const infoHash = normHash(r.infoHash) || magnetHash(r.link);
    const o: TorrentResult = {
      key: infoHash || hashStr(r.tracker + '|' + r.title + '|' + r.size), title: r.title, tracker: r.tracker,
      size: r.size, seeders: r.seeders, leechers: r.leechers, link: r.link, info: parseRelease(r.title),
    };
    if (infoHash) o.infoHash = infoHash;
    if (r.date) o.date = r.date;
    if (r.webSeed) o.webSeed = true;
    return o;
  };

  const api: Core['torrents'] = {
    async search(q): Promise<TorrentSearch> {
      const { card } = q;
      const custom = (q.text || '').trim();
      const enabled = settings().indexers.filter((i) => i.enabled);
      if (!enabled.length) throw new CoreError('Нет включённых источников торрентов. Добавьте Jackett, Prowlarr или поиск TorrServer в настройках', 'config');

      const names: string[] = [];
      const queries: string[] = [];
      const add = (list: string[], s: string) => { if (s && list.indexOf(s) < 0) list.push(s); };
      if (custom) add(queries, custom);
      else {
        const orig = card.originalTitle || '';
        const titles = [card.title, orig];
        if (orig && !/[a-z]/i.test(orig) || !orig) { const en = await englishTitle(card); if (en) titles.push(en); }
        titles.forEach((t) => add(names, normTitle(t)));
        const clean = titles.map((t) => t.replace(/[«»"“”:;!?…]/g, ' ').replace(/\s+/g, ' ').trim()).filter(Boolean);
        const seen: Record<string, true> = {};
        clean.forEach((t) => {
          if (seen[t.toLowerCase()]) return;
          seen[t.toLowerCase()] = true;
          if (card.type === 'movie') add(queries, card.year ? `${t} ${card.year}` : t);
          // Latin names are used by scene releases (S02), Cyrillic by trackers that write "Сезон: 2"
          else add(queries, q.season === undefined || /[а-яё]/i.test(t) ? t : `${t} S${q.season < 10 ? '0' : ''}${q.season}`);
        });
      }

      const errors: TorrentSearch['errors'] = [];
      const fail = (source: string, message: string) => { if (!errors.some((e) => e.source === source && e.message === message)) errors.push({ source, message }); };
      const found: { r: TorrentResult; year?: number }[] = [];
      await Promise.all(enabled.map(async (ix) => {
        if (ix.kind === 'archive' && card.type === 'tv' && !custom) return; // the Archive collection holds films only
        const got = await settle(queries.map((s) => run(ix, s)));
        const good = got.filter((g) => g.ok) as { value: SourceResult }[];
        got.forEach((g) => { if (!g.ok && !good.length) fail(ix.name, errorText(g.error)); });
        good.forEach((g) => {
          g.value.errors.forEach((e) => fail(e.source, e.message));
          g.value.items.forEach((x) => { if (x.title && /^(?:magnet:|https?:)/i.test(x.link)) found.push({ r: toResult(x), year: x.year }); });
        });
      }));

      const byKey = new Map<string, TorrentResult>();
      found.forEach(({ r, year }) => {
        if (!custom && !isRelevant(r, q, names, year)) return;
        const prev = byKey.get(r.key);
        if (!prev) { byKey.set(r.key, r); return; }
        const best = r.seeders > prev.seeders ? r : prev;
        const other = best === r ? prev : r;
        byKey.set(r.key, {
          ...best, size: best.size || other.size,
          // a magnet needs no access to the indexer from the TorrServer machine
          link: /^magnet:/i.test(best.link) || !/^magnet:/i.test(other.link) ? best.link : other.link,
        });
      });
      const results = Array.from(byKey.values());
      const known = (r: TorrentResult) => (q.season === undefined || r.info.seasons.length ? 0 : 1);
      results.sort((a, b) => known(a) - known(b) || b.seeders - a.seeders || b.size - a.size);
      return { results, errors };
    },

    async test(ix): Promise<TestResult> {
      try {
        if (ix.kind === 'jackett') {
          if (!ix.apiKey && !/\/results\/torznab/i.test(ix.url)) { // servers that need no key: try a real search instead of the admin-only indexer list
            const res = await http({ url: `${jackettBase(ix)}/api/v2.0/indexers/all/results?${form({ apikey: '', Query: 'test' })}`, timeoutMs: 15000 }, 'Jackett');
            if (res.status === 401 || res.status === 403) throw new CoreError('Этот сервер требует API-ключ: он показан вверху страницы Jackett', 'config');
            check(res.status, 'Jackett');
            const j = parseJson(res, 'Jackett');
            if (!Array.isArray(j.Results) && !Array.isArray(j.results)) throw new CoreError('По этому адресу отвечает не Jackett', 'format');
            return { ok: true, info: 'Сервер отвечает без API-ключа' };
          }
          const own = /\/results\/torznab/i.test(ix.url);
          const base = own ? point(ix).base.replace(/\/api$/i, '') : `${jackettBase(ix)}/api/v2.0/indexers/all/results/torznab`;
          const res = await http({ url: `${base}/api?${form({ apikey: ix.apiKey, t: own ? 'caps' : 'indexers', configured: 'true' })}`, timeoutMs: 15000 }, 'Jackett');
          const err = torznabError(res.text); if (err) throw err;
          check(res.status, 'Jackett');
          if (own) { if (!/<caps[\s>]/i.test(res.text)) throw new CoreError('По этому адресу отвечает не Jackett', 'format'); return { ok: true, info: 'Jackett: трекер подключён' }; }
          if (!/<indexers\b/i.test(res.text)) throw new CoreError('По этому адресу отвечает не Jackett', 'format');
          const n = (res.text.match(/<indexer\s/gi) || []).length;
          return n ? { ok: true, info: `Jackett подключён, трекеров: ${n}` } : { ok: false, message: 'Jackett отвечает, но в нём не добавлено ни одного трекера' };
        }
        if (ix.kind === 'prowlarr') {
          if (!ix.apiKey) throw new CoreError('Укажите API-ключ: Prowlarr → Settings → General → API Key', 'config');
          const res = await http({ url: point(ix).base + '/api/v1/indexer', headers: { 'X-Api-Key': ix.apiKey }, timeoutMs: 10000 }, 'Prowlarr');
          check(res.status, 'Prowlarr');
          const list = arr(parseJson(res, 'Prowlarr')).filter((x) => isObj(x) && x.enable !== false && (x.protocol === undefined || x.protocol === 'torrent'));
          return list.length ? { ok: true, info: `Prowlarr подключён, трекеров: ${list.length}` } : { ok: false, message: 'Prowlarr отвечает, но в нём нет включённых торрент-трекеров' };
        }
        if (ix.kind === 'torrserver') {
          const e = point(ix);
          const res = await http({ url: e.base + '/settings', method: 'POST', headers: { 'Content-Type': 'application/json', ...tsAuth(e) }, body: '{"action":"get"}', timeoutMs: 10000 }, 'TorrServer');
          if (res.status === 401) throw new CoreError('TorrServer просит логин и пароль', 'auth');
          check(res.status, 'TorrServer');
          const s = parseJson(res, 'TorrServer');
          const on: string[] = [];
          if (s.EnableRutorSearch) on.push('встроенный');
          if (s.EnableTorznabSearch) on.push(`Torznab (${arr(s.TorznabUrls).length})`);
          return on.length ? { ok: true, info: 'Поиск TorrServer включён: ' + on.join(', ') }
            : { ok: false, message: 'Поиск в TorrServer выключен. Включите его в настройках TorrServer' };
        }
        await archive('', 1);
        return { ok: true, info: 'Internet Archive доступен' };
      } catch (e) { return { ok: false, message: errorText(e) }; }
    },

    /** TorrServer ignores web seeds, so Archive films with no peers are played over HTTP from the Archive itself. */
    async directPlay(r, card): Promise<PlayItem[]> {
      const m = /^https:\/\/archive\.org\/download\/([\w.-]+)\//.exec(r.link);
      if (!m) return [];
      const res = await http({ url: 'https://archive.org/metadata/' + m[1], timeoutMs: 15000 }, 'Internet Archive');
      if (!isOk(res)) throw new CoreError(`Internet Archive ответил ошибкой ${res.status}`, 'http');
      const files = arr(parseJson(res, 'Internet Archive').files).filter((f) => f && /\.(?:mp4|m4v|mkv|webm)$/i.test(str(f.name)));
      if (!files.length) throw new CoreError('В этой записи нет файлов, которые можно смотреть сразу', 'notfound');
      // every original file has several encodes: keep the best one of each
      const best: Record<string, any> = {};
      files.forEach((f) => {
        const src = f.source === 'original' ? str(f.name) : str(f.original) || str(f.name);
        if (!best[src] || num(f.height) > num(best[src].height) || (num(f.height) === num(best[src].height) && num(f.size) > num(best[src].size))) best[src] = f;
      });
      return Object.keys(best).sort().map((k): PlayItem => {
        const f = best[k];
        const item: PlayItem = { url: `https://archive.org/download/${m[1]}/${str(f.name).split('/').map(encodeURIComponent).join('/')}`, title: card ? card.title : str(f.title) || r.title };
        if (card) { item.card = card; if (card.poster) item.poster = card.poster; }
        return item;
      });
    },
  };
  return api;
}
