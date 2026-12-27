// node scripts/package.mjs tizen|android|mac|windows|all  ->  dist-out/
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildWeb, mb, out, root, run, version, webCopy } from './lib.mjs';
import { iconSyso } from './winres.mjs';

const what = process.argv[2] || 'all';
const work = mkdtempSync(join(tmpdir(), 'hb-pack-'));
mkdirSync(out, { recursive: true });
const need = (cmd, args, hint) => { try { run(cmd, args, { stdio: 'ignore' }); } catch { throw new Error(`Не найдено: ${cmd}. ${hint}`); } };

const zip = (dir, file) => { rmSync(file, { force: true }); run('zip', ['-q', '-X', '-r', '-y', file, '.'], { cwd: dir }); };

function tizen() {
  const d = webCopy(join(work, 'tizen'), { classic: true, hls: false, head: '<script src="$WEBAPIS/webapis/webapis.js"></script>' });
  writeFileSync(join(d, 'config.xml'), readFileSync(join(root, 'shells/tizen/config.xml'), 'utf8').replace('@VERSION@', version));
  cpSync(join(root, 'shells/tizen/icon.png'), join(d, 'icon.png'));
  const f = join(out, 'HomeBoxLampa-TV.wgt'); zip(d, f);
  cpSync(join(root, 'scripts/tizen-install.sh'), join(out, 'tizen-install.sh'));
  console.log('TV:', f, mb(f), '(без подписи: её добавит программа установки)');
}

function android() {
  need('java', ['-version'], 'Нужен JDK 17 или новее.');
  const sdk = process.env.ANDROID_HOME || ['/opt/android-sdk', join(process.env.HOME || '', 'Library/Android/sdk')].find(existsSync);
  if (!sdk) throw new Error('Нужен Android SDK: укажите ANDROID_HOME');
  const app = join(root, 'shells/android'), assets = join(app, 'app/src/main/assets/www');
  const csp = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src * data: blob:; media-src *; connect-src *; font-src 'self' data:; frame-src https://www.youtube.com https://www.youtube-nocookie.com; object-src 'none'; base-uri 'none'; form-action 'none'";
  webCopy(assets, { classic: true, hls: false, csp });
  // The signing key never leaves dist-out/keys. An update installs only when it is signed with the same key.
  const keys = join(out, 'keys'), ks = join(keys, 'homebox-release.jks'), props = join(keys, 'key.properties');
  if (existsSync(ks) !== existsSync(props)) throw new Error('В dist-out/keys должны лежать оба файла: homebox-release.jks и key.properties');
  if (!existsSync(ks)) {
    mkdirSync(keys, { recursive: true, mode: 0o700 }); const pass = randomBytes(24).toString('hex');
    run('keytool', ['-genkeypair', '-keystore', ks, '-storetype', 'PKCS12', '-alias', 'homebox', '-keyalg', 'RSA', '-keysize', '4096', '-validity', '18250', '-dname', 'CN=Home Box Lampa', '-storepass:env', 'HB_KS'], { env: { ...process.env, HB_KS: pass }, stdio: 'pipe' });
    writeFileSync(props, `storeFile=${ks}\nstorePassword=${pass}\nkeyAlias=homebox\n`, { mode: 0o600 }); chmodSync(ks, 0o600);
    console.log('Создан новый ключ подписи: ' + keys + ' — сохраните копию этой папки');
  }
  const gradle = existsSync('/opt/gradle/bin/gradle') ? '/opt/gradle/bin/gradle' : 'gradle';
  run(gradle, ['-p', app, '--no-daemon', '-q', 'assembleRelease'], { env: { ...process.env, ANDROID_HOME: sdk, HB_VERSION: version, HB_KEYS: props } });
  const f = join(out, 'HomeBoxLampa-Android.apk'); cpSync(join(app, 'app/build/outputs/apk/release/app-release.apk'), f);
  console.log('Android:', f, mb(f));
}

function mac() {
  need('go', ['version'], 'Нужен Go 1.22 или новее.');
  const src = join(root, 'shells/mac'), web = join(src, 'web');
  const keep = readFileSync(join(src, 'placeholder.html'));
  try {
    webCopy(web, { classic: false, hls: true });
    const app = join(work, 'mac/Home Box Lampa.app'), mk = join(app, 'Contents/MacOS'), res = join(app, 'Contents/Resources');
    mkdirSync(mk, { recursive: true }); mkdirSync(res, { recursive: true });
    writeFileSync(join(app, 'Contents/Info.plist'), readFileSync(join(src, 'Info.plist'), 'utf8').replaceAll('@VERSION@', version));
    writeFileSync(join(app, 'Contents/PkgInfo'), 'APPL????'); cpSync(join(src, 'icon.icns'), join(res, 'icon.icns'));
    const bins = ['arm64', 'amd64'].map((a) => {
      const o = join(work, 'homebox-' + a);
      run('go', ['build', '-trimpath', '-ldflags', `-s -w -X main.build=${version}-${Date.now()}`, '-o', o, '.'], { cwd: src, env: { ...process.env, CGO_ENABLED: '0', GOOS: 'darwin', GOARCH: a, GOFLAGS: '-p=2', GOPROXY: 'off' } });
      return o;
    });
    // On macOS lipo makes the fat binary that codesign's strict check accepts; elsewhere we write it ourselves.
    if (process.platform === 'darwin') run('lipo', ['-create', '-output', join(mk, 'homebox'), ...bins]);
    else writeFileSync(join(mk, 'homebox'), universal(bins.map((b) => readFileSync(b))));
    chmodSync(join(mk, 'homebox'), 0o755);
    sign(app);
    const f = join(out, 'HomeBoxLampa-Mac.zip'); zip(join(work, 'mac'), f);
    rmSync(join(out, 'Home Box Lampa.app'), { recursive: true, force: true }); cpSync(app, join(out, 'Home Box Lampa.app'), { recursive: true });
    console.log('Mac:', f, mb(f));
  } finally { rmSync(web, { recursive: true, force: true }); mkdirSync(web); writeFileSync(join(web, 'index.html'), keep); }
}
/** The same Go app for Windows: one .exe per CPU, no installer. The console window is hidden by -H windowsgui. */
function windows() {
  need('go', ['version'], 'Нужен Go 1.22 или новее.');
  const src = join(root, 'shells/mac'), web = join(src, 'web');
  const keep = readFileSync(join(src, 'placeholder.html'));
  const archs = [['amd64', 'HomeBoxLampa.exe'], ['arm64', 'HomeBoxLampa-arm64.exe']];
  const syso = (a) => join(src, `rsrc_windows_${a}.syso`); // linked only into the windows/<arch> build
  try {
    webCopy(web, { classic: false, hls: true });
    const dir = join(work, 'win/Home Box Lampa'); mkdirSync(dir, { recursive: true });
    const png = readFileSync(join(root, 'shells/common/icon-256.png'));
    for (const [a, exe] of archs) {
      writeFileSync(syso(a), iconSyso(png, a));
      run('go', ['build', '-trimpath', '-ldflags', `-s -w -H windowsgui -X main.build=${version}-${Date.now()}`, '-o', join(dir, exe), '.'], { cwd: src, env: { ...process.env, CGO_ENABLED: '0', GOOS: 'windows', GOARCH: a, GOFLAGS: '-p=2', GOPROXY: 'off' } });
    }
    const text = readFileSync(join(src, 'README-Windows.txt'), 'utf8').replaceAll('@VERSION@', version);
    writeFileSync(join(dir, 'README-Windows.txt'), '\ufeff' + text.replace(/\r?\n/g, '\r\n')); // BOM and CRLF for Notepad
    const f = join(out, 'HomeBoxLampa-Windows.zip'); zip(join(work, 'win'), f);
    console.log('Windows:', f, mb(f));
  } finally {
    for (const [a] of archs) rmSync(syso(a), { force: true });
    rmSync(web, { recursive: true, force: true }); mkdirSync(web); writeFileSync(join(web, 'index.html'), keep);
  }
}
/** Fat Mach-O: one file for Apple silicon and Intel. */
function universal(bins) {
  const cpu = [[0x0100000c, 0], [0x01000007, 3]], align = 14, page = 1 << align; let off = page;
  const head = Buffer.alloc(8 + 20 * bins.length); head.writeUInt32BE(0xcafebabe, 0); head.writeUInt32BE(bins.length, 4);
  const parts = [Buffer.alloc(page)];
  bins.forEach((b, i) => {
    const h = 8 + 20 * i; [cpu[i][0], cpu[i][1], off, b.length, align].forEach((v, k) => head.writeUInt32BE(v, h + 4 * k));
    const pad = (page - (b.length % page)) % page; parts.push(b, Buffer.alloc(pad)); off += b.length + pad;
  });
  head.copy(parts[0]); return Buffer.concat(parts);
}
/** Ad-hoc bundle signature: seals Info.plist and resources, gives macOS a stable identity. Not a Developer ID. */
function sign(app) {
  const rc = ['/opt/rcodesign/bin/rcodesign', 'rcodesign'];
  if (process.platform === 'darwin') { run('codesign', ['--force', '--sign', '-', '--identifier', 'local.homebox.lampa', app]); return; }
  for (const c of rc) try { run(c, ['sign', '--binary-identifier', 'local.homebox.lampa', app], { stdio: 'pipe' }); return; } catch (e) { if (e.code !== 'ENOENT') throw new Error('rcodesign: ' + e.stderr); }
  throw new Error('Для подписи на Linux нужен rcodesign: cargo install apple-codesign');
}

try {
  buildWeb();
  const all = { tizen, android, mac, windows };
  const list = what === 'all' ? Object.keys(all) : [what];
  for (const t of list) { if (!all[t]) throw new Error('Неизвестная цель: ' + t); all[t](); }
} catch (e) { console.error('Ошибка сборки: ' + e.message); process.exitCode = 1; } finally { rmSync(work, { recursive: true, force: true }); }
