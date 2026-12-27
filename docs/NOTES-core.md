# Core notes

`createCore(platform)` lives in `src/core`. Tests (`tests/core`) use real local HTTP servers; the platform stub maps public hosts to them. Nothing here has been run against live services: responses were modelled on the sources and docs of TorrServer, qBittorrent (4.6, 5.x, master), Jackett, Prowlarr, Google, TMDB, Cinemeta and archive.org.

## Additive contract fields
- `TorrentResult.webSeed`, `torrents.directPlay(r, card)`: Internet Archive films. **TorrServer drops web seeds**, so such a release may have no peers there. For `webSeed` results the UI should offer "Смотреть" via `directPlay()` (plain HTTPS mp4). Downloading in qBittorrent works, it supports web seeds. `seeders` is 0 because the Archive does not report it: do not show such results as dead.
- `TorrFile.viewedAt === 1` means "viewed, date unknown" (TorrServer has no dates): treat it as a flag. `TorrFile.timecode`: seconds, if TorrServer stores them.
- `TorrStatus.card`: the card saved with the torrent.
- `downloads.localFiles(d)`: finished files as `file://` when qBittorrent runs on this Mac/Android device, else `[]`. The shell's player must support `file://`.
- `dispose()`: stops timers and flushes storage.

## Good to know
- `downloads.play(d)` streams the same torrent again through TorrServer from its magnet; it does **not** read the files already downloaded.
- `downloads.files()` has qBittorrent's 0-based indexes. For `streamUrl` take files from `torrserver.waitFiles(hash)`.
- Stream URLs carry no password: TorrServer lets already added torrents play without one, and Chromium blocks URLs with credentials in media. They are embedded only when a proxy guards even `/echo`.
- `torrserver.boost()` restarts TorrServer's client and drops active streams: do not call it during playback. It keeps the preload size in bytes when it enlarges the cache.
- qBittorrent 5.2+: put the API key (`qbt_…`) into the password field with an empty login. It bypasses the CSRF check that a TV web view may fail.
- `tmdbProxy`: one URL serving both `/3/…` and `/t/p/…`, or two separated by a comma (API, images).
- TMDB has no monthly trending. The row "Популярные новинки месяца" is the most popular of what was released or aired in the last 30 days.
- Without a TMDB key: Cinemeta, English texts, no person pages.

## Several TorrServers (`src/core/servers.ts`)
- `torrserverUrl/User/Pass` mirror the active entry. Setting a URL: an address already in the list is activated; an entry that never answered on this device, or one with the same host, is corrected; any other address becomes a new active entry. Setting `''` disconnects this device and keeps the list. Invalid addresses are ignored (`saveServer` throws a Russian message).
- The former single address is migrated on first start; a Drive file of the old format is understood too.
- The list syncs per entry with tombstones; the active id does not. `localhost` entries stay on their device; pairing sends them with the LAN address under a new id.
- No choice yet on a device: the first server that answers with a working password is taken. An existing choice never changes by itself. If the active entry is deleted, the device counts as having no choice.
- A hash is bound to the server on which `add()` or `waitFiles()` opened it; `status`, `streamUrl`, `preload`, `chapters` and viewed marks follow that binding after a switch. To move playback to another server: `useServer(id)`, then `add(link)` again. A hash taken from `list()` opens on the server whose list it was. Bindings do not survive a restart.
- `health()`: `/echo` plus a request that needs the password, 3 s each. A wrong password gives `online: false` with a message.
- `chapters()`: TorrServer's `/ffp/{hash}/{index}` (chapters since MatriX.135), only when the `ffprobe` program is installed next to TorrServer; otherwise `[]`, so the player falls back to 10 equal parts. Gives up after 15 s. Do not await it before playback. MKV/MP4 parsing in the app is not possible: `platform.http` returns text, which corrupts binary data.

## Sync
- Scope `drive.appdata`, one file `homebox-sync.json`. Per-item last-write-wins with tombstones (kept 180 days), settings per key. Drive has no conditional writes, so core checks the version before writing, reads back afterwards and repeats; every device keeps full state, so a lost write is repaired at its next sync.
- API keys and service passwords **are** in that file (the user's private app data). The Google refresh token never is: it stays in local storage and goes to another device only through pairing (plain HTTP inside the LAN, protected by the one-time code).
- Not synced: `player`, `syncEnabled`, the active TorrServer, addresses on localhost. If an indexer has a localhost URL, the whole indexer list stays local; discovery therefore returns LAN addresses.
- The Google client must be of type "TVs and Limited Input devices", with Drive API enabled. While the consent screen is in "Testing", Google expires refresh tokens after 7 days: publish the app.
- `disconnect()` forgets the token on this device only and does not revoke it, which would disconnect the others.
- Build-time values: `VITE_GOOGLE_CLIENT_ID`, `VITE_GOOGLE_CLIENT_SECRET`, `VITE_TMDB_KEY`, `VITE_TORRSERVER_URL`, `VITE_QBIT_URL` (from the git-ignored `.env.local`). The TorrServer address is taken only on a device that never had a server and only after it has answered (4 tries, 4 s apart); the qBittorrent address is a default that any saved, cleared or received value replaces and that is never synced or exported.
- Discovery also asks qBittorrent on port 8091, but only on hosts that have already answered something.
- Anything built in can be extracted from the bundle.

## What the platform must do
- `http`: return `set-cookie` in headers if possible, otherwise keep cookies itself; follow redirects; allow `Cookie`, `Origin` and `Referer` headers or ignore them silently.
- Pairing host: `GET /homebox/hello`, `POST /homebox/pair`; limit wrong codes (429 or 410 means "code no longer valid").
- `http` must support `PATCH` (Drive updates) and `DELETE`. The desktop JDK's `HttpURLConnection` rejects `PATCH`; Android's own implementation should accept it, but check on a device: without it sync fails on the second write.
