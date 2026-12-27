// Dev entry. ?ui=tv|phone|desk  &empty=1 first run  &fail=1 upstream errors  &fast=1 short delays  &down=1 the active TorrServer is down
import '../src/ui/polyfills';
import '../src/styles/app.css';
import { mount } from '../src/ui/app';
import { router } from '../src/ui/router';
import { resume } from '../src/ui/play';
import { CARDS, createMockCore } from './mock-core';
import { mockEngine, mockStreamItem } from './mock-torrserver';
import { runPlayer } from '../src/platform/player/overlay';

const q = new URLSearchParams(location.search), layout = (q.get('ui') || undefined) as 'tv' | 'phone' | 'desk' | undefined;
const core = createMockCore({ layout: layout || (innerWidth < 700 ? 'phone' : 'desk'), empty: !!q.get('empty'), fail: !!q.get('fail'), fast: !!q.get('fast'), down: !!q.get('down') });
/** The built-in player on a fake TorrServer stream with loading statistics: mock.player(true) as on the TV; with a url, on that address. */
const player = (tv: boolean, url?: string) => runPlayer(mockEngine, [url ? { url, title: 'Файл' } : mockStreamItem('Ночной экспресс')], 0, { tv, plane: false, onProgress: () => {}, http: core.platform.http });
(window as any).mock = { core, router, CARDS, resume, player };
mount(core, document.getElementById('app')!, { layout });
