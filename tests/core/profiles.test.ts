import { describe, expect, it } from 'vitest';
import { createLibrary } from '../../src/core/library';
import { cleanDoc, emptyDoc, mergeDocs } from '../../src/core/merge';
import { createStore } from '../../src/core/store';
import type { Card } from '../../src/core/types';

const card = (id: string): Card => ({ type: 'movie', id: 'tmdb:' + id, title: 'Фильм ' + id });
const lib = () => createLibrary(createStore(0), () => undefined);

describe('profiles', () => {
  it('keeps favourites and history apart per profile', () => {
    const l = lib();
    l.api.toggle('favorite', card('1'));
    l.api.saveProgress({ card: card('1'), position: 60, duration: 600 });
    const kid = l.profiles.add('Дети');
    expect(l.profiles.list().map((p) => p.name)).toEqual(['Я', 'Дети']);
    l.profiles.use(kid.id);
    expect(l.profiles.current().id).toBe(kid.id);
    expect(l.api.lists('favorite')).toEqual([]);
    expect(l.api.history()).toEqual([]);
    l.api.toggle('favorite', card('2'));
    l.profiles.use('main');
    expect(l.api.lists('favorite').map((c) => c.id)).toEqual(['tmdb:1']);
    expect(l.api.history().length).toBe(1);
  });

  it('gives new profiles different colours and a default name', () => {
    const l = lib();
    const a = l.profiles.add(''), b = l.profiles.add('Аня');
    expect(a.name).toBe('Профиль 2');
    expect(new Set([0, a.color, b.color]).size).toBe(3);
  });

  it('syncs profiles and their lists through the shared document', () => {
    const one = lib(), two = lib();
    const p = one.profiles.add('Аня');
    one.profiles.use(p.id);
    one.api.toggle('later', card('5'));
    const merged = mergeDocs(cleanDoc(JSON.parse(JSON.stringify(one.doc()))), two.doc());
    two.applyDoc(merged);
    expect(two.profiles.list().map((x) => x.name)).toEqual(['Я', 'Аня']);
    expect(two.api.lists('later')).toEqual([]); // two still watches as the main profile
    two.profiles.use(p.id);
    expect(two.api.lists('later').map((c) => c.id)).toEqual(['tmdb:5']);
  });

  it('removing a profile drops its data everywhere and falls back to the main profile', () => {
    const one = lib(), two = lib();
    const p = one.profiles.add('Гость');
    one.profiles.use(p.id); one.api.toggle('favorite', card('7'));
    two.applyDoc(mergeDocs(one.doc(), two.doc()));
    two.profiles.use(p.id);
    one.profiles.remove(p.id);
    expect(one.profiles.current().id).toBe('main');
    const m = mergeDocs(two.doc(), one.doc());
    expect(m.p[p.id]).toBeUndefined();
    two.applyDoc(m);
    expect(two.profiles.current().id).toBe('main');
    expect(two.profiles.list().length).toBe(1);
  });

  it('reads documents written by older versions', () => {
    const old = { ...emptyDoc(), lists: { favorite: { 'movie:tmdb:1': { t: 5, card: card('1') } }, later: {} } } as any;
    delete old.profiles; delete old.p;
    const d = cleanDoc(old);
    expect(d.profiles).toEqual({}); expect(d.p).toEqual({});
    expect(Object.keys(d.lists.favorite)).toEqual(['movie:tmdb:1']);
  });
});
