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

## Sync
- Scope `drive.file` (Google refuses `drive.appdata` for the device flow), one file `Home Box Lampa — синхронизация.json` in My Drive. Per-item last-write-wins with tombstones (kept 180 days), settings per key. Drive has no conditional writes, so core checks the version before writing, reads back afterwards and repeats; every device keeps full state, so a lost write is repaired at its next sync.
- API keys and service passwords **are** in that file (the user's private app data). The Google refresh token never is: it stays in local storage and goes to another device only through pairing (plain HTTP inside the LAN, protected by the one-time code).
- Not synced: `player`, `syncEnabled`, addresses on localhost. If an indexer has a localhost URL, the whole indexer list stays local; discovery therefore returns LAN addresses.
- The Google client must be of type "TVs and Limited Input devices", with Drive API enabled. While the consent screen is in "Testing", Google expires refresh tokens after 7 days: publish the app.
- `disconnect()` forgets the token on this device only and does not revoke it, which would disconnect the others.
- Build-time keys: `VITE_GOOGLE_CLIENT_ID`, `VITE_GOOGLE_CLIENT_SECRET`, `VITE_TMDB_KEY`. Anything built in can be extracted from the bundle.

## What the platform must do
- `http`: return `set-cookie` in headers if possible, otherwise keep cookies itself; follow redirects; allow `Cookie`, `Origin` and `Referer` headers or ignore them silently.
- Pairing host: `GET /homebox/hello`, `POST /homebox/pair`; limit wrong codes (429 or 410 means "code no longer valid").
- `http` must support `PATCH` (Drive updates) and `DELETE`. The desktop JDK's `HttpURLConnection` rejects `PATCH`; Android's own implementation should accept it, but check on a device: without it sync fails on the second write.
