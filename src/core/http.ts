import type { HttpRequest, HttpResponse, Platform } from './types';
import { CoreError, abortError, hostOf } from './util';

export type Http = (r: HttpRequest, service: string, hint?: string) => Promise<HttpResponse>;

/** Wraps platform.http: enforces the timeout and abort, turns failures into Russian messages.
 *  Only host:port ever appears in a message, because URLs may hold API keys. */
export function createHttp(platform: Platform): Http {
  return (r, service, hint) => new Promise<HttpResponse>((resolve, reject) => {
    const signal = r.signal;
    if (signal && signal.aborted) { reject(abortError()); return; }
    const timeoutMs = r.timeoutMs || 15000;
    const host = hostOf(r.url);
    let done = false;
    const finish = (fn: () => void) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onAbort);
      fn();
    };
    const tail = hint ? '. ' + hint : '';
    const timedOut = () => new CoreError(`${service} не ответил вовремя (${host})${tail}`, 'timeout');
    const onAbort = () => finish(() => reject(abortError()));
    const timer = setTimeout(() => finish(() => reject(timedOut())), timeoutMs + 300);
    if (signal) signal.addEventListener('abort', onAbort);
    let p: Promise<HttpResponse>;
    try { p = platform.http({ ...r, timeoutMs }); } catch (e) { p = Promise.reject(e); }
    p.then(
      (res) => finish(() => resolve(res)),
      (e) => finish(() => reject(/time?d?\s*-?out|TimeoutError/i.test(String(e && (e.name + ' ' + e.message)))
        ? timedOut() : new CoreError(`Нет связи: ${service} недоступен по адресу ${host}${tail}`, 'network'))),
    );
  });
}

export function parseJson(res: HttpResponse, service: string): any {
  try { return JSON.parse(res.text.replace(/^\uFEFF/, '')); } catch {
    throw new CoreError(`${service} прислал непонятный ответ. Проверьте адрес: возможно, там другой сервис`, 'format');
  }
}
export function header(res: HttpResponse, name: string): string {
  const n = name.toLowerCase();
  const h = res.headers || {};
  for (const k of Object.keys(h)) if (k.toLowerCase() === n) return String(h[k]);
  return '';
}
export const isOk = (res: HttpResponse) => res.status >= 200 && res.status < 300;
