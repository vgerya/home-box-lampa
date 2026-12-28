import { useEffect, useRef, useState } from 'preact/hooks';
import type { Card, Download, HistoryEntry, PlayItem, TorrFile, TorrStatus, TorrentResult } from '../core/types';
import { Btn, Modal } from './components';
import { Lamp } from './icons';
import { ensureFocus, suspend } from './nav';
import { router } from './router';
import { core, dialog, toast } from './store';
import { errText, isAbort, speed, videos, watched } from './util';
import { Failover } from './servers';

export interface Source { link?: string; hash: string; card?: Card; title: string }

export function needTorrserver(): boolean {
  if (core.settings.get().torrserverUrl) return false;
  dialog((close) => (
    <Modal onClose={close} label="TorrServer не подключён">
      <h2>TorrServer не подключён</h2>
      <p>Он принимает торрент и сразу отдаёт видео на экран. Укажите его адрес один раз или найдите в домашней сети.</p>
      <div class="acts"><Btn kind="primary" af icon="wifi" onClick={() => { close(); router.push({ name: 'settings', section: 'connect' }); }}>Подключить</Btn><Btn kind="plain" onClick={close}>Не сейчас</Btn></div>
    </Modal>
  ));
  return true;
}

export function magnetOf(e: { link?: string; hash?: string }): string | undefined { return e.link || (e.hash ? 'magnet:?xt=urn:btih:' + e.hash : undefined); }

/** Plain HTTP video (Internet Archive): playable without TorrServer. */
export const isDirect = (link?: string) => !!link && /^https?:\/\/[^?#]+\.(mp4|m4v|mkv|webm|ogv|avi|mpe?g)([?#]|$)/i.test(link);
export async function playDirect(r: TorrentResult, card?: Card) {
  try {
    const items = await core.torrents.directPlay!(r, card);
    if (!items.length) throw new Error('В этом выпуске нет видео, которое можно открыть напрямую');
    void run(withResume(items), 0, { hash: '', title: r.title, card });
  } catch (e) { toast(errText(e), 'bad'); }
}
/** Files qBittorrent has already saved on this very device. */
export function playLocal(items: PlayItem[], d: Download) { void run(withResume(items), 0, { hash: d.hash, title: d.name, card: d.card }); }
const withResume = (items: PlayItem[]) => items.map((i) => { const p = i.card && i.startAt == null ? core.library.progress(i.card, i.season, i.episode) : undefined; return p && !watched(p) ? { ...i, startAt: p.position } : i; });

let playing = false;
async function run(items: PlayItem[], index: number, src?: Source) {
  if (playing) return;
  playing = true; suspend(true);
  document.documentElement.classList.add('playing');
  let lastSave = 0, lastIdx = index, lastAt = -1;
  const save = (r: { position: number; duration: number; index: number; ended?: boolean }) => {
    const it = items[r.index];
    if (!it || it.live || !it.card || !(r.duration > 0)) return;
    core.library.saveProgress({ card: it.card, season: it.season, episode: it.episode, position: r.ended ? r.duration : r.position, duration: r.duration, hash: it.hash || (src && src.hash) || undefined, fileIndex: it.fileIndex, torrentTitle: src && src.title, link: isDirect(it.url) && !(src && src.hash) ? it.url : src && src.link });
  };
  try {
    const r = await core.platform.play(items, index, {
      player: core.settings.get().player || 'internal',
      // a seek or a playback error reports a new place right away: it is kept even if the device is switched off next
      onProgress: (p) => { if (p.index !== lastIdx || p.ended || Date.now() - lastSave > 8000 || Math.abs(p.position - lastAt) > 15) { lastSave = Date.now(); lastIdx = p.index; lastAt = p.position; save(p); } },
    });
    save(r);
    if (r.error) playError(r.error, items, index, src);
  } catch (e) { playError(errText(e), items, index, src); }
  finally { playing = false; suspend(false); document.documentElement.classList.remove('playing'); requestAnimationFrame(() => ensureFocus()); }
}
function playError(msg: string, items: PlayItem[], index: number, src?: Source) {
  dialog((close) => (
    <Modal onClose={close} label="Не удалось воспроизвести">
      <h2>Не удалось воспроизвести</h2><p>{msg}</p>
      <p class="muted">Чаще всего устройство не поддерживает звук или видео этого файла. Помогает другой торрент или другой плеер.</p>
      <div class="acts"><Btn kind="primary" af icon="refresh" onClick={() => { close(); void run(items, index, src); }}>Повторить</Btn>
        <Btn icon="sliders" onClick={() => { close(); router.push({ name: 'settings', section: 'player' }); }}>Выбрать плеер</Btn><Btn kind="plain" onClick={close}>Закрыть</Btn></div>
    </Modal>
  ));
}

export function playLive(url: string, title: string, poster?: string) { void run([{ url, title, poster, live: true }], 0); }

/** Buffers the start of the file, then opens the player with every video of the torrent as a playlist. */
export function playFile(src: Source, files: TorrFile[], file: TorrFile, fromStart = false) {
  const list = videos(files), all = list.length ? list : [file];
  const items: PlayItem[] = all.map((f) => {
    const p = src.card && !fromStart ? core.library.progress(src.card, f.season, f.episode) : undefined;
    const same = p && (f.episode != null || p.fileIndex == null || p.fileIndex === f.index || p.hash !== src.hash);
    return {
      url: core.torrserver.streamUrl(src.hash, f), title: src.card ? src.card.title : src.title,
      subtitle: f.episode != null ? `Сезон ${f.season || 1}, серия ${f.episode}` : all.length > 1 ? f.name : undefined,
      poster: src.card && (src.card.backdrop || src.card.poster), card: src.card, season: f.season, episode: f.episode, hash: src.hash, fileIndex: f.index,
      startAt: p && same ? (watched(p) ? undefined : p.position) : fromStart ? undefined : f.timecode || undefined,
    };
  });
  let index = 0;
  all.forEach((f, i) => { if (f.index === file.index) index = i; });
  if (items[index].startAt) { void run(items, index, src); return; }
  dialog((close) => <Preload src={src} file={file} close={close} go={() => { close(); void run(items, index, src); }} />);
}
function Preload({ src, file, go, close }: { src: Source; file: TorrFile; go: () => void; close: () => void }) {
  const [s, set] = useState<TorrStatus | null>(null);
  const done = useRef(false);
  const start = () => { if (!done.current) { done.current = true; go(); } };
  useEffect(() => {
    let live = true;
    const fin = () => { if (live) start(); };
    core.torrserver.preload(src.hash, file).then(fin, fin);
    const max = window.setTimeout(fin, 25000);
    const iv = window.setInterval(() => { core.torrserver.status(src.hash).then((x) => { if (live) set(x); }, () => {}); }, 1000);
    return () => { live = false; done.current = true; clearTimeout(max); clearInterval(iv); };
  }, []);
  const v = s && s.preloadSize ? Math.min(1, s.preloaded / s.preloadSize) : 0;
  return (
    <Modal onClose={close} label="Готовим видео" cls="center">
      <Lamp lit={v} cls="big" />
      <h2>{v ? `Буфер ${Math.round(v * 100)} %` : 'Готовим видео'}</h2>
      <p>{s ? `${speed(s.downSpeed)}, пиров ${s.peers}` : 'Подключаемся к участникам'}</p>
      <div class="acts mid"><Btn kind="primary" af icon="play" onClick={start}>Смотреть сейчас</Btn><Btn kind="plain" onClick={close}>Отмена</Btn></div>
    </Modal>
  );
}

/** Re-adds the remembered link to TorrServer and plays from the saved position. */
export function resume(e: HistoryEntry) {
  // Play on top of the title page, so leaving the player lands on the card (cast, description, other torrents), not on Home.
  const cur = router.current() as any;
  if (!(cur && cur.name === 'title' && cur.ref && cur.ref.id === e.card.id && cur.ref.type === e.card.type)) router.push({ name: 'title', ref: { type: e.card.type, id: e.card.id }, card: e.card });
  const link = magnetOf(e);
  if (!link) { router.push({ name: 'torrents', card: e.card, season: e.season, episode: e.episode }); return; }
  if (isDirect(e.link)) { void run([{ url: e.link!, title: e.card.title, subtitle: e.episode != null ? `Сезон ${e.season || 1}, серия ${e.episode}` : undefined, card: e.card, season: e.season, episode: e.episode, poster: e.card.backdrop || e.card.poster, startAt: e.position }], 0, { hash: '', title: e.torrentTitle || e.card.title, card: e.card }); return; }
  if (needTorrserver()) return;
  dialog((close) => <Resuming e={e} link={link} close={close} />);
}
function Resuming({ e, link, close }: { e: HistoryEntry; link: string; close: () => void }) {
  const [s, set] = useState<TorrStatus | null>(null), [err, setErr] = useState('');
  useEffect(() => {
    const ac = new AbortController();
    (async () => {
      const hash = await core.torrserver.add(link, { title: e.torrentTitle || e.card.title, poster: e.card.poster, card: e.card, save: true });
      const st = await core.torrserver.waitFiles(hash, (x) => { if (!ac.signal.aborted) set(x); }, ac.signal);
      if (ac.signal.aborted) return;
      const v = videos(st.files);
      const f = (e.episode != null && v.filter((x) => x.episode === e.episode && (x.season == null || x.season === e.season))[0]) || v.filter((x) => x.index === e.fileIndex)[0] || (v.length === 1 ? v[0] : undefined);
      close();
      if (f) playFile({ hash, link, card: e.card, title: e.torrentTitle || e.card.title }, st.files, f);
      else router.push({ name: 'files', title: e.card.title, hash, link, card: e.card, season: e.season, episode: e.episode });
    })().catch((x) => { if (!isAbort(x) && !ac.signal.aborted) setErr(errText(x)); });
    return () => ac.abort();
  }, []);
  return (
    <Modal onClose={close} label="Продолжаем просмотр" cls="center">
      <Lamp lit={err ? 0 : 0.5} cls={err ? 'big' : 'big breathe'} />
      <h2>{err ? 'Торрент не открылся' : e.card.title}</h2>
      <p>{err || (s ? `Подключаемся: пиров ${s.peers}, ${speed(s.downSpeed)}` : 'Открываем тот же торрент')}</p>
      <div class="acts mid">{err && <Failover onSwitched={() => { close(); resume(e); }} />}{err && <Btn kind="primary" af onClick={() => { close(); router.push({ name: 'torrents', card: e.card, season: e.season, episode: e.episode }); }}>Выбрать другой торрент</Btn>}<Btn kind="plain" onClick={close}>{err ? 'Закрыть' : 'Отмена'}</Btn></div>
    </Modal>
  );
}

export async function sendDownload(link: string, card?: Card): Promise<boolean> {
  const set = !!core.settings.get().qbitUrl;
  try {
    if (!set) throw new Error('');
    await core.downloads.add(link, card); toast('Добавлено в qBittorrent'); return true;
  } catch (e) {
    dialog((close) => (
      <Modal onClose={close} label="Загрузка не добавлена">
        <h2>{set ? 'Загрузка не добавлена' : 'qBittorrent не подключён'}</h2>
        <p>{set ? errText(e) : 'Укажите адрес веб-интерфейса qBittorrent, и торренты будут отправляться туда одной кнопкой.'}</p>
        <div class="acts"><Btn kind="primary" af onClick={() => { close(); router.push({ name: 'settings', section: 'connect' }); }}>Открыть подключения</Btn><Btn kind="plain" onClick={close}>Закрыть</Btn></div>
      </Modal>
    ));
    return false;
  }
}
