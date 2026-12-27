// Dev entry. ?ui=tv|phone|desk  &empty=1 first run  &fail=1 upstream errors  &fast=1 short delays  &down=1 active TorrServer offline  &one=1 single TorrServer
import '../src/ui/polyfills';
import '../src/styles/app.css';
import { mount } from '../src/ui/app';
import { router } from '../src/ui/router';
import { CARDS, createMockCore } from './mock-core';

const q = new URLSearchParams(location.search), layout = (q.get('ui') || undefined) as 'tv' | 'phone' | 'desk' | undefined;
const core = createMockCore({ layout: layout || (innerWidth < 700 ? 'phone' : 'desk'), empty: !!q.get('empty'), fail: !!q.get('fail'), fast: !!q.get('fast'), down: !!q.get('down'), one: !!q.get('one') });
(window as any).mock = { core, router, CARDS };
mount(core, document.getElementById('app')!, { layout });
