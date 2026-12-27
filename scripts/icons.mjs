// Renders the app icon to every size the shells need. Run again only after editing shells/common/icon-fg.svg.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync, rmSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const tmp = mkdtempSync(join(tmpdir(), 'hb-icon-'));
const fg = readFileSync(join(root, 'shells/common/icon-fg.svg'), 'utf8').replace(/^[\s\S]*?<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '');
const bgDefs = '<defs><radialGradient id="bg" cx=".5" cy=".42" r=".75"><stop offset="0" stop-color="#3a2f20"/><stop offset=".55" stop-color="#1c1815"/><stop offset="1" stop-color="#0a0a0b"/></radialGradient></defs>';
const svg = (inner) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024">${inner}</svg>`;
const full = svg(`${bgDefs}<rect width="1024" height="1024" fill="url(#bg)"/>${fg}`);
const rounded = svg(`${bgDefs}<rect width="1024" height="1024" rx="228" fill="url(#bg)"/>${fg}`);
// macOS icons keep a transparent margin of about 10 %
const mac = svg(`${bgDefs}<g transform="translate(100 100) scale(.8047)"><rect width="1024" height="1024" rx="228" fill="url(#bg)"/>${fg}</g>`);
// Android masks the outer third of adaptive layers
const adaptive = svg(`<g transform="translate(174 164) scale(.66)">${fg}</g>`);
const png = (src, size, out) => {
  const f = join(tmp, 'i.svg'); writeFileSync(f, src); mkdirSync(dirname(join(root, out)), { recursive: true });
  execFileSync('rsvg-convert', ['-w', String(size), '-h', String(size), f, '-o', join(root, out)]);
};
writeFileSync(join(root, 'shells/common/icon.svg'), rounded);
png(full, 512, 'shells/tizen/icon.png');
const dens = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 };
for (const [d, k] of Object.entries(dens)) {
  png(rounded, 48 * k, `shells/android/app/src/main/res/mipmap-${d}/ic_launcher.png`);
  png(adaptive, 108 * k, `shells/android/app/src/main/res/mipmap-${d}/ic_launcher_fg.png`);
}
// icns: a list of PNG chunks
const types = { icp4: 16, icp5: 32, ic07: 128, ic08: 256, ic09: 512, ic10: 1024, ic11: 32, ic12: 64, ic13: 256, ic14: 512 };
const parts = [];
for (const [t, s] of Object.entries(types)) {
  const rel = 'dist-out/.icon.png'; png(mac, s, rel); const b = readFileSync(join(root, rel)); rmSync(join(root, rel));
  const h = Buffer.alloc(8); h.write(t, 0, 'latin1'); h.writeUInt32BE(b.length + 8, 4); parts.push(h, b);
}
const body = Buffer.concat(parts), head = Buffer.alloc(8); head.write('icns', 0, 'latin1'); head.writeUInt32BE(body.length + 8, 4);
writeFileSync(join(root, 'shells/mac/icon.icns'), Buffer.concat([head, body]));
png(rounded, 256, 'shells/common/icon-256.png');
rmSync(tmp, { recursive: true });
console.log('icons ok');
