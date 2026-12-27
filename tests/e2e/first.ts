import { FAKE, called, reset, st } from './mocks.ts';
import { MAC, openMac, sleep } from './env.ts';
import { must, assert, check, eq, journey, shot, until } from './runner.ts';
import { btn, clean, dlg, field, has, ls, nav, scr, text } from './ui.ts';

export async function first() {
  await journey('1. First run, discovery, catalogue without and with a TMDB key (Mac)', async () => {
    reset(); const d = await openMac('first'), p = d.page;
    await must('setup wizard opens and scans the home network by itself', async () => { await has(scr(p), 'Подключим TorrServer'); await has(scr(p), 'Ищем в домашней сети'); });
    await check('TorrServer on another machine is found while hosts that do not exist stay silent', async () => { await scr(p).locator('.found', { hasText: '192.168.77.10:8090' }).waitFor({ timeout: 45000 }); }, d);
    await check('other web servers on the same ports are not offered', async () => assert(!(await text(scr(p))).includes('192.168.77.40'), 'router was offered'));
    await shot(d, 'mac-first-run');
    await check('one press connects it, test names the version', async () => { await btn(scr(p).locator('.found'), 'Подключить').click(); await has(scr(p), 'В списке'); await btn(scr(p), 'Проверить').click(); await has(scr(p), 'TorrServer MatriX.137'); }, d);
    await must('wizard can be finished', async () => { await btn(scr(p), 'Дальше').click(); await btn(scr(p), 'Пропустить').click(); await has(scr(p), 'TorrServer подключён'); await btn(scr(p), 'На главную').click(); await has(scr(p), 'Популярные фильмы'); }, d);
    await check('without a key the catalogue is English and a tip explains why', async () => { await has(scr(p), 'Northern Beacon'); await has(scr(p), 'Каталог сейчас на английском'); eq(called('tmdb', /./).length, 0, 'TMDB calls'); });
    await check('a person without a key: explanation, not an error', async () => { await scr(p).locator('.poster', { hasText: 'Northern Beacon' }).first().click(); await scr(p).locator('.person', { hasText: 'Mark Vetrov' }).click(); await has(dlg(p), 'Фильмография появится с ключом TMDB'); await p.keyboard.press('Escape'); await p.keyboard.press('Escape'); }, d);
    await check('settings search finds Jackett, Prowlarr and all three qBittorrents, one of them on port 8091', async () => {
      await nav(p, 'settings'); await btn(scr(p), 'Найти в сети').click(); const t = Date.now();
      for (const a of ['192.168.77.10:8080', '192.168.77.30:8080', '192.168.77.20:9117', '192.168.77.20:9696', '192.168.77.40:8091']) await scr(p).locator('.found', { hasText: a }).waitFor({ timeout: 90000 });
      console.log('    all found after ' + (Date.now() - t) + ' ms'); await btn(scr(p), 'Искать ещё раз').waitFor({ timeout: 90000 }); console.log('    whole scan ' + (Date.now() - t) + ' ms');
      assert(!/192\.168\.77\.40:80[89]0/.test(await text(scr(p))), 'router was offered');
    }, d);
    await check('the app stays usable while the scan is running', async () => { await btn(scr(p), 'Искать ещё раз').click(); await sleep(1500); const t = Date.now(); await nav(p, 'search'); await scr(p).locator('input').fill('Quiet'); await has(scr(p), 'Quiet Harbor', 20000); const ms = Date.now() - t; assert(ms < 4000, 'search took ' + ms + ' ms during a scan'); }, d);
    await check('wrong TMDB key: clear message', async () => { await nav(p, 'settings'); await scr(p).getByRole('tab', { name: 'Каталог' }).click(); await field(p, 'tmdb', 'wrong-key'); await nav(p, 'home'); await has(scr(p), 'TMDB не принял ключ'); }, d);
    await check('right key: Russian catalogue at once', async () => { await nav(p, 'settings'); await scr(p).getByRole('tab', { name: 'Каталог' }).click(); await field(p, 'tmdb', FAKE.tmdb); await nav(p, 'home'); await has(scr(p), 'Популярно сегодня'); await has(scr(p), 'Популярно за неделю'); await has(scr(p), 'Популярные новинки месяца'); await has(scr(p), 'Северный маяк'); }, d);
    await sleep(900); await shot(d, 'mac-home');
    await check('settings survive a reload', async () => { await sleep(600); await p.reload(); await has(scr(p), 'Популярно сегодня'); eq((await ls(p, 'hb.settings')).tmdbKey.v, FAKE.tmdb); });
    await check('nothing was executed or thrown', () => clean(d));
    await d.ctx.close(); void MAC; void st; void until;
  });
}
