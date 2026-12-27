# UI notes

## Run on mock data
- Dev: `npx vite -c tests/vite.mock.config.ts`, open `http://127.0.0.1:5199/tests/mock.html?ui=tv` (`tv`, `phone`, `desk`; add `&empty=1` first run, `&fail=1` upstream errors, `&fast=1` short delays).
- Built, to check the chrome63 output: `npx vite build -c tests/vite.mock.config.ts` (goes to /tmp/hb-mock).
- `window.mock` exposes `core`, `router`, `CARDS`. All titles, people and torrents are invented. Shots: `docs/screens`.

## Decisions
- Near-black, lamp-amber accent, Sofia Sans Extra Condensed for titles, Golos Text for text, both bundled. Logo: a pendant lamp that is also a house with a play mark.
- Layout class on `<html>`: `tv` (platform tizen), `phone` (< 700 px), `desk`. All sizes in rem; TV root is 27 px, smallest text 24.3 px.
- `src/ui/nav.ts`: spatial navigation over real DOM focus, driven by `data-*` attributes (listed at its top). Focus is remembered per group and screen, and restored after re-render, dialog or Back. Keys are ignored while `platform.play()` is pending. A Back delivered twice (key event and `onBack`) counts once.
- Back on TV: close dialog, previous screen, focus the rail, Home, exit confirmation.
- On TV text fields are focused as a frame; OK opens the keyboard, so passing by does not.
- Rows and grids render only a window; the last 6 stack screens and 2 (TV) or 4 root screens stay mounted. Polling only when visible.
- `polyfills.ts`: `queueMicrotask` (Preact 11 needs it), `AbortController`, `globalThis` for Chromium 63. It must stay the first import in `main.tsx`.
- `webSeed` results play through `directPlay`, show no seeder count and rank as if they had 5 seeders. Finished downloads use `localFiles` first.
- Progress is saved at most every 8 s, on item change and on close.

- Several TorrServers (`src/ui/servers.tsx`): one shared health check, every 20 s while a watching screen is visible. The switcher is hidden with one server; OK opens the list on an online alternative, second OK switches. After a failure the UI offers "Смотреть через …" and never switches by itself. A switch on the files screen re-adds the torrent to the new server.
- `PlayItem.chapters` is passed lazily for TorrServer files and never awaited here.
- Mock flags: `&down=1` active server offline, `&one=1` single server.

- `useCore` compares event counters after mounting: a change between the first render and the effect is not lost.
- `data-scroll` areas have scroll anchoring off, and `focusEl` checks 420 ms later that the focused element is on the screen.

## Tests of the whole app
`npm run test:e2e` (Linux, root, about 10 minutes): real bundle and Go app against mocked services, see `docs/TEST-REPORT.md`.

## Checked
Headless Chromium 1243, not Chromium 63: keyboard journeys in TV layout with the missing APIs deleted, a shorter one on laptop, touch layout by screenshots. Bundle searched for features Chromium 63 lacks. The real `main.tsx` with real core starts and shows its error state; the catalogue host was blocked here.

## Not checked, known gaps
- Real TV, phone and Mac: speed, Samsung keyboard, Back key, safe areas, playback.
- Real catalogue pictures, TorrServer, qBittorrent, Google sign-in.
- Trailer iframe: YouTube may refuse embedding in a `file://` shell; the dialog has "Открыть на YouTube".
- Ambient colour needs CORS on the poster host, otherwise it falls back to amber.
- `Settings.language` and `region` have no controls. Browser Forward is not supported.
