// SHARED CONTRACT. Core implements `Core`, shells implement `Platform`, UI consumes both.
export type MediaType = 'movie' | 'tv';
export interface MediaRef { type: MediaType; id: string } // "tmdb:603" or "imdb:tt0133093"
export interface Card extends MediaRef {
  title: string; originalTitle?: string; year?: number; poster?: string; backdrop?: string;
  overview?: string; rating?: number /* TMDB 0-10 */; imdbId?: string;
}
export interface PersonRef { id: string; name: string; photo?: string; role?: string }
export interface Trailer { name: string; youtubeId: string }
export interface SeasonInfo { number: number; name: string; episodeCount: number; airDate?: string; poster?: string }
export interface Episode { season: number; number: number; title: string; overview?: string; still?: string; airDate?: string; runtime?: number }
export interface Details extends Card {
  genres: string[]; runtime?: number; countries: string[]; tagline?: string; status?: string; ageRating?: string;
  imdbRating?: number; imdbVotes?: number;
  directors: PersonRef[]; cast: PersonRef[]; trailers: Trailer[];
  seasons: SeasonInfo[]; similar: Card[];
  collection?: { id: string; name: string; parts: Card[] }; // other parts, by release date
}
export interface Person extends PersonRef { biography?: string; birthday?: string; actedIn: Card[]; directed: Card[] }
export interface Row { id: string; title: string; items: Card[] }
export interface SearchResult { media: Card[]; people: PersonRef[] }
export interface Page<T> { items: T[]; page: number; totalPages: number }

export interface ReleaseInfo { // parsed from release title
  quality?: '2160p' | '1080p' | '720p' | '480p'; source?: string; codec?: string; hdr?: string; audio?: string;
  voices: string[]; subtitles: boolean; seasons: number[]; episodesFrom?: number; episodesTo?: number; episodesTotal?: number; year?: number;
}
export interface TorrentResult {
  key: string; title: string; tracker: string; size: number; seeders: number; leechers: number; date?: string;
  link: string /* magnet or .torrent url */; infoHash?: string; info: ReleaseInfo;
  webSeed?: boolean /* served by the source over HTTP: works with 0 seeders in qBittorrent, see torrents.directPlay */;
}
export interface TorrentQuery { card: Card; season?: number; text?: string }
export interface TorrentSearch { results: TorrentResult[]; errors: { source: string; message: string }[] }

export interface TorrFile { index: number; path: string; name: string; size: number; season?: number; episode?: number; viewedAt?: number /* 1 = viewed, date unknown */; timecode?: number /* seconds, from TorrServer */ }
export interface TorrStatus { hash: string; title: string; poster?: string; state: string; files: TorrFile[]; downSpeed: number; upSpeed: number; peers: number; seeds: number; preloaded: number; preloadSize: number; size: number; card?: Card }

export type DownloadState = 'downloading' | 'paused' | 'queued' | 'checking' | 'done' | 'error';
export interface Download { hash: string; name: string; progress: number /*0-1*/; size: number; downSpeed: number; upSpeed: number; eta?: number; seeds: number; peers: number; ratio: number; state: DownloadState; savePath?: string; card?: Card }

export interface Channel { id: string; name: string; group?: string; logo?: string; url: string }

export interface PlayItem { url: string; title: string; subtitle?: string; poster?: string; card?: Card; season?: number; episode?: number; hash?: string; fileIndex?: number; startAt?: number; live?: boolean }
export interface PlayResult { position: number; duration: number; ended: boolean; index: number; error?: string }

export interface HistoryEntry { card: Card; season?: number; episode?: number; position: number; duration: number; updatedAt: number; hash?: string; fileIndex?: number; torrentTitle?: string; link?: string }
export type ListName = 'favorite' | 'later';

/** One TorrServer of the list. The list is synced; which one is active and which are off is decided per device. */
export interface TServer { id: string; name: string; url: string; user: string; pass: string }
export type ServerState = 'online' | 'offline' | 'auth' | 'wrong' | 'old';
export interface ServerHealth {
  state: ServerState; message: string /* Russian, for the user */; at: number;
  latency?: number /* ms of /echo */; version?: string /* e.g. MatriX.137 */;
}
export interface ServerView extends TServer { active: boolean; enabled: boolean /* on this device */; local: boolean /* localhost: stays on this device */ }

export interface Settings {
  language: string; region: string; tmdbKey: string; tmdbProxy: string; omdbKey: string;
  servers: TServer[];
  activeServer: string /* id; PER DEVICE */; offServers: string[] /* ids disabled on this device; PER DEVICE */;
  /** The active server, derived on read. Writing them edits the active server, or adds one when there is none. */
  torrserverUrl: string; torrserverUser: string; torrserverPass: string;
  indexers: { id: string; kind: 'jackett' | 'prowlarr' | 'torrserver' | 'archive'; name: string; url: string; apiKey: string; enabled: boolean }[];
  qbitUrl: string; qbitUser: string; qbitPass: string; qbitCategory: string;
  playlists: { id: string; name: string; url: string }[];
  player: string /* 'internal' or a platform player id; PER DEVICE */; preferQuality: string; preferVoice: string;
  googleClientId: string; googleClientSecret: string; syncEnabled: boolean;
}
export interface Found { kind: 'torrserver' | 'jackett' | 'prowlarr' | 'qbittorrent' | 'homebox'; url: string; label: string }
export interface SyncStatus { state: 'off' | 'idle' | 'syncing' | 'error'; lastSync?: number; account?: string; message?: string }
export interface DeviceCode { userCode: string; verificationUrl: string; expiresAt: number }
export type TestResult = { ok: true; info: string } | { ok: false; message: string };

export interface Core {
  platform: Platform;
  settings: { get(): Settings; set(p: Partial<Settings>): void; exportJson(): string; importJson(s: string): void };
  on(ev: 'settings' | 'library' | 'sync' | 'servers', cb: () => void): () => void;
  catalog: {
    source(): 'tmdb' | 'cinemeta';
    home(): Promise<Row[]>; // trending today, week, month, now playing, new series, top rated ...
    list(rowId: string, page: number): Promise<Page<Card>>;
    discover(o: { type: MediaType; genre?: number; year?: number; sort?: 'popular' | 'rating' | 'new'; page: number }): Promise<Page<Card>>;
    genres(type: MediaType): Promise<{ id: number; name: string }[]>;
    details(ref: MediaRef): Promise<Details>;
    episodes(ref: MediaRef, season: number): Promise<Episode[]>;
    person(id: string): Promise<Person>;
    search(q: string): Promise<SearchResult>;
    imdbRating(imdbId: string): Promise<{ rating: number; votes?: number } | null>;
  };
  torrents: { search(q: TorrentQuery): Promise<TorrentSearch>; test(ix: Settings['indexers'][number]): Promise<TestResult>;
    directPlay?(r: TorrentResult, card?: Card): Promise<PlayItem[]> /* plain HTTP playback for results with webSeed (Internet Archive), no TorrServer needed */ };
  torrserver: {
    test(url?: string): Promise<TestResult>;
    add(link: string, meta: { title: string; poster?: string; card?: Card; save?: boolean }): Promise<string>; // hash
    status(hash: string): Promise<TorrStatus>;
    waitFiles(hash: string, onTick?: (s: TorrStatus) => void, signal?: AbortSignal): Promise<TorrStatus>;
    streamUrl(hash: string, file: TorrFile): string;
    preload(hash: string, file: TorrFile): Promise<void>;
    list(): Promise<TorrStatus[]>; remove(hash: string): Promise<void>;
    boost(): Promise<TestResult>; // tune for max speed
  };
  servers: {
    list(): ServerView[];
    /** The server every TorrServer call goes to: the chosen one, else the first enabled one. */
    active(): ServerView | null;
    /** Only on the user's choice: the app never switches by itself. */
    setActive(id: string): void;
    /** A server with the same address is not added twice: the existing one is returned. */
    add(p: { name?: string; url: string; user?: string; pass?: string }): ServerView;
    update(id: string, p: Partial<Omit<TServer, 'id'>>): void;
    /** Removes from the synced list: from every device. */
    remove(id: string): void;
    /** On this device only. */
    setEnabled(id: string, on: boolean): void;
    check(id: string, signal?: AbortSignal): Promise<ServerHealth>;
    /** Last known health, without a request. */
    health(id: string): ServerHealth | undefined;
    /** The fastest other enabled server that answers now, to offer it instead of the active one. */
    alternative(exceptId?: string, signal?: AbortSignal): Promise<{ server: ServerView; health: ServerHealth } | null>;
  };
  downloads: {
    test(): Promise<TestResult>; add(link: string, card?: Card): Promise<void>; list(): Promise<Download[]>;
    files(hash: string): Promise<TorrFile[]>; pause(hash: string): Promise<void>; resume(hash: string): Promise<void>;
    remove(hash: string, deleteFiles: boolean): Promise<void>;
    play(d: Download): Promise<string>; // returns torrserver hash: streams same torrent via TorrServer
    boost(): Promise<TestResult>; // unlimited speeds, more connections
    localFiles?(d: Download): Promise<PlayItem[]>; // file:// items when qBittorrent runs on this very machine, else []
  };
  channels: { list(): Promise<Channel[]> };
  library: {
    lists(name: ListName): Card[]; has(name: ListName, ref: MediaRef): boolean; toggle(name: ListName, card: Card): boolean;
    history(): HistoryEntry[]; /* newest first */ continueWatching(): HistoryEntry[];
    progress(ref: MediaRef, season?: number, episode?: number): HistoryEntry | undefined;
    saveProgress(e: Omit<HistoryEntry, 'updatedAt'>): void; removeHistory(ref: MediaRef): void; clearHistory(): void;
  };
  /** Who is watching: each profile has its own favourites, «later» list and history. Settings are shared. */
  profiles: {
    list(): Profile[]; current(): Profile; use(id: string): void;
    add(name: string): Profile; update(id: string, p: { name?: string; color?: number }): void; remove(id: string): void;
  };
  sync: { status(): SyncStatus; connect(onCode: (c: DeviceCode) => void, signal?: AbortSignal): Promise<void>; now(): Promise<void>; disconnect(): Promise<void> };
  discovery: { scan(onFound: (f: Found) => void, onProgress?: (done: number, total: number) => void, signal?: AbortSignal): Promise<Found[]> };
  pairing: { canHost(): boolean; host(): Promise<{ code: string; expiresAt: number; stop(): void }>; receive(code: string, url?: string): Promise<void> };
  dispose?(): void; // stop timers and flush storage
}
export interface Profile { id: string; name: string; color: number; main: boolean }
export interface HttpRequest { url: string; method?: string; headers?: Record<string, string>; body?: string; timeoutMs?: number; signal?: AbortSignal }
export interface HttpResponse { status: number; headers: Record<string, string>; text: string; finalUrl?: string }
export interface Platform {
  id: 'tizen' | 'android' | 'mac' | 'web'; deviceName: string;
  http(r: HttpRequest): Promise<HttpResponse>; // no CORS limits on native shells; rejects on network error/timeout
  localIps(): Promise<string[]>;
  players(): Promise<{ id: string; name: string }[]>; // always includes 'internal'
  play(items: PlayItem[], index: number, o: { player: string; onProgress(r: PlayResult): void }): Promise<PlayResult>; // resolves on close
  openExternal(url: string): void;
  onBack(cb: () => boolean): void; // hardware Back; cb returns false => exit app
  exit(): void;
  hostPairing?(payload: string): Promise<{ code: string; expiresAt: number; stop(): void }>;
}
