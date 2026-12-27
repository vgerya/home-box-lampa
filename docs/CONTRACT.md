# Home Box Lampa («Хоум Бокс Лампа») contract
Lampa-like media client, NO server of ours. Each device talks directly to user's TorrServer, Jackett/Prowlarr, qBittorrent; library syncs via Google Drive appData. UI language Russian.
Targets: Samsung Tizen TV (remote), Android phone (touch, portrait), MacBook (mouse+keyboard). One web bundle, three shells.

## Hard rules
- Preact + TypeScript + Vite, single bundle, relative asset URLs, build target chrome63 (Tizen 5+). At RUNTIME avoid: flex `gap`, `aspect-ratio`, `inset`, `backdrop-filter` without fallback, `:is/:where`, `replaceAll`, `Array.at`, `Promise.allSettled`, `structuredClone`, `AbortSignal.timeout`, dynamic import. CSS grid `gap` is OK. `focus({preventScroll})` ok from 64.
- No remote scripts/fonts. Fonts bundled only if from npm (@fontsource, Cyrillic subset).
- No bundled pirate trackers, playlists, balancers, or third-party Lampa plugins. Ship only generic Jackett/Prowlarr/TorrServer-search connectors the user fills in, plus Internet Archive (public-domain) as default source. Do not scrape trackers.
- Never log secrets. Escape everything; no innerHTML with remote data.
- No fake data in production. Mocks live in tests/ only. Say so when something is untested on real hardware.
- Contract types: src/core/types.ts. Need a change? Only additive optional fields; note it in docs/NOTES-<role>.md.
## Ownership
- core engineer: src/core/** , tests/core/**
- designer/UI: src/ui/**, src/styles/**, src/main.tsx, index.html, tests/mock-core.ts
- platform engineer: shells/**, src/platform/** (exports `createPlatform(): Platform`), scripts/**, package.json scripts, README.md
- package.json/vite/tsconfig are pre-scaffolded; adding a dep: `npm i x` (one at a time; coordinate by not removing others' deps).
- src/core/index.ts exports `createCore(platform: Platform): Core`.
## Commands: `npm run typecheck`, `npm test` (vitest), `npm run build` -> dist/
## Primary TV
Samsung QE49Q67RAUXUA (2019, Q67R, 49", 4K, Tizen 5.0 = Chromium 63, 1920x1080 web viewport). Per general knowledge: HEVC/H.264/VP9, HDR10/HDR10+/HLG; no Dolby Vision, no AV1, no DTS audio. On tizen platform UI flags such releases with a soft warning badge («Может не воспроизвестись: DTS»), never hides them. ReleaseInfo.codec should carry av1/hevc/h264, hdr should carry DV/HDR10+/HDR10, and add optional `audio?: string` (DTS/AC3/EAC3/TrueHD/AAC).
