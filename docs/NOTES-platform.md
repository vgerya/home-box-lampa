# Platform notes

## Shells
- **Detection** (`src/platform/index.ts`): `tizen`+AVPlay → tizen; `HBAndroid` → android; `<meta name="homebox-token">` → mac; else web.
- **Player overlay** (`player/overlay.ts`) is shared by AVPlay and HTML5 through `player/engine.ts`. It captures keys on `window` in the capture phase, so the UI below never sees them.
- **Tizen**: no CSP and no `allow-navigation` in config.xml. Same layout as jellyfin-tizen; to our knowledge either element switches the runtime to CSP mode, whose default blocks the AVPlay `<object>`. `package.mjs` turns the module bundle into a classic script (module scripts fail from local files) and adds `compat.js`.
- `SET_MODE_4K` is documented as deprecated from Tizen 5.0 but is still tried for 2160p releases; a refusal is ignored.
- **Android**: bridge is a `WebMessageListener` limited to `https://appassets.androidplatform.net` and the main frame. HTTP is OkHttp (PATCH). Audio via Jellyfin's FFmpeg decoder (GPL-3.0). `file://` downloads are refused: Android does not let apps read them.
- **Mac**: Go server on 127.0.0.1:48620 (then up to 48627; a notice explains why data looks empty). API needs exact Host, exact Origin and the per-launch token. Finished downloads: visible video files under $HOME or /Volumes only, served under random `/media/<id>`. Universal binary, ad-hoc signed bundle, not notarized.
- IINA has no exit signal for a closed window; the lost IPC socket is used instead.
- `hls.js` is a local file loaded on demand, in mac/web only.

- **Mac requests**: a browser opens at most 6 connections to the app, so `http()` sends `/api/http/start` and all answers come back as JSON lines in the one open `/api/alive` stream. `/api/http` is used only until that stream is open. Without this a network scan blocks the whole UI.
- `PlayResult.failed`: the player showed an error and was closed; the UI then offers another TorrServer if the active one is down.

## Timeline (parts, end time, fast seek)
- Maths in `player/timeline.ts`, mirrored in `Timeline.java`; keep both in step. Tests: `tests/platform/timeline.test.ts`, `scripts/test-android-http.sh`.
- `PlayItem.chapters()` is called only after the item is open. Android asks through a `chapters` event and gets the list by a `chapters` call. Fewer than two usable chapters means ten equal parts.
- Keys only move a preview; one seek is sent on release. `settle()` stops "next part" from sticking when the player lands on the key frame before a mark.
- AVPlay allows no call during a seek: `whenIdle` queues them. No crop mode on TV, because `setDisplayRect` must stay inside the screen.
- End time uses the device clock and locale, divides by speed, and moves on while paused.
- mpv shows remaining time on seek; mpv and IINA read chapters from the file. VLC (Mac and Android) and MX get nothing beyond title and position: no end time, no equal parts.
- `node scripts/test-player.mjs` runs the overlay in Chrome against an AVPlay mock with these rules, and on a real `<video>`.

## For UI and core
- `PlayResult.error` is set only when the player did not already show the error itself.
- `http` timeouts reject with `name === 'TimeoutError'`.
- `set-cookie`: several values are joined with `\n` on mac/android. On Tizen it is unreadable; the web engine keeps cookies. qBittorrent's `SameSite=Strict` cookie and CSRF check will probably reject the TV: use its API key (5.2+).
- Trailers on TV: `openExternal(youtube url)` tries the YouTube app (id 111299001912, payload `#play?v=`), then the TV browser. The deep link is not confirmed by any official source.
- No contract changes.

## Verified here
Go tests with `-race` (guard, pairing, proxy, local files, real mpv 0.37); `scripts/test-android-http.sh` on a JVM; HTML5 player, HLS, pairing and quit-on-close in desktop Chrome against the Linux build of the Mac app; AVPlay flow against a mock that enforces documented states; ES2018 parse of the TV bundle; `apksigner`, `aapt2`, `rcodesign`.

## Not verified
Any real TV, phone or Mac. Chromium 63 itself (binary unavailable). Android UI, PlayerActivity, VLC/MX intents. IINA and VLC on macOS. Gatekeeper and the Local Network prompt. `tizen-install.sh` beyond a syntax check.
