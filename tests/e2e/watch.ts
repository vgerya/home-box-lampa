import type { Page } from 'playwright-core';
import { called, reset, st } from './mocks.ts';
import { MAC, openMac, sleep } from './env.ts';
import { assert, check, eq, journey, must, shot, until } from './runner.ts';
import { btn, clean, dlg, full, has, ls, nav, openTitle, player, playing, scr } from './ui.ts';

export const entries = async (p: Page) => { const l = await ls(p, 'hb.library'); return Object.values<any>((l && l.history) || {}).filter((x) => x.e).map((x) => x.e); };
export const row = (p: Page, s: string | RegExp) => scr(p).locator('.tr', { hasText: s }).first();
/** "Осталось 5 мин · закончится в 23:15" -> minutes left and the clock time */
const ends = async (p: Page) => { const s = (await player(p))!.times, m = /Осталось (?:(?:(\d+) ч ?)?(?:(\d+) мин)?|меньше минуты) · закончится в (\d\d):(\d\d)/.exec(s); assert(m, 'no remaining/end time in: ' + s); return { left: (+m[1] || 0) * 60 + (+m[2] || 0), at: +m[3] * 60 + +m[4], raw: s }; };
const wantEnd = (p: Page, speed = 1) => p.evaluate((sp) => { const v = document.querySelector('.hbp video') as HTMLVideoElement, d = new Date(Date.now() + (v.duration - v.currentTime) / sp * 1000); return d.getHours() * 60 + d.getMinutes(); }, speed);
const near = (a: number, b: number) => { const d = Math.abs(a - b); return d <= 1 || d >= 1439; };
export const setTime = (p: Page, t: number) => p.evaluate((x) => { (document.querySelector('.hbp video') as HTMLVideoElement).currentTime = x; }, t);
export const wake = (p: Page) => p.mouse.move(300 + Math.random() * 60, 300 + Math.random() * 60);
export const closePlayer = async (p: Page) => { await p.keyboard.press('Escape'); await until(async () => !(await player(p)), 'player closed'); };
/** Esc until a root screen is on top. */
export const goRoot = async (p: Page, name: string) => { for (let i = 0; i < 8 && !(await p.locator(`[data-k="nav${name}"]`).count()); i++) { await p.keyboard.press('Escape'); await sleep(260); } await nav(p, name); };
export const startFilm = async (p: Page, release: string | RegExp = 'LostFilm') => { await openTitle(p, 'Северный маяк', 'Северный маяк'); await scr(p).locator('[data-k="torr"],[data-k="watch"]').last().click(); await btn(row(p, release), 'Смотреть').click(); return playing(p); };

export async function film() {
  await journey('2. Film: home, card, torrents, watching, resume (Mac)', async () => {
    reset(); const d = await openMac('film', { storage: full() }), p = d.page;
    await must('home shows day, week and month rows', async () => { for (const t of ['Популярно сегодня', 'Популярно за неделю', 'Популярные новинки месяца']) await has(scr(p), t); });
    await openTitle(p, 'Северный маяк', 'Северный маяк');
    await check('card: Russian text, both ratings, director, age, other parts, similar, trailer', async () => { for (const t of ['IMDb', 'TMDB', '8,1', 'Арина Полевая', '16+', '1 ч 58 мин', 'Другие части', 'Похожие', 'Трейлер', 'Марк Ветров']) await has(scr(p), t); });
    await sleep(700); await shot(d, 'mac-title');
    await check('trailer opens in a window and closes', async () => { await btn(scr(p), 'Трейлер').click(); eq(await dlg(p).locator('iframe').getAttribute('src'), 'https://www.youtube-nocookie.com/embed/mockTRAILru?autoplay=1&rel=0'); await p.frameLocator('iframe').getByText('mock trailer').waitFor(); await btn(dlg(p), 'Закрыть').click(); await until(async () => !(await p.locator('iframe').count()), 'closed'); }, d);
    await btn(scr(p), 'Смотреть').click();
    await must('torrents: Jackett and Internet Archive together', async () => { await has(scr(p), '4K'); await has(scr(p), 'Internet Archive'); eq(await scr(p).locator('.tr').count(), 6, 'rows'); }, d);
    await check('most seeded first; quality, voices, size, tracker are shown', async () => { const t = await scr(p).locator('.tr').first().innerText(); for (const x of ['1080p', 'WEB-DL', 'LostFilm', 'Дубляж', '8,4 ГБ', '210', 'Трекер А']) assert(t.includes(x), x + ' missing in ' + t); });
    await check('a tracker that failed inside Jackett is named', async () => { await has(scr(p), 'Не ответили: Jackett: Tracker C'); });
    await check('quality and voice filters', async () => {
      const pick = async (k: string, o: string) => { await scr(p).locator(`[data-k="pick${k}"]`).click(); await dlg(p).getByRole('option', { name: o, exact: true }).click(); };
      await pick('Качество', '4K'); eq(await scr(p).locator('.tr').count(), 2, '4K rows'); await pick('Качество', 'Любое');
      await pick('Озвучка', 'HDRezka'); eq(await scr(p).locator('.tr').count(), 1, 'HDRezka rows'); await pick('Озвучка', 'Любая');
    }, d);
    await shot(d, 'mac-torrents');
    await must('Watch: TorrServer collects files, buffers, video plays in the built-in player', async () => { await btn(row(p, 'LostFilm'), 'Смотреть').click(); await dlg(p).getByText(/Буфер|Готовим/).first().waitFor(); const s = await playing(p); eq(s.t1, 'Северный маяк'); eq(Math.round(s.dur), 400); }, d);
    await check('remaining and end time are right at the start', async () => { await wake(p); await sleep(600); const e = await ends(p); eq(e.left, 7, e.raw); assert(near(e.at, await wantEnd(p)), e.raw); }, d);
    await check('chapters of the file: names, marks, hostile name as plain text', async () => { await p.locator('.hbp .bar.chap').waitFor({ state: 'attached' }); await wake(p); eq(await p.locator('.hbp .tks u').count(), 3, 'marks'); await p.locator('.hbp').getByRole('button', { name: 'Части' }).click(); const t = await p.locator('.hbp .menu').innerText(); for (const x of ['Главы', 'Пролог', '3:35', 'Маяк', '<img src=x']) assert(t.includes(x), x + ' missing in ' + t); }, d);
    await check('choosing a chapter jumps to it; Shift+arrow goes to the next one', async () => { await p.locator('.hbp .menu').getByRole('button', { name: /Маяк/ }).click(); await until(async () => Math.abs((await player(p))!.time - 215) < 4, 'at 215'); await p.keyboard.press('Shift+ArrowRight'); await until(async () => Math.abs((await player(p))!.time - 340) < 4, 'at 340'); }, d);
    await check('end time follows a seek', async () => { await sleep(700); await wake(p); await sleep(600); const e = await ends(p); assert(e.left <= 1, e.raw); assert(near(e.at, await wantEnd(p)), e.raw); }, d);
    await check('digit 5 jumps to the middle, arrows add up', async () => { await p.keyboard.press('5'); await until(async () => Math.abs((await player(p))!.time - 200) < 3, 'at 200'); for (let i = 0; i < 3; i++) { await p.keyboard.press('ArrowRight'); await sleep(60); } await until(async () => Math.abs((await player(p))!.time - 230) < 5, 'at 230'); }, d);
    await check('a held arrow speeds up and seeks once', async () => {
      await sleep(500); await p.evaluate(() => { (window as any).__sk = 0; document.querySelector('.hbp video')!.addEventListener('seeking', () => { (window as any).__sk++; }); });
      const t0 = (await player(p))!.time; for (let i = 0; i < 16; i++) { await p.keyboard.down('ArrowLeft'); await sleep(80); } await p.keyboard.up('ArrowLeft'); await sleep(900);
      const moved = t0 - (await player(p))!.time; assert(moved > 25, 'moved only ' + moved); eq(await p.evaluate(() => (window as any).__sk), 1, 'seeks');
    }, d);
    await check('speed 2x halves the remaining time', async () => { const sp = async (n: string) => { await wake(p); await p.locator('.hbp').getByRole('button', { name: 'Скорость' }).click(); await p.locator('.hbp .menu').getByRole('button', { name: n }).click(); }; await setTime(p, 40); await sleep(400); await sp('2×'); await sleep(700); await wake(p); const e = await ends(p); eq(e.left, 3, e.raw); assert(near(e.at, await wantEnd(p, 2)), e.raw); await sp('Обычная'); }, d);
    await wake(p); await sleep(300); await shot(d, 'mac-player');
    await check('position is saved when the player closes', async () => { await setTime(p, 150); await sleep(700); await closePlayer(p); await sleep(600); const e = (await entries(p))[0]; assert(Math.abs(e.position - 150) < 5 && Math.round(e.duration) === 400, JSON.stringify(e)); assert(e.link.startsWith('magnet:') && e.hash.length === 40, 'link kept'); }, d);
    await check('home: "Continue watching" with the right time', async () => { await goRoot(p, 'home'); await has(scr(p), 'Продолжить просмотр'); await has(scr(p), 'ещё 4 мин'); }, d);
    await check('after a restart it resumes at the same second, even if TorrServer forgot the torrent', async () => { st.torr.list.clear(); await p.reload(); await scr(p).locator('.wide', { hasText: 'Северный маяк' }).click(); const s = await playing(p); assert(Math.abs(s.time - 150) < 8, 'started at ' + s.time); await closePlayer(p); }, d);
    await check('a film watched to its end leaves "Continue watching" and is marked in TorrServer', async () => { await scr(p).locator('.wide', { hasText: 'Северный маяк' }).click(); await playing(p); await setTime(p, 398); await until(async () => !(await player(p)), 'player closes at the end', 15000); await until(async () => !(await scr(p).locator('.wide').count()), 'gone from the row'); eq(st.torr.viewed.length, 1, 'viewed'); }, d);
    await check('Internet Archive film plays directly, without TorrServer', async () => { const n = st.torr.streams.length; await startFilm(p, 'Internet Archive'); eq(st.torr.streams.length, n); eq(await p.evaluate(() => (document.querySelector('.hbp video') as HTMLVideoElement).currentSrc), 'https://archive.org/download/northern-beacon-mock/film.mp4'); await closePlayer(p); }, d);
    await check('nothing was executed or thrown', () => clean(d)); await d.ctx.close();
  });
}

export async function midnight() {
  await journey('3. End time across midnight, equal parts without chapters (Mac)', async () => {
    reset(); st.chapters = false; const d = await openMac('midnight', { storage: full(), go: false }), p = d.page;
    await d.ctx.addInitScript(() => { const w = window as any, R = Date, n = new R(); w.__off = new R(n.getFullYear(), n.getMonth(), n.getDate(), 23, 57, 0).getTime() - n.getTime(); class F extends R { constructor(...a: any[]) { if (a.length) super(...(a as [any])); else super(R.now() + w.__off); } static now() { return R.now() + w.__off; } } w.Date = F; });
    await p.goto(MAC); await startFilm(p); await wake(p); await sleep(600);
    await check('at 23:57 a film of 6:40 ends at 00:03', async () => { const e = await ends(p); assert(e.at === 3 || e.at === 4, e.raw); }, d);
    await check('while paused the end time moves on with the clock', async () => { await p.keyboard.press('Space'); await p.evaluate(() => { (window as any).__off += 600000; }); await sleep(700); await wake(p); await sleep(700); const e = await ends(p); assert(e.at >= 13 && e.at <= 14, e.raw); eq((await player(p))!.paused, true); }, d);
    await check('no chapters: ten equal parts', async () => { await wake(p); await p.locator('.hbp').getByRole('button', { name: 'Части' }).click(); const t = await p.locator('.hbp .menu').innerText(); assert(/0:40\s+Часть 2 из 10/.test(t) && /6:00\s+Часть 10 из 10/.test(t), t); await p.keyboard.press('Escape'); }, d);
    await check('nothing was thrown', () => clean(d)); await d.ctx.close();
  });
}

export async function series() {
  await journey('4. Series: seasons, voices, episodes, next episode (Mac)', async () => {
    reset(); const d = await openMac('series', { storage: full() }), p = d.page; await openTitle(p, 'Тихая гавань', 'Тихая гавань');
    await check('card: seasons, episodes, a future episode has a date', async () => { for (const t of ['Сезон 1', 'Сезон 3', 'Спецвыпуски', '1. Глава 1', 'Создатели']) await has(scr(p), t); await scr(p).getByRole('tab', { name: 'Сезон 3' }).click(); await has(scr(p), 'Выйдет'); await scr(p).getByRole('tab', { name: 'Сезон 1' }).click(); await has(scr(p), 'Серии, 8'); }, d);
    await sleep(500); await shot(d, 'mac-series');
    await scr(p).locator('.ep', { hasText: '2. Глава 2' }).click();
    await must('torrent list says season, number of episodes, quality and voice', async () => { const r = scr(p).locator('.tr').first(); await r.waitFor(); const t = await r.innerText(); for (const x of ['Сезон 1 · серии 1–8 из 8', 'LostFilm', '1080p', '22,0 ГБ']) assert(t.includes(x), x + ' missing in ' + t); await has(scr(p), 'Кубик в Кубе'); await has(scr(p), 'Сезоны 1–2'); }, d);
    await check('season filter: season 2 is partly released', async () => { const pick = async (n: string) => { await scr(p).locator('[data-k="pickСезон"]').click(); await dlg(p).getByRole('option', { name: n, exact: true }).click(); }; await pick('2'); await has(scr(p), 'Сезон 2 · серии 1–4 из 6'); await has(scr(p), 'Сезон 2 · серия 5'); await pick('1'); await has(scr(p), 'Кубик в Кубе'); }, d);
    await shot(d, 'mac-torrents-series');
    await must('files: episodes by number, sample and text files hidden', async () => { await btn(row(p, 'LostFilm'), 'Смотреть').click(); await has(scr(p), 'Серия 8'); eq(await scr(p).locator('.frow').count(), 8); await scr(p).locator('.frow', { hasText: 'Серия 2' }).click(); eq((await playing(p)).t2, 'Сезон 1, серия 2'); }, d);
    await check('at the end of an episode the next one starts by itself', async () => { await setTime(p, 382); await wake(p); await p.locator('.hbp .next.on').waitFor(); await setTime(p, 398.5); await until(async () => { const s = await player(p); return s && s.t2 === 'Сезон 1, серия 3' && s.time > 0.5 && s.time < 60; }, 'episode 3', 20000); await setTime(p, 100); await sleep(700); await closePlayer(p); }, d);
    await check('history: 2 is watched, 3 stopped at 100 s', async () => { await sleep(600); const e = await entries(p), x = (n: number) => e.filter((h) => h.episode === n)[0]; assert(x(2).position / x(2).duration > 0.95, 'ep 2 ' + JSON.stringify(x(2))); assert(Math.abs(x(3).position - 100) < 5, 'ep 3 ' + JSON.stringify(x(3))); });
    await check('file list shows it: watched, position', async () => { await has(scr(p).locator('.frow', { hasText: 'Серия 2' }), 'Просмотрено'); await has(scr(p).locator('.frow', { hasText: 'Серия 3' }), /с 1:4\d/); }, d);
    await check('card offers to continue 1x3; after 3 it offers 1x4', async () => {
      for (let i = 0; i < 3 && !(await scr(p).locator('.d-name').count()); i++) { await p.keyboard.press('Escape'); await sleep(260); }
      await btn(scr(p), 'Продолжить 1×3').click(); const s = await playing(p); assert(Math.abs(s.time - 100) < 8, 'at ' + s.time); await setTime(p, 374); await sleep(800); await closePlayer(p); await has(scr(p), /1×4/);
    }, d);
    await check('home offers the next episode', async () => { await goRoot(p, 'home'); await has(scr(p), 'Сезон 1, серия 4'); }, d);
    await check('nothing was thrown', () => clean(d)); await d.ctx.close();
  });
}

export async function downloads() {
  for (const [ver, q, url] of [['4.6', st.qb4, 'http://192.168.77.10:8080'], ['5.1', st.qb5, 'http://192.168.77.30:8080']] as [string, typeof st.qb4, string][]) {
    await journey(`5. Downloads with qBittorrent ${ver} (Mac)`, async () => {
      reset(); const d = await openMac('dl' + ver, { storage: full({ qbitUrl: url }) }), p = d.page; await openTitle(p, 'Северный маяк', 'Северный маяк'); await btn(scr(p), 'Скачать').click();
      await must('one press sends a magnet', async () => { await btn(row(p, 'LostFilm'), 'Скачать').click(); await has(row(p, 'LostFilm'), 'Добавлено'); eq(q.list.size, 1); eq([...q.list.values()][0].category, 'homebox'); }, d);
      await check('a .torrent link works too', async () => { await btn(row(p, 'UHD'), 'Скачать').click(); await until(() => q.list.size === 2, 'second download'); }, d);
      await goRoot(p, 'downloads');
      await must('list: title, progress, speed, time left', async () => { for (const t of ['Северный маяк', 'Качается 10 %', '5,9 МБ/с', 'ещё 12 мин', 'сидов 12']) await has(scr(p), t); eq(await scr(p).locator('.dl').count(), 2); }, d);
      await shot(d, 'mac-downloads'); const dl = scr(p).locator('.dl', { hasText: 'LostFilm' });
      await check('pause and resume', async () => { await btn(dl, 'Поставить на паузу').click(); await has(dl, 'На паузе'); assert([...q.list.values()].some((x) => !x.run), 'paused in qBittorrent'); await btn(dl, 'Продолжить загрузку').click(); await has(dl, 'Качается'); }, d);
      await check('watch a download through TorrServer', async () => { await btn(dl, 'Смотреть').click(); await playing(p); await closePlayer(p); await goRoot(p, 'downloads'); }, d);
      await check('the .torrent download got its card as well', async () => { await has(scr(p).locator('.dl', { hasText: 'UHD' }), 'Северный маяк'); }, d);
      await check('delete keeping the files, then with files', async () => { await btn(dl, 'Удалить').click(); await btn(dlg(p), 'Убрать из списка, файлы оставить').click(); await until(() => q.list.size === 1, 'one left'); eq(q.deletedFiles, 'false'); await until(async () => (await scr(p).locator('.dl').count()) === 1, 'row gone'); await btn(scr(p).locator('.dl').first(), 'Удалить').click(); await dlg(p).getByRole('button', { name: /вместе с файлами/ }).click(); await until(() => q.list.size === 0, 'empty'); eq(q.deletedFiles, 'true'); await has(scr(p), 'Загрузок пока нет'); }, d);
      await check('TorrServer tab: list and remove', async () => { await scr(p).getByRole('tab', { name: 'Торренты в TorrServer' }).click(); await has(scr(p), 'Северный маяк'); await btn(scr(p).locator('.dl').first(), 'Удалить').click(); await btn(dlg(p), 'Убрать').click(); await has(scr(p), 'В TorrServer пусто'); }, d);
      await check('maximum speed takes the limits off', async () => { await goRoot(p, 'settings'); await btn(scr(p), 'Ускорить qBittorrent').click(); await has(scr(p), 'ограничения скорости сняты'); eq([q.prefs.dl_limit, q.prefs.up_limit, q.prefs.max_connec], [0, 0, 500]); await btn(scr(p), 'Ускорить TorrServer').click(); await btn(dlg(p), 'Ускорить').click(); await has(scr(p), 'кэш 256 МБ'); }, d);
      await check('nothing was executed or thrown', () => clean(d)); await d.ctx.close();
    });
  }
}

export async function catalogue() {
  await journey('6. People, search, catalogue, lists, channels, hostile text (Mac)', async () => {
    reset(); st.m3uCount = 40; const d = await openMac('cat', { storage: full() }), p = d.page; await openTitle(p, 'Северный маяк', 'Северный маяк');
    const back = async () => { await p.keyboard.press('Escape'); await sleep(260); };
    await check('director: films directed and roles; from there to another film', async () => { await scr(p).locator('.person', { hasText: 'Арина Полевая' }).first().click(); for (const t of ['Режиссёр, 12', 'Роли, 1', 'Вымышленная биография', '12 апреля 1980']) await has(scr(p), t); await sleep(500); await shot(d, 'mac-person'); await scr(p).locator('.poster').nth(3).click(); await scr(p).locator('.d-name').waitFor(); await back(); await back(); }, d);
    await check('actor: 50 titles', async () => { await scr(p).locator('.person', { hasText: 'Марк Ветров' }).click(); await has(scr(p), '50 работ'); await sleep(200); await back(); }, d);
    await check('other parts exclude the film itself; similar opens', async () => { const s = scr(p).locator('section[aria-label="Другие части"]'); await has(s, 'Возвращение'); await has(s, 'Начало'); eq(await s.locator('.poster').count(), 2); await scr(p).locator('section[aria-label="Похожие"] .poster').first().click(); await sleep(400); await back(); }, d);
    await check('favourites and watch later: buttons, lists, survive a reload', async () => { await btn(scr(p), 'В избранное').click(); await btn(scr(p), 'Посмотреть позже').click(); await sleep(600); await p.reload(); await nav(p, 'my'); await has(scr(p), 'Избранное, 1'); await has(scr(p), 'Позже, 1'); await has(scr(p), 'Северный маяк'); }, d);
    await check('search finds films, series and people, in Russian and English', async () => { await nav(p, 'search'); const i = scr(p).locator('input'); await i.fill('Марк'); await has(scr(p), 'Марк Ветров'); await i.fill('Quiet Harbor'); await has(scr(p), 'Тихая гавань'); await i.fill('йцукенгг'); await has(scr(p), 'Ничего не нашлось'); }, d);
    await check('catalogue: genre, endless list, series', async () => { await nav(p, 'catalog'); await scr(p).locator('.poster').first().waitFor(); await btn(scr(p), /^Жанр/).click(); await dlg(p).getByRole('option', { name: 'Драма' }).click(); await scr(p).locator('.poster').first().waitFor(); const n = () => called('tmdb', /discover\/movie/).filter((l) => /with_genres=18/.test(l.url) && /page=3/.test(l.url)).length; for (let i = 0; i < 20 && !n(); i++) { await scr(p).evaluate((e) => { e.scrollTop = e.scrollHeight; }); await sleep(250); } assert(n(), 'page 3 was never asked'); await scr(p).getByRole('tab', { name: 'Сериалы' }).click(); await has(scr(p), 'сериал'); }, d);
    await check('own playlist: groups, a live channel plays (HLS), no end time', async () => { await nav(p, 'channels'); await has(scr(p), '43 канала'); await btn(scr(p), /^Группа/).click(); await dlg(p).getByRole('option', { name: /Новости, мир/ }).click(); eq(await scr(p).locator('.ch').count(), 1); await shot(d, 'mac-channels'); await scr(p).locator('.ch').click(); await playing(p, 25000); await wake(p); await sleep(600); const s = (await player(p))!; assert(s.times.includes('Прямой эфир') && !/Осталось|закончится/.test(s.text), s.text); await closePlayer(p); }, d);
    await check('dead channel: clear message, a way out', async () => { await btn(scr(p), /^Группа/).click(); await dlg(p).getByRole('option').first().click(); await scr(p).locator('.ch', { hasText: '<img' }).click(); await until(async () => /Канал не отвечает/.test((await player(p))!.err), 'message', 20000); await p.locator('.hbp .err').getByRole('button', { name: 'Закрыть' }).click(); await until(async () => !(await player(p)), 'closed'); }, d);
    await check('hostile title, tagline, name, tracker, playlist are shown as text', async () => { await openTitle(p, '<img', '<img'); await btn(scr(p), 'Описание полностью').click(); await has(dlg(p), '<script>'); await back(); await scr(p).locator('.person', { hasText: '<img' }).click(); await has(scr(p), '<script>'); await sleep(300); await clean(d); }, d);
    await d.ctx.close();
  });
}
