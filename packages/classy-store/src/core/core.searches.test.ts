import {describe, expect, it, mock} from 'bun:test';
import {reactiveSet} from '../collections/index';
import {createClassyStore, snapshot, subscribe} from '../index';
import {registerTrackingProxy} from './core';

// On a list in a store, `includes`, `indexOf` and `lastIndexOf` find an
// element that is part of a store by any of its forms: its raw object, its
// proxy, a snapshot of it, or a tracked read of that snapshot. Any other
// element is found by reference, as in a plain array, and a primitive by the
// native method (decision 6).

type Row = {id: number};

function rowsStore() {
  const raw = {id: 1};
  const other = {id: 2};
  const store = createClassyStore({rows: [] as Row[]});
  store.rows.push(raw, other);
  return {store, raw, other};
}

describe('an object in a store, found by any of its forms', () => {
  it('is found by the object that was pushed, right after the push', () => {
    const row = {id: 3};
    const store = createClassyStore({rows: [] as Row[]});

    store.rows.push(row);

    expect(store.rows.includes(row)).toBe(true);
    expect(store.rows.indexOf(row)).toBe(0);
    expect(store.rows.lastIndexOf(row)).toBe(0);
  });

  it('is found by its proxy, by a snapshot of it, and by an older snapshot of it', () => {
    const {store, other} = rowsStore();
    const older = snapshot(store).rows[1];
    store.rows[1].id = 20;
    const newer = snapshot(store).rows[1];

    expect(store.rows.indexOf(store.rows[1])).toBe(1);
    expect(store.rows.indexOf(newer)).toBe(1);
    expect(store.rows.indexOf(older)).toBe(1);
    expect(store.rows.lastIndexOf(older)).toBe(1);
    expect(store.rows.includes(newer)).toBe(true);
    expect(store.rows.indexOf(other)).toBe(1);
  });

  it('is found by a tracked read of a snapshot of it', () => {
    const {store} = rowsStore();
    const snap = snapshot(store).rows[1];
    const tracked = new Proxy(snap, {});
    registerTrackingProxy(tracked, snap);

    expect(store.rows.indexOf(tracked)).toBe(1);
    expect(store.rows.includes(tracked)).toBe(true);
  });

  it('answers the nearest of its places, from either end', () => {
    const raw = {id: 1};
    const store = createClassyStore({rows: [raw, {id: 2}, raw] as Row[]});

    expect(store.rows.indexOf(raw)).toBe(0);
    expect(store.rows.lastIndexOf(raw)).toBe(2);
    expect(store.rows.indexOf(store.rows[2])).toBe(0);
    expect(store.rows.lastIndexOf(snapshot(store).rows[0])).toBe(2);
  });

  it('answers the nearest place in a list that holds it once by its raw object and once by its proxy', () => {
    const raw = {id: 1};
    const store = createClassyStore({rows: [raw] as Row[]});
    const proxy = store.rows[0];
    store.rows = [raw, {id: 2}, proxy];

    expect(store.rows.indexOf(raw)).toBe(0);
    expect(store.rows.indexOf(proxy)).toBe(0);
    expect(store.rows.lastIndexOf(raw)).toBe(2);
    expect(store.rows.lastIndexOf(proxy)).toBe(2);
  });

  it('is found in a list built from proxies and then assigned, which holds those proxies', () => {
    const {store, raw, other} = rowsStore();

    store.rows = store.rows.filter(() => true);

    expect(store.rows.indexOf(raw)).toBe(0);
    expect(store.rows.indexOf(other)).toBe(1);
    expect(store.rows.lastIndexOf(snapshot(store).rows[0])).toBe(0);
  });

  it('is found by its raw object in a list where the proxy comes first', () => {
    const raw = {id: 1};
    const store = createClassyStore({rows: [raw] as Row[]});
    const proxy = store.rows[0];
    store.rows = [...store.rows, raw];

    expect(store.rows.indexOf(raw)).toBe(0);
    expect(store.rows.lastIndexOf(proxy)).toBe(1);
  });
});

describe('a list of snapshots kept as values answers as a plain array', () => {
  function versionsStore() {
    const store = createClassyStore({
      doc: {title: 'a'},
      versions: [] as {title: string}[],
    });
    const v1 = snapshot(store.doc);
    store.versions.push(v1);
    store.doc.title = 'b';
    const v2 = snapshot(store.doc);
    store.versions.push(v2);
    store.doc.title = 'c';
    const v3 = snapshot(store.doc);
    return {store, v1, v2, v3, plain: [v1, v2]};
  }

  it('finds each saved version where it was pushed', () => {
    const {store, v1, v2, plain} = versionsStore();

    expect(store.versions.indexOf(v2)).toBe(plain.indexOf(v2));
    expect(store.versions.indexOf(v2)).toBe(1);
    expect(store.versions.lastIndexOf(v1)).toBe(plain.lastIndexOf(v1));
    expect(store.versions.lastIndexOf(v1)).toBe(0);
  });

  it('does not find a version that was never pushed, nor the live object', () => {
    const {store, v3, plain} = versionsStore();

    expect(store.versions.includes(v3)).toBe(plain.includes(v3));
    expect(store.versions.includes(v3)).toBe(false);
    expect(store.versions.includes(store.doc)).toBe(false);
    expect(store.versions.indexOf(store.doc)).toBe(-1);
  });

  it('differs from a reactive set, which holds two snapshots of one object as one member', () => {
    const store = createClassyStore({
      doc: {title: 'a'},
      versions: [] as {title: string}[],
      seen: reactiveSet<{title: string}>(),
    });
    const v1 = snapshot(store.doc);
    store.versions.push(v1);
    store.seen.add(v1);
    store.doc.title = 'b';
    const v2 = snapshot(store.doc);

    expect(store.versions.includes(v2)).toBe(false);
    expect(store.seen.has(v2)).toBe(true);
  });
});

describe('the answers a plain array gives', () => {
  const {store, raw, other} = rowsStore();
  const plain = [raw, other];

  it.each([
    ['indexOf(other, 1)', () => store.rows.indexOf(other, 1), 1],
    ['indexOf(raw, 1)', () => store.rows.indexOf(raw, 1), -1],
    ['indexOf(raw, -2)', () => store.rows.indexOf(raw, -2), 0],
    ['indexOf(raw, -1)', () => store.rows.indexOf(raw, -1), -1],
    ['includes(raw, 1)', () => store.rows.includes(raw, 1), false],
    ['includes(other, -1)', () => store.rows.includes(other, -1), true],
    ['lastIndexOf(other, 0)', () => store.rows.lastIndexOf(other, 0), -1],
    ['lastIndexOf(raw, -2)', () => store.rows.lastIndexOf(raw, -2), 0],
    ['lastIndexOf(other, -3)', () => store.rows.lastIndexOf(other, -3), -1],
    [
      'lastIndexOf(other, undefined)',
      () => store.rows.lastIndexOf(other, undefined as unknown as number),
      plain.lastIndexOf(other, undefined as unknown as number),
    ],
    [
      'includes({id: 2}), an equal stranger',
      () => store.rows.includes({id: 2}),
      false,
    ],
  ])('%s', (_name, search, expected) => {
    expect(search()).toBe(expected);
  });

  it('finds the fromIndex rows a plain array holding the same objects finds', () => {
    for (const from of [-3, -2, -1, 0, 1, 2, undefined]) {
      const at = from as number;
      expect(store.rows.indexOf(raw, at)).toBe(plain.indexOf(raw, at));
      expect(store.rows.indexOf(other, at)).toBe(plain.indexOf(other, at));
      expect(store.rows.includes(other, at)).toBe(plain.includes(other, at));
    }
    for (const from of [-3, -2, -1, 0, 1, 2]) {
      expect(store.rows.lastIndexOf(raw, from)).toBe(
        plain.lastIndexOf(raw, from),
      );
      expect(store.rows.lastIndexOf(other, from)).toBe(
        plain.lastIndexOf(other, from),
      );
    }
  });

  it('finds primitives, NaN and undefined as the native methods do', () => {
    const values = [1, Number.NaN, 'a', undefined, null];
    const list = createClassyStore({list: [...values]}).list;

    expect(list.includes(Number.NaN)).toBe(values.includes(Number.NaN));
    expect(list.indexOf(Number.NaN)).toBe(values.indexOf(Number.NaN));
    expect(list.indexOf('a', -2)).toBe(values.indexOf('a', -2));
    expect(list.includes(undefined)).toBe(values.includes(undefined));
    expect(list.lastIndexOf(1)).toBe(values.lastIndexOf(1));
    expect(list.includes('b')).toBe(false);
    expect(list.includes(null)).toBe(values.includes(null));
    expect(list.indexOf(null)).toBe(values.indexOf(null));
    expect(list.lastIndexOf(null)).toBe(values.lastIndexOf(null));
  });

  it('finds a hole by undefined with includes, as a plain array does', () => {
    const values: (number | undefined)[] = [1, 2, 3];
    delete values[1];
    const list = createClassyStore({list: values}).list;

    expect(list.includes(undefined)).toBe(values.includes(undefined));
    expect(list.indexOf(undefined)).toBe(values.indexOf(undefined));
  });

  it('finds a Date and an object its owner froze by reference', () => {
    const date = new Date(0);
    const frozen = Object.freeze({k: 1});
    const list = createClassyStore({list: [date, frozen] as object[]}).list;

    expect(list.includes(date)).toBe(true);
    expect(list.indexOf(frozen)).toBe(1);
    expect(list.includes(new Date(0))).toBe(false);
    expect(list.includes(Object.freeze({k: 1}))).toBe(false);
  });

  it('finds a function by reference, and a store made from a function by its proxy', () => {
    const fn = () => 1;
    const fnStore = createClassyStore(function counter() {});
    const list = createClassyStore({list: [fn, fnStore] as unknown[]}).list;

    expect(list.indexOf(fn)).toBe(0);
    expect(list.indexOf(fnStore)).toBe(1);
    expect(list.includes(() => 1)).toBe(false);
  });
});

describe('a search as a method of the list', () => {
  it('is the same function on every read, and named after its key', () => {
    const store = createClassyStore({rows: [] as Row[]});

    expect(store.rows.includes).toBe(store.rows.includes);
    expect(store.rows.indexOf.name).toBe('indexOf');
    expect(store.rows.lastIndexOf.name).toBe('lastIndexOf');
  });

  it('works detached and notifies no one', () => {
    const {store, raw} = rowsStore();
    const listener = mock(() => {});
    subscribe(store, listener, {sync: true});

    const {indexOf, includes} = store.rows;

    expect(indexOf(raw)).toBe(0);
    expect(includes(raw)).toBe(true);
    expect(listener).not.toHaveBeenCalled();
  });

  it('reads the list as it is now, also inside a method that has just written it', () => {
    const row = {id: 9};
    const store = createClassyStore({
      rows: [] as Row[],
      add(next: Row) {
        this.rows.push(next);
        return this.rows.indexOf(next);
      },
    });

    expect(store.add({id: 1})).toBe(0);
    expect(store.add(row)).toBe(1);
  });

  it('in a getter: the getter sees a row pushed later', () => {
    const row = {id: 4};
    const store = createClassyStore({
      rows: [] as Row[],
      current: row,
      get listed() {
        return this.rows.includes(this.current);
      },
    });
    expect(store.listed).toBe(false);

    store.rows.push(row);

    expect(store.listed).toBe(true);
    expect(snapshot(store).listed).toBe(true);
  });

  it('on a snapshot is the native method, which finds only the snapshot’s own elements', () => {
    const {store, raw} = rowsStore();
    const snap = snapshot(store);

    expect(snap.rows.includes(snap.rows[0])).toBe(true);
    expect(snap.rows.includes(raw)).toBe(false);
    expect(snap.rows.includes(store.rows[0])).toBe(false);
  });
});
