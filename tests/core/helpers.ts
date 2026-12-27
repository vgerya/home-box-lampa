import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach } from 'vitest';
import { createCore } from '../../src/core';
import type { Core, HttpRequest, HttpResponse, Platform, Settings } from '../../src/core/types';

export interface Req { method: string; path: string; query: URLSearchParams; headers: http.IncomingHttpHeaders; body: string; json: any; form: URLSearchParams }
export type Reply = { status?: number; json?: unknown; text?: string; headers?: Record<string, string | string[]>; delay?: number };
export interface Mock { url: string; host: string; log: Req[]; hits(path: string): Req[] }

const cleanup: (() => void)[] = [];
afterEach(() => { cleanup.splice(0).forEach((f) => f()); });

export function serve(handler: (r: Req) => Reply | void): Promise<Mock> {
  const log: Req[] = [];
  const srv = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; }).on('end', () => {
      const u = new URL(req.url!, 'http://x');
      let json: any; try { json = JSON.parse(body); } catch { /* not JSON */ }
      const r: Req = { method: req.method!, path: u.pathname, query: u.searchParams, headers: req.headers, body, json, form: new URLSearchParams(body) };
      log.push(r);
      const a = handler(r) || { status: 404, text: 'not found' };
      setTimeout(() => { res.writeHead(a.status || 200, a.headers || {}); res.end(a.json !== undefined ? JSON.stringify(a.json) : a.text || ''); }, a.delay || 0);
    });
  });
  return new Promise((resolve) => srv.listen(0, '127.0.0.1', () => {
    const host = '127.0.0.1:' + (srv.address() as AddressInfo).port;
    cleanup.push(() => { srv.closeAllConnections(); srv.close(); });
    resolve({ url: 'http://' + host, host, log, hits: (p) => log.filter((x) => x.path === p) });
  }));
}

class MemStorage {
  m = new Map<string, string>();
  getItem(k: string) { return this.m.has(k) ? this.m.get(k)! : null; }
  setItem(k: string, v: string) { this.m.set(k, v); }
  removeItem(k: string) { this.m.delete(k); }
}
export type Mem = MemStorage;
export const memory = () => new MemStorage();

/** Real HTTP over sockets. `hosts` sends requests for a public or LAN host to a local mock; anything else is refused. */
export function platform(hosts: Record<string, Mock> = {}, extra: Partial<Platform> = {}): Platform {
  return {
    id: 'web', deviceName: 'Тест',
    http: (r: HttpRequest) => new Promise<HttpResponse>((resolve, reject) => {
      const u = new URL(r.url);
      const to = hosts[u.host] ? hosts[u.host].host : u.host;
      if (!/^127\.0\.0\.1:/.test(to)) { reject(new Error('network: ' + r.url)); return; }
      const req = http.request('http://' + to + u.pathname + u.search, { method: r.method || 'GET', headers: { ...r.headers } }, (res) => {
        let text = ''; res.setEncoding('utf8');
        res.on('data', (c) => { text += c; }).on('end', () => {
          const headers: Record<string, string> = {};
          Object.entries(res.headers).forEach(([k, v]) => { headers[k] = Array.isArray(v) ? v.join(', ') : String(v); });
          resolve({ status: res.statusCode!, headers, text, finalUrl: r.url });
        });
      });
      req.on('error', () => reject(new Error('network: ' + r.url)));
      req.setTimeout(r.timeoutMs || 5000, () => { req.destroy(); reject(new Error('timeout ' + r.url)); });
      if (r.signal) r.signal.addEventListener('abort', () => req.destroy());
      req.end(r.body);
    }),
    localIps: async () => [], players: async () => [{ id: 'internal', name: 'Встроенный' }],
    play: async (_i, index) => ({ position: 0, duration: 0, ended: false, index }),
    openExternal: () => undefined, onBack: () => undefined, exit: () => undefined, ...extra,
  };
}
export function core(p: Platform, s: Partial<Settings> = {}, storage: Mem = memory()): Core {
  (globalThis as any).localStorage = storage;
  const c = createCore(p);
  delete (globalThis as any).localStorage;
  cleanup.push(() => c.dispose!());
  if (Object.keys(s).length) c.settings.set(s);
  return c;
}
export const matrix = { type: 'movie' as const, id: 'tmdb:603', title: 'Матрица', originalTitle: 'The Matrix', year: 1999, imdbId: 'tt0133093' };
export const fargo = { type: 'tv' as const, id: 'tmdb:60622', title: 'Фарго', originalTitle: 'Fargo', year: 2014, imdbId: 'tt2802850' };
export const H = (c: string) => c.repeat(40);
export const message = (p: Promise<unknown>) => p.then(() => 'нет ошибки', (e) => String(e.message));
