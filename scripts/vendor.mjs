// hls.js is a separate local file: the Mac app and the web build load it on demand, TV and Android packages leave it out.
import { copyFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
mkdirSync(join(root, 'public/vendor'), { recursive: true });
copyFileSync(join(root, 'node_modules/hls.js/dist/hls.min.js'), join(root, 'public/vendor/hls.min.js'));
copyFileSync(join(root, 'node_modules/hls.js/LICENSE'), join(root, 'public/vendor/hls.LICENSE.txt'));
