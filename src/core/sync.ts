import type { Core, HttpResponse, Settings, SyncStatus } from './types';
import { type Http, isOk, parseJson } from './http';
import type { Store } from './store';
import { type Doc, cleanDoc, emptyDoc, mergeDocs } from './merge';
import { CoreError, abortError, arr, errorText, form, isObj, num, sleep, stable, str, throwIfAborted } from './util';

const OAUTH = 'https://oauth2.googleapis.com';
const DRIVE = 'https://www.googleapis.com';
// drive.appdata is refused for the device sign-in (invalid_scope), so the app keeps one file it created itself in My Drive
const SCOPE = 'https://www.googleapis.com/auth/drive.file';
const FILE = 'Home Box Lampa — синхронизация.json';
const NAME = 'Google Диск';
const RECONNECT = 'Доступ к Google Диску закончился или отозван. Подключите его заново в настройках';

export interface GoogleAccess { refreshToken: string; account?: string }
export interface SyncDeps {
  http: Http; settings: () => Settings; store: Store;
  local(): Doc;
  apply(d: Doc): void;
  enable(on: boolean): void;
  changed(): void;
}

export function createSync(deps: SyncDeps) {
  const { http, settings, store } = deps;
  let google: (GoogleAccess & { lastSync?: number }) | null = null;
  const raw = store.read('hb.google');
  if (isObj(raw) && str(raw.refreshToken)) {
    google = { refreshToken: str(raw.refreshToken) };
    if (raw.account) google.account = str(raw.account);
    if (num(raw.lastSync)) google.lastSync = num(raw.lastSync);
  }
  // The refresh token lives only in local storage: never in the Drive file, never in an error text
  const saveGoogle = () => { if (google) store.write('hb.google', () => google, true); else store.remove('hb.google'); };

  let access: { token: string; until: number } | null = null;
  let state: SyncStatus['state'] = 'idle';
  let message: string | undefined;
  let running: Promise<void> | null = null;
  let again = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let timerAt = 0;
  let disposed = false;
  const active = () => !!google && settings().syncEnabled;
  const setState = (s: SyncStatus['state'], m?: string) => { state = s; message = m; deps.changed(); };

  const client = () => {
    const s = settings();
    if (!s.googleClientId || !s.googleClientSecret) {
      throw new CoreError('Для синхронизации нужны Client ID и Client Secret из Google Cloud (тип клиента «Телевизоры и устройства с ограниченным вводом»). Укажите их в настройках', 'config');
    }
    return { client_id: s.googleClientId.trim(), client_secret: s.googleClientSecret.trim() };
  };
  const oauth = (path: string, body: Record<string, string>, signal?: AbortSignal) => http({
    url: OAUTH + path, method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: form(body), timeoutMs: 15000, signal,
  }, 'Google');
  const oauthError = (code: string): CoreError => {
    if (code === 'invalid_client' || code === 'unauthorized_client') return new CoreError('Google не принял Client ID или Client Secret. Нужен клиент типа «Телевизоры и устройства с ограниченным вводом»', 'config');
    if (code === 'access_denied') return new CoreError('Вы не разрешили доступ. Если Google пишет, что приложение не проверено, добавьте свой адрес в тестовые пользователи или опубликуйте приложение', 'denied');
    if (code === 'expired_token') return new CoreError('Код устарел. Запросите новый', 'expired');
    if (code === 'invalid_scope') return new CoreError('Google не разрешает этому клиенту доступ к файлам приложения на Диске. Проверьте, что тип клиента «TV and Limited Input devices»', 'config');
    if (code === 'admin_policy_enforced' || code === 'org_internal') return new CoreError('Администратор вашего аккаунта Google запретил такой доступ', 'denied');
    if (code === 'rate_limit_exceeded') return new CoreError('Google просит подождать: слишком много запросов кода', 'busy');
    return new CoreError('Google не выдал доступ. Попробуйте ещё раз', 'auth');
  };
  const codeOf = (j: any) => str(j && j.error) || str(j && j.error_code);
  const json = (res: HttpResponse): any => { try { return JSON.parse(res.text); } catch { return {}; } };

  async function token(): Promise<string> {
    if (access && Date.now() < access.until) return access.token;
    if (!google) throw new CoreError('Google Диск не подключён', 'off');
    const res = await oauth('/token', { ...client(), refresh_token: google.refreshToken, grant_type: 'refresh_token' });
    const j = json(res);
    if (!isOk(res) || !j.access_token) {
      const code = codeOf(j);
      if (code === 'invalid_grant') { google = null; access = null; saveGoogle(); throw new CoreError(RECONNECT, 'reconnect'); }
      if (code) throw oauthError(code);
      throw new CoreError(`Google ответил ошибкой ${res.status}`, 'http');
    }
    access = { token: str(j.access_token), until: Date.now() + (num(j.expires_in) || 3600) * 1000 - 60000 };
    return access.token;
  }

  async function drive(method: string, path: string, body?: string, type?: string): Promise<HttpResponse> {
    for (let attempt = 0; ; attempt++) {
      const headers: Record<string, string> = { Authorization: 'Bearer ' + await token() };
      if (type) headers['Content-Type'] = type;
      const res = await http({ url: DRIVE + path, method, headers, body, timeoutMs: 30000 }, NAME);
      if (isOk(res)) return res;
      const err = json(res).error;
      const reason = str((arr(err && err.errors)[0] || {}).reason) + ' ' + str(err && err.status);
      if (res.status === 401 && attempt < 1) { access = null; continue; }
      if ((res.status === 429 || res.status >= 500 || /rateLimitExceeded/i.test(reason)) && attempt < 3) { await sleep(500 * Math.pow(2, attempt)); continue; }
      if (res.status === 404) throw new CoreError('Файл на Google Диске не найден', 'notfound');
      if (/accessNotConfigured|SERVICE_DISABLED/.test(reason)) throw new CoreError('В вашем проекте Google Cloud не включён Google Drive API. Включите его и повторите', 'config');
      if (/insufficient/i.test(reason)) throw new CoreError('Google не дал доступ к данным приложения на Диске. Подключите его заново и отметьте разрешение', 'denied');
      if (/storageQuota/i.test(reason)) throw new CoreError('На Google Диске закончилось место', 'quota');
      throw new CoreError(`Google Диск ответил ошибкой ${res.status}`, 'http');
    }
  }

  interface Remote { id: string; version: string }
  async function files(): Promise<Remote[]> {
    const q = form({ spaces: 'drive', q: `name='${FILE}' and trashed=false`, fields: 'files(id,version,createdTime)', orderBy: 'createdTime', pageSize: 20 });
    return arr(parseJson(await drive('GET', '/drive/v3/files?' + q), NAME).files)
      .map((f) => ({ id: str(f.id), version: str(f.version), c: str(f.createdTime) })).filter((f) => f.id)
      .sort((a, b) => (a.c === b.c ? (a.id < b.id ? -1 : 1) : a.c < b.c ? -1 : 1)); // every device picks the same main file
  }
  async function download(id: string): Promise<Doc> {
    const res = await drive('GET', `/drive/v3/files/${encodeURIComponent(id)}?alt=media`);
    let j: unknown;
    try { j = JSON.parse(res.text); } catch { return emptyDoc(); } // broken beyond repair: this device's data replaces it
    if (isObj(j) && num(j.v) > 1) throw new CoreError('Данные на Google Диске записаны более новой версией приложения. Обновите приложение на этом устройстве', 'old');
    return cleanDoc(j);
  }

  /** Read, merge, check that nobody wrote meanwhile, write, read back. Everything is repeated on a conflict. */
  async function round(): Promise<void> {
    for (let attempt = 0; attempt < 6; attempt++) {
      if (attempt) await sleep(200 * attempt + Math.floor(Math.random() * 300));
      try { if (await pass()) return; } catch (e) {
        // another device has just removed a duplicate file that we were reading
        if (!(e instanceof CoreError) || e.code !== 'notfound') throw e;
      }
    }
    throw new CoreError('Другое устройство всё время меняет данные. Синхронизация повторится автоматически', 'conflict');
  }
  /** One attempt; false means that it has to be repeated. */
  async function pass(): Promise<boolean> {
    const list = await files();
    const remotes: Doc[] = [];
    for (const f of list) remotes.push(await download(f.id));
    if (!google) return true; // disconnected meanwhile
    const remote = remotes.reduce((a, b) => mergeDocs(a, b), emptyDoc());
    // from here to apply() everything is synchronous: no local change can slip in between
    const merged = mergeDocs(deps.local(), remote);
    const body = JSON.stringify(merged);
    deps.apply(merged);

    if (!list.length) {
      const b = 'homebox' + Date.now().toString(36) + Math.random().toString(36).slice(2);
      await drive('POST', '/upload/drive/v3/files?uploadType=multipart&fields=id',
        `--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({ name: FILE, mimeType: 'application/json', description: 'Избранное, история и настройки Home Box Lampa. Не удаляйте и не переименовывайте.' })}\r\n`
        + `--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${body}\r\n--${b}--\r\n`, 'multipart/related; boundary=' + b);
      return false; // look again: another device could have created its own file at the same moment
    }
    const main = list[0];
    if (stable(merged) !== stable(remotes[0])) {
      const now = parseJson(await drive('GET', `/drive/v3/files/${encodeURIComponent(main.id)}?fields=version`), NAME);
      if (str(now.version) !== main.version) return false;
      await drive('PATCH', `/upload/drive/v3/files/${encodeURIComponent(main.id)}?uploadType=media&fields=id`, body, 'application/json; charset=UTF-8');
      // Drive has no conditional write. If someone overwrote us right now, our data is missing from the file: go again
      const check = await download(main.id);
      if (stable(mergeDocs(check, merged)) !== stable(check)) return false;
    }
    // extra files were created by a race; their content is already in the main one
    for (const f of list.slice(1)) {
      const now = parseJson(await drive('GET', `/drive/v3/files/${encodeURIComponent(f.id)}?fields=version`), NAME);
      if (str(now.version) !== f.version) return false; // somebody still writes there: merge it once more
      await drive('DELETE', '/drive/v3/files/' + encodeURIComponent(f.id));
    }
    return true;
  }

  function now(): Promise<void> {
    if (!google) return Promise.reject(new CoreError(state === 'error' && message ? message : 'Google Диск не подключён', 'off'));
    if (running) { again = true; return running; }
    if (timer) { clearTimeout(timer); timer = null; }
    setState('syncing');
    running = (async () => {
      try {
        do { again = false; await round(); } while (again && google);
        if (google) { google.lastSync = Date.now(); saveGoogle(); }
        running = null;
        setState('idle');
      } catch (e) {
        running = null;
        setState('error', errorText(e));
        throw e;
      }
    })();
    return running;
  }
  /** Automatic run: errors are visible in status() only. */
  const auto = () => { if (active() && !disposed) now().catch(() => undefined); };
  const every = setInterval(auto, 5 * 60000);
  let hiddenAt = 0;
  const onVisible = () => {
    if (document.visibilityState === 'hidden') { hiddenAt = Date.now(); if (timer) auto(); } // save before the app is suspended
    else if (Date.now() - hiddenAt > 20000) auto();
  };
  if (typeof document !== 'undefined' && document.addEventListener) document.addEventListener('visibilitychange', onVisible);
  if (typeof window !== 'undefined' && window.addEventListener) window.addEventListener('online', auto);

  const api: Core['sync'] = {
    status() {
      const s: SyncStatus = { state: active() ? state : state === 'error' && !google ? 'error' : 'off' };
      if (google && google.lastSync) s.lastSync = google.lastSync;
      if (google && google.account) s.account = google.account;
      if (message && s.state === 'error') s.message = message;
      return s;
    },
    async connect(onCode, signal) {
      const c = client();
      const res = await oauth('/device/code', { client_id: c.client_id, scope: SCOPE }, signal);
      const j = json(res);
      if (!isOk(res) || !j.device_code) {
        const e = oauthError(codeOf(j)), d = str(j && j.error_description) || (codeOf(j) ? '' : 'HTTP ' + res.status);
        if (d || codeOf(j)) e.message += ` (Google: ${[codeOf(j), d].filter(Boolean).join(', ')})`;
        throw e;
      }
      const expiresAt = Date.now() + (num(j.expires_in) || 1800) * 1000;
      onCode({ userCode: str(j.user_code), verificationUrl: str(j.verification_url || j.verification_uri) || 'https://www.google.com/device', expiresAt });
      let interval = (j.interval === undefined ? 5 : num(j.interval)) * 1000;
      for (;;) {
        await sleep(interval, signal);
        if (Date.now() > expiresAt) throw oauthError('expired_token');
        let r: HttpResponse;
        try { r = await oauth('/token', { ...c, device_code: str(j.device_code), grant_type: 'urn:ietf:params:oauth:grant-type:device_code' }, signal); } catch (e) {
          throwIfAborted(signal);
          if (e instanceof CoreError && (e.code === 'network' || e.code === 'timeout')) { interval += 1000; continue; }
          throw e;
        }
        if (signal && signal.aborted) throw abortError();
        const t = json(r);
        if (isOk(r) && t.access_token) {
          if (t.scope && str(t.scope).split(' ').indexOf(SCOPE) < 0) throw new CoreError('Google не дал доступ к файлам приложения на Диске. Повторите и отметьте это разрешение', 'denied');
          if (!t.refresh_token) throw oauthError('');
          access = { token: str(t.access_token), until: Date.now() + (num(t.expires_in) || 3600) * 1000 - 60000 };
          google = { refreshToken: str(t.refresh_token) };
          saveGoogle();
          break;
        }
        const code = codeOf(t);
        if (code === 'slow_down') { interval += 5000; continue; }
        if (code === 'authorization_pending' || (!code && r.status >= 500)) continue;
        throw oauthError(code);
      }
      await fetchAccount();
      deps.enable(true);
      await now();
    },
    now,
    async disconnect() {
      google = null; access = null; message = undefined; state = 'idle';
      if (timer) { clearTimeout(timer); timer = null; }
      saveGoogle();
      deps.enable(false);
      deps.changed();
      // The token is not revoked at Google: revoking would also disconnect the user's other devices
    },
  };
  async function fetchAccount(): Promise<void> {
    try {
      const u = parseJson(await drive('GET', '/drive/v3/about?fields=user(emailAddress,displayName)'), NAME).user || {};
      if (google) { const a = str(u.emailAddress) || str(u.displayName); if (a) google.account = a; saveGoogle(); }
    } catch { /* only a caption */ }
  }

  return {
    api, auto,
    /** Called after local changes; the earliest planned run wins, so steady playback cannot postpone it for ever. */
    schedule(ms: number): void {
      if (!active() || disposed) return;
      const at = Date.now() + ms;
      if (timer && timerAt <= at) return;
      if (timer) clearTimeout(timer);
      timerAt = at;
      timer = setTimeout(() => { timer = null; auto(); }, ms);
    },
    access: (): GoogleAccess | null => (google ? { refreshToken: google.refreshToken, ...(google.account ? { account: google.account } : {}) } : null),
    adopt(a: GoogleAccess): void {
      google = { refreshToken: a.refreshToken, ...(a.account ? { account: a.account } : {}) };
      access = null; message = undefined; state = 'idle';
      saveGoogle();
      deps.enable(true);
      auto();
    },
    dispose(): void {
      disposed = true;
      clearInterval(every);
      if (timer) clearTimeout(timer);
      if (typeof document !== 'undefined' && document.removeEventListener) document.removeEventListener('visibilitychange', onVisible);
      if (typeof window !== 'undefined' && window.removeEventListener) window.removeEventListener('online', auto);
    },
  };
}
