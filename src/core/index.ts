import type { Core, Platform } from './types';
import { createHttp } from './http';
import { createStore } from './store';
import { createSettings } from './settings';
import { createLibrary, isWatched } from './library';
import { createCatalog } from './catalog';
import { createTorrents } from './torrents';
import { type HealthNote, createTorrserver } from './torrserver';
import { createServers } from './servers';
import { createQbit } from './qbit';
import { createChannels } from './m3u';
import { createSync } from './sync';
import { createDiscovery } from './discovery';
import { createPairing } from './pairing';
import { emptyDoc } from './merge';

export type * from './types';

type Ev = 'settings' | 'library' | 'sync' | 'servers';

export function createCore(platform: Platform): Core {
  const http = createHttp(platform);
  const store = createStore();
  const handlers: Record<Ev, (() => void)[]> = { settings: [], library: [], sync: [], servers: [] };
  const emit = (ev: Ev) => handlers[ev].slice().forEach((cb) => { try { cb(); } catch (e) { setTimeout(() => { throw e; }, 0); } });

  // created below, but referenced by the callbacks of the parts it depends on
  let schedule: (ms: number) => void = () => undefined;

  const settings = createSettings(store, (local) => { emit('settings'); if (local) schedule(10000); });
  // while a film is playing the position changes all the time: once in half a minute is enough
  const library = createLibrary(store, (kind) => { emit('library'); if (kind !== 'switch') schedule(kind === 'list' ? 10000 : 30000); });
  const catalog = createCatalog(http, settings.get, store, library);
  let noteHealth: HealthNote = () => undefined;
  const torrserver = createTorrserver(http, settings.get, library, (id, h) => noteHealth(id, h));
  const servers = createServers({ settings, probe: (s, signal) => torrserver.probe(s, signal), changed: () => emit('servers') });
  noteHealth = servers.note;
  const sync = createSync({
    http, settings: settings.get, store,
    local: () => ({ ...emptyDoc(), ...library.doc(), settings: settings.stamped() }),
    apply(d) {
      settings.applyStamped(d.settings);
      if (library.applyDoc(d)) emit('library');
    },
    enable: (on) => settings.set({ syncEnabled: on }),
    changed: () => emit('sync'),
  });
  schedule = sync.schedule;
  const discovery = createDiscovery(platform, http, settings.get);
  const firstSync = setTimeout(sync.auto, 1500);

  return {
    platform,
    settings: { get: settings.get, set: settings.set, exportJson: settings.exportJson, importJson: settings.importJson },
    on(ev, cb) {
      handlers[ev].push(cb);
      return () => { const i = handlers[ev].indexOf(cb); if (i >= 0) handlers[ev].splice(i, 1); };
    },
    catalog: catalog.api,
    torrents: createTorrents(http, settings.get, catalog.englishTitle),
    torrserver: torrserver.api,
    servers: servers.api,
    downloads: createQbit(platform, http, settings.get, store, torrserver.api.add),
    channels: createChannels(http, settings.get),
    library: {
      ...library.api,
      saveProgress(e) {
        library.api.saveProgress(e);
        if (e.hash && e.fileIndex !== undefined && isWatched(e)) torrserver.markViewed(e.hash, e.fileIndex, e.position);
      },
    },
    profiles: library.profiles,
    sync: sync.api,
    discovery: { scan: (onFound, onProgress, signal) => discovery.scan(onFound, onProgress, signal) },
    pairing: createPairing(platform, http, settings, discovery, sync),
    dispose() { clearTimeout(firstSync); sync.dispose(); store.dispose(); },
  };
}
