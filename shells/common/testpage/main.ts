// Developer page for the shells: HB_DIST=/tmp/tp npm run package:... after `npx vite build shells/common/testpage`.
import '../../../src/ui/polyfills';
import { createPlatform } from '../../../src/platform';
const p = createPlatform(); (window as any).hb = p;
const app = document.getElementById('app')!;
const line = (s: string) => { const d = document.createElement('pre'); d.textContent = s; app.appendChild(d); };
line(p.id + ' · ' + p.deviceName);
p.localIps().then((x) => line('ip ' + x.join(',')), (e) => line('ip error ' + e.message));
p.players().then((x) => line('players ' + x.map((y) => y.id).join(',')), (e) => line('players error ' + e.message));
