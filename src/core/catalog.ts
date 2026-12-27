import type { Card, Core, MediaRef, Settings } from './types';
import { type Http, parseJson } from './http';
import type { LibraryBox } from './library';
import type { Store } from './store';
import { createTmdb } from './tmdb';
import { NEEDS_KEY, createCinemeta } from './cinemeta';
import { Cache, CoreError, isObj, num, str, within } from './util';

const WEEK = 7 * 86400000;
type Rating = { rating: number; votes?: number };

export function createCatalog(http: Http, settings: () => Settings, store: Store, library: LibraryBox) {
  const cache = new Cache(400);
  const tmdb = createTmdb(http, settings, cache);
  const cine = createCinemeta(http, cache);
  const useTmdb = () => !!settings().tmdbKey.trim();

  const ratings: Record<string, Rating & { at: number }> = {};
  const raw = store.read('hb.imdb');
  if (isObj(raw)) Object.keys(raw).forEach((k) => { const v = raw[k]; if (isObj(v) && num(v.rating) && Date.now() - num(v.at) < WEEK) ratings[k] = v as unknown as Rating & { at: number }; });

  async function loadRating(id: string): Promise<Rating | null> {
    const key = settings().omdbKey.trim();
    if (key) {
      try {
        const res = await http({ url: `https://www.omdbapi.com/?i=${encodeURIComponent(id)}&apikey=${encodeURIComponent(key)}`, timeoutMs: 8000 }, 'OMDb');
        const j = res.status === 200 ? parseJson(res, 'OMDb') : {};
        const rating = num(j.imdbRating);
        if (rating) { const votes = num(str(j.imdbVotes).replace(/\D/g, '')); return votes ? { rating, votes } : { rating }; }
      } catch { /* a bad key or an outage: Cinemeta below knows the rating too */ }
    }
    const r = await cine.rating(id);
    return r ? { rating: r } : null;
  }
  async function imdbRating(id: string): Promise<Rating | null> {
    if (!/^tt\d+$/.test(id)) return null;
    const hit = ratings[id];
    if (hit) return hit.votes ? { rating: hit.rating, votes: hit.votes } : { rating: hit.rating };
    const r = await cache.get('rating|' + id + '|' + settings().omdbKey, 3600000, () => loadRating(id));
    if (r) {
      ratings[id] = { ...r, at: Date.now() };
      const keys = Object.keys(ratings);
      if (keys.length > 800) keys.slice(0, 200).forEach((k) => delete ratings[k]);
      store.write('hb.imdb', () => ratings);
    }
    return r;
  }

  /** Cinemeta needs an IMDb id: take the one learned earlier for a TMDB card. */
  const withImdb = (ref: MediaRef): Card => {
    const imdbId = library.imdbFor(ref);
    return { type: ref.type, id: ref.id, title: '', ...(imdbId ? { imdbId } : {}) };
  };

  const api: Core['catalog'] = {
    source: () => (useTmdb() ? 'tmdb' : 'cinemeta'),
    home: () => (useTmdb() ? tmdb.home() : cine.home()),
    async list(rowId, page) {
      const row = (useTmdb() ? tmdb.rows() : cine.rows).filter((r) => r.id === rowId)[0];
      if (!row) throw new CoreError('Такой подборки нет', 'notfound');
      return row.load(Math.max(1, page));
    },
    discover: (o) => (useTmdb() ? tmdb.discover(o) : cine.discover(o)),
    genres: async (type) => (useTmdb() ? tmdb.genres(type) : cine.genres(type)),
    async details(ref) {
      const { details, aired } = useTmdb() ? await tmdb.details(ref) : await cine.details(withImdb(ref));
      const out = { ...details };
      if (out.imdbId) library.learnImdb(out, out.imdbId);
      if (out.type === 'tv' && aired.length) library.learnSeasons(out, aired);
      if (out.imdbId && (!out.imdbRating || settings().omdbKey)) {
        const r = await within(imdbRating(out.imdbId), 2500, null); // the page must not wait for a slow rating service
        if (r) { out.imdbRating = r.rating; if (r.votes) out.imdbVotes = r.votes; }
      }
      return out;
    },
    episodes: (ref, season) => (useTmdb() ? tmdb.episodes(ref, season) : cine.episodes(withImdb(ref), season)),
    async person(id) {
      if (!useTmdb()) throw new CoreError(NEEDS_KEY, 'needkey');
      return tmdb.person(id);
    },
    async search(q) {
      const s = q.trim();
      if (!s) return { media: [], people: [] };
      return useTmdb() ? tmdb.search(s) : cine.search(s);
    },
    imdbRating,
  };
  return {
    api,
    clear: () => cache.clear(),
    async englishTitle(card: Card): Promise<string | undefined> {
      if (!useTmdb()) return undefined;
      return within(tmdb.englishTitle(card), 6000, undefined);
    },
  };
}
