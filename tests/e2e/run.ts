// npm run test:e2e   (HB_E2E_ONLY=regexp runs some journeys, HB_SKIP_BUILD=1 reuses dist, HB_E2E_PACKAGED=1 takes the .wgt and .apk from dist-out)
import { build, certificates, closeBrowser, setCa, startMac, stopMac, tmp } from './env.ts';
import { prepareMedia, start } from './mocks.ts';
import { finish } from './runner.ts';
if (process.env.HB_E2E_NS !== '1') { console.error('Start it with `npm run test:e2e`: it needs its own network'); process.exit(2); }
process.on('unhandledRejection', (e) => console.error('unhandled', e));
let code = 1;
if (process.env.HB_E2E_REUSE !== '1') await build();
prepareMedia(tmp);
const tls = certificates(); setCa(tls.ca);
const stop = await start(tls);
await startMac(tls.ca);
try {
  const mods: [string, string][] = [
    ['./first.ts', 'first'], ['./watch.ts', 'film'], ['./watch.ts', 'midnight'], ['./watch.ts', 'series'], ['./watch.ts', 'downloads'], ['./watch.ts', 'catalogue'], ['./home.ts', 'servers'], ['./home.ts', 'sync'], ['./home.ts', 'pairing'], ['./home.ts', 'faults'], ['./home.ts', 'external'], ['./remote.ts', 'phone'], ['./remote.ts', 'television'], ['./remote.ts', 'preset'], ['./remote.ts', 'performance'], ['./audit.ts', 'audit']];
  for (const [f, n] of mods) await (await import(f))[n]();
} finally { await closeBrowser(); await stopMac(); stop(); code = finish(); }
process.exit(code);
