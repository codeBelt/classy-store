import {describe, expect, it, mock} from 'bun:test';
import {createClassyStore, subscribe} from '../../core/core';
import {snapshot} from '../../snapshot/snapshot';
import {withHistory} from './history';

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe('withHistory() — restoring state', () => {
  it('undo keeps an own __proto__ data key of the store: only a state from outside drops it', async () => {
    const store = createClassyStore({count: 0} as Record<string, unknown>);
    Object.defineProperty(store, '__proto__', {
      value: 'data',
      enumerable: true,
      writable: true,
      configurable: true,
    });
    const history = withHistory(store);
    store.count = 1;
    await flush();

    history.undo();

    expect(store.count).toBe(0);
    expect(Object.getOwnPropertyDescriptor(store, '__proto__')?.value).toBe(
      'data',
    );
  });

  it('undo removes a top-level field that was added after the entry', async () => {
    const store = createClassyStore({} as Record<string, number>);
    const history = withHistory(store);
    store.a = 1;
    await flush();
    store.b = 2;
    await flush();

    history.undo();
    expect(snapshot(store)).toEqual({a: 1});
    history.undo();
    expect(snapshot(store)).toEqual({});
    history.redo();
    history.redo();
    expect(snapshot(store)).toEqual({a: 1, b: 2});
  });

  it('undo leaves methods and getters in place when removing added fields', async () => {
    class Form {
      [field: string]: unknown;
      name = '';

      get filled() {
        return this.name.length > 0;
      }

      rename(name: string) {
        this.name = name;
      }
    }
    const store = createClassyStore(new Form());
    const history = withHistory(store);
    store.extra = 'temporary';
    await flush();

    history.undo();

    expect('extra' in store).toBe(false);
    store.rename('Ada');
    expect(store.filled).toBe(true);
  });

  it('undo leaves an own getter of an object literal in place', async () => {
    // Since decision 43 a class getter is not an own key of a snapshot, but an
    // object literal's getter still is.
    const store = createClassyStore({
      count: 1,
      get double() {
        return this.count * 2;
      },
    });
    const history = withHistory(store);
    store.count = 2;
    await flush();

    history.undo();

    expect(store.count).toBe(1);
    expect(store.double).toBe(2);
    expect(
      Object.getOwnPropertyDescriptor(store, 'double')?.get,
    ).toBeFunction();
  });

  it('undo right after an edit steps back over that edit', async () => {
    const store = createClassyStore({value: 0});
    const history = withHistory(store);
    store.value = 1;
    await flush();

    store.value = 2;
    history.undo(); // The edit to 2 has not been recorded by a notification yet.

    expect(store.value).toBe(1);
    expect(history.canRedo).toBe(true);
    await flush();
    // The pending notification for that edit must not add a second entry.
    history.redo();
    expect(store.value).toBe(2);
    expect(history.canRedo).toBe(false);
    history.undo();
    history.undo();
    expect(store.value).toBe(0);
    expect(history.canUndo).toBe(false);
  });

  it('undo with only an unrecorded edit returns to the initial state', () => {
    const store = createClassyStore({value: 0});
    const history = withHistory(store);

    store.value = 5;
    history.undo();

    expect(store.value).toBe(0);
    history.redo();
    expect(store.value).toBe(5);
  });

  it('undo while paused does not record the unrecorded edit', async () => {
    const store = createClassyStore({value: 0});
    const history = withHistory(store);
    store.value = 1;
    await flush();
    history.pause();

    store.value = 9;
    history.undo();

    expect(store.value).toBe(0);
    history.redo();
    expect(store.value).toBe(1);
    expect(history.canRedo).toBe(false);
  });

  it('undo and redo keep the identity of branches they do not change', async () => {
    const store = createClassyStore({count: 0, big: {list: [1, 2, 3]}});
    const history = withHistory(store);
    const big = snapshot(store).big;
    store.count = 1;
    await flush();

    const bigListener = mock(() => {});
    subscribe(store.big, bigListener, {sync: true});
    history.undo();
    expect(store.count).toBe(0);
    expect(snapshot(store).big).toBe(big);
    history.redo();
    expect(store.count).toBe(1);
    expect(snapshot(store).big).toBe(big);
    expect(bigListener).not.toHaveBeenCalled();
  });

  it('undo still restores a branch that did change', async () => {
    const store = createClassyStore({count: 0, big: {list: [1, 2, 3]}});
    const history = withHistory(store);
    store.big.list.push(4);
    await flush();

    history.undo();
    expect(store.big.list).toEqual([1, 2, 3]);
    history.redo();
    expect(store.big.list).toEqual([1, 2, 3, 4]);
    // The restored branch is live state again, not a frozen snapshot.
    store.big.list.push(5);
    expect(store.big.list).toEqual([1, 2, 3, 4, 5]);
  });

  it('undo leaves a frozen value that the entry did not change as it is', async () => {
    const profile = Object.freeze({name: 'Ada'});
    const store = createClassyStore({profile, count: 0});
    const history = withHistory(store);
    store.count = 1;
    await flush();

    history.undo();

    expect(store.count).toBe(0);
    expect(store.profile).toBe(profile);
    history.dispose();
  });

  it('undo calls no setter of an own accessor whose value differs', async () => {
    const calls: unknown[] = [];
    // The accessor comes first, so it differs when the restore reaches it.
    const store = createClassyStore({
      get level(): number {
        return this.n;
      },
      set level(value: number) {
        calls.push(value);
      },
      n: 1,
    });
    const history = withHistory(store);
    store.n = 2;
    await flush();

    history.undo();

    expect(store.n).toBe(1);
    expect(store.level).toBe(1);
    expect(calls).toEqual([]);
    history.dispose();
  });

  it('undo and redo restore the content of a frozen value', async () => {
    const store = createClassyStore<{profile: {name: string}}>({
      profile: Object.freeze({name: 'Ada'}),
    });
    const history = withHistory(store);
    store.profile = Object.freeze({name: 'Grace'});
    await flush();

    history.undo();
    expect(store.profile.name).toBe('Ada');
    expect(snapshot(store)).toEqual({profile: {name: 'Ada'}});

    history.redo();
    expect(store.profile.name).toBe('Grace');
    history.dispose();
  });
});

// ── Decision 30: a nested object is restored in place ───────────────────────

class Row {
  done = false;

  constructor(readonly id: string) {}

  toggle() {
    this.done = !this.done;
  }
}

/** A list of three rows, each a store of its own, and the rows as made. */
function listOfStores() {
  const made = ['a', 'b', 'c'].map((id) => createClassyStore(new Row(id)));
  const list = createClassyStore({rows: [...made]});
  return {list, made};
}

describe('withHistory() — a nested object is restored in place (decision 30)', () => {
  it.each([
    [
      'toggle row b, undo',
      (list: {rows: Row[]}) => {
        list.rows[1].toggle();
      },
    ],
    [
      'remove row a, undo',
      (list: {rows: Row[]}) => {
        list.rows.splice(0, 1);
      },
    ],
  ])(
    '%s: each row is the store that was made, and stays live',
    async (_, change) => {
      const {list, made} = listOfStores();
      const history = withHistory(list);
      change(list);
      await flush();

      history.undo();

      expect(list.rows).toHaveLength(3);
      list.rows.forEach((row, at) => {
        expect(row).toBe(made[at]);
      });
      expect(list.rows.map((row) => row.done)).toEqual([false, false, false]);
      expect(Object.isFrozen(list.rows[0])).toBe(false);
      const seen = mock(() => {});
      subscribe(list, seen, {sync: true});
      list.rows[0].toggle();
      expect(list.rows[0].done).toBe(true);
      expect(made[0].done).toBe(true);
      expect(seen).toHaveBeenCalledTimes(1);
      history.dispose();
    },
  );

  it('undo of one row in 1,000 keeps the snapshots of the other 999, and the row a caller held', async () => {
    const store = createClassyStore({
      rows: Array.from({length: 1000}, (_, id) => ({id, label: `row ${id}`})),
    });
    const history = withHistory(store);
    const held = store.rows[500];
    const before = snapshot(store).rows;
    store.rows[500].label = 'edited';
    await flush();
    const edited = snapshot(store).rows;

    history.undo();

    const after = snapshot(store).rows;
    const kept = after.filter((row, at) => row === before[at]).length;
    expect(kept).toBe(999);
    expect(after[500]).not.toBe(edited[500]);
    expect(after[500]).toEqual({id: 500, label: 'row 500'});
    expect(store.rows[500]).toBe(held);
    history.dispose();
  });

  it('undo brings back a removed row as the object the caller held', async () => {
    const store = createClassyStore({rows: [{id: 1}, {id: 2}]});
    const history = withHistory(store);
    const first = store.rows[0];
    store.rows.splice(0, 1);
    await flush();

    history.undo();

    expect(store.rows.map((row) => row.id)).toEqual([1, 2]);
    expect(store.rows[0]).toBe(first);
    first.id = 9;
    expect(snapshot(store).rows[0].id).toBe(9);
    history.dispose();
  });

  it('undo brings back a removed nested field whose value was undefined, in the same object', async () => {
    const store = createClassyStore<{inner: {note?: string; n: number}}>({
      inner: {note: undefined, n: 0},
    });
    const history = withHistory(store);
    const inner = store.inner;
    delete store.inner.note;
    await flush();

    history.undo();

    expect(store.inner).toBe(inner);
    expect('note' in store.inner).toBe(true);
    expect(store.inner.note).toBeUndefined();
    history.dispose();
  });

  it('undo writes only the field that differs, in an object that also holds a method and a getter', async () => {
    const store = createClassyStore({
      inner: {
        n: 1,
        m: 1,
        get double() {
          return this.n * 2;
        },
        bump() {
          this.n++;
        },
      },
    });
    const history = withHistory(store);
    const inner = store.inner;
    store.inner.bump();
    await flush();
    const written: unknown[] = [];
    subscribe(store.inner, () => written.push(store.inner.n), {sync: true});

    history.undo();

    expect(store.inner).toBe(inner);
    expect(store.inner.n).toBe(1);
    expect(store.inner.double).toBe(2);
    expect(written).toEqual([1]);
    store.inner.bump();
    expect(store.inner.n).toBe(2);
    history.dispose();
  });

  it('undo shortens and lengthens an array in place', async () => {
    const store = createClassyStore({list: [1, 2, 3]});
    const history = withHistory(store);
    const list = store.list;
    store.list.push(4);
    await flush();
    store.list.length = 1;
    await flush();

    history.undo();
    expect(store.list).toBe(list);
    expect([...store.list]).toEqual([1, 2, 3, 4]);
    history.undo();
    expect(store.list).toBe(list);
    expect([...store.list]).toEqual([1, 2, 3]);
    history.redo();
    history.redo();
    expect(store.list).toBe(list);
    expect([...store.list]).toEqual([1]);
    history.dispose();
  });

  it('a row moved to another store is put back, and is one object in both', async () => {
    const a = createClassyStore({cards: [{id: 1, title: 'one'}]});
    const b = createClassyStore({cards: [] as {id: number; title: string}[]});
    const history = withHistory(a);
    const card = a.cards[0];
    a.cards.splice(0, 1);
    b.cards.push(card);
    await flush();
    b.cards[0].title = 'edited in B';
    await flush();
    const told = mock(() => {});
    subscribe(b, told, {sync: true});

    history.undo();

    expect(a.cards).toHaveLength(1);
    expect(a.cards[0]).toBe(card);
    expect(a.cards[0]).toBe(b.cards[0]);
    expect(a.cards[0].title).toBe('one');
    expect(snapshot(b).cards[0].title).toBe('one');
    expect(told).toHaveBeenCalledTimes(1);
    history.dispose();
  });

  it('an object two stores share is undone in both, and redone in both', async () => {
    const shared = createClassyStore({n: 1});
    const a = createClassyStore({shared, own: 0});
    const b = createClassyStore({shared});
    const history = withHistory(a);
    b.shared.n = 2;
    await flush();
    const told = mock(() => {});
    subscribe(b, told, {sync: true});

    history.undo();

    expect(a.shared.n).toBe(1);
    expect(b.shared.n).toBe(1);
    expect(a.shared).toBe(shared);
    expect(b.shared).toBe(shared);
    expect(told).toHaveBeenCalledTimes(1);
    history.redo();
    expect(b.shared.n).toBe(2);
    expect(a.shared).toBe(shared);
    history.dispose();
  });

  it('a card moved to another store with no edit is held by both after the undo', async () => {
    const a = createClassyStore({cards: [{id: 1, title: 'one'}]});
    const b = createClassyStore({cards: [] as {id: number; title: string}[]});
    const history = withHistory(a);
    const card = a.cards[0];
    a.cards.splice(0, 1);
    b.cards.push(card);
    await flush();

    history.undo();

    expect(a.cards[0]).toBe(card);
    expect(b.cards[0]).toBe(card);
    expect(b.cards).toHaveLength(1);
    history.dispose();
  });
});

// ── Decisions 30 and 44: a store with a cycle ──────────────────────────────

type Peer = {name: string; peer: Peer | null};
type CycleRow = {id: number; done: boolean; up: unknown};

const cycles: [
  string,
  () => Record<string, unknown>,
  (store: never) => void,
  (store: never, held: Record<string, unknown>) => unknown[],
  unknown[],
  unknown[],
][] = [
  [
    '{n: 1, self: store}, n = 2',
    () => {
      const store = createClassyStore({n: 1, self: null as unknown});
      store.self = store;
      return store;
    },
    (store: {n: number}) => {
      store.n = 2;
    },
    (store: {n: number; self: unknown}) => [store.n, store.self === store],
    [1, true],
    [2, true],
  ],
  [
    'a and b refer to each other, a.name = x',
    () => {
      const store = createClassyStore({
        a: {name: 'a', peer: null} as Peer,
        b: {name: 'b', peer: null} as Peer,
      });
      store.a.peer = store.b;
      store.b.peer = store.a;
      return store;
    },
    (store: {a: Peer}) => {
      store.a.name = 'x';
    },
    (store: {a: Peer; b: Peer}, held) => [
      store.a.name,
      store.a === held.a,
      store.b === held.b,
      store.a.peer === store.b,
      store.b.peer === store.a,
    ],
    ['a', true, true, true, true],
    ['x', true, true, true, true],
  ],
  [
    '3 rows, each row.up is the store, rows[1].done = true',
    () => {
      const store = createClassyStore({rows: [] as CycleRow[]});
      for (let id = 0; id < 3; id++)
        store.rows.push({id, done: false, up: null});
      for (const row of store.rows) row.up = store;
      return store;
    },
    (store: {rows: CycleRow[]}) => {
      store.rows[1].done = true;
    },
    (store: {rows: CycleRow[]}, held) => [
      store.rows.map((row) => row.done).join(),
      store.rows.every((row, at) => row === (held.rows as CycleRow[])[at]),
      store.rows.every((row) => row.up === store),
    ],
    ['false,false,false', true, true],
    ['false,true,false', true, true],
  ],
  [
    '3 rows, each row.up is the rows array, rows[2].done = true',
    () => {
      const store = createClassyStore({rows: [] as CycleRow[]});
      for (let id = 0; id < 3; id++)
        store.rows.push({id, done: false, up: null});
      for (const row of store.rows) row.up = store.rows;
      return store;
    },
    (store: {rows: CycleRow[]}) => {
      store.rows[2].done = true;
    },
    (store: {rows: CycleRow[]}, held) => [
      store.rows.map((row) => row.done).join(),
      store.rows.every((row, at) => row === (held.rows as CycleRow[])[at]),
      store.rows.every((row) => row.up === store.rows),
    ],
    ['false,false,false', true, true],
    ['false,false,true', true, true],
  ],
  [
    '{n, self: store}, self = null breaks the cycle',
    () => {
      const store = createClassyStore({n: 1, self: null as unknown});
      store.self = store;
      return store;
    },
    (store: {self: unknown}) => {
      store.self = null;
    },
    (store: {self: unknown}) => [store.self === store ? 'store' : store.self],
    ['store'],
    [null],
  ],
  [
    '{n, self: null}, self = store closes the cycle',
    () => createClassyStore({n: 1, self: null as unknown}),
    (store: {self: unknown}) => {
      store.self = store;
    },
    (store: {self: unknown}) => [store.self === store ? 'store' : store.self],
    [null],
    ['store'],
  ],
];

describe('withHistory() — a store with a cycle (decisions 30 and 44)', () => {
  it.each(cycles)(
    '%s: undo and redo return, with one notification each',
    async (_, make, change, read, undone, redone) => {
      const store = make();
      const held = {
        a: store.a,
        b: store.b,
        rows: [...((store.rows as []) ?? [])],
      };
      const history = withHistory(store);
      change(store as never);
      await flush();
      const seen = mock(() => {});
      subscribe(store, seen, {sync: true});

      history.undo();
      expect(read(store as never, held)).toEqual(undone);
      expect(seen).toHaveBeenCalledTimes(1);
      history.redo();
      expect(read(store as never, held)).toEqual(redone);
      expect(seen).toHaveBeenCalledTimes(2);
      history.dispose();
    },
  );
});

// ── Decision 30: a container that would refuse the restore ─────────────────

type Locked = {title: string; config: Record<string, unknown>};

const locks: [
  string,
  () => Locked,
  (store: Locked) => void,
  (store: Locked) => unknown,
  (store: Locked) => unknown,
  unknown,
  boolean,
][] = [
  [
    'frozen, a value differs',
    () => ({title: 'a', config: {x: 1}}),
    (store) => {
      store.config.x = 2;
    },
    (store) => Object.freeze(store.config),
    (store) => store.config.x,
    1,
    false,
  ],
  [
    'sealed, the undo adds a key back',
    () => ({title: 'a', config: {x: 1, y: 1}}),
    (store) => {
      delete store.config.y;
    },
    (store) => Object.seal(store.config),
    (store) => store.config.y,
    1,
    false,
  ],
  [
    'sealed, a value differs',
    () => ({title: 'a', config: {x: 1}}),
    (store) => {
      store.config.x = 2;
    },
    (store) => Object.seal(store.config),
    (store) => store.config.x,
    1,
    true,
  ],
  [
    'sealed, the undo deletes a key',
    () => ({title: 'a', config: {x: 1}}),
    (store) => {
      store.config.y = 2;
    },
    (store) => Object.seal(store.config),
    (store) => 'y' in store.config,
    false,
    false,
  ],
  [
    'not extensible, the undo adds a key back',
    () => ({title: 'a', config: {x: 1, y: 1}}),
    (store) => {
      delete store.config.y;
    },
    (store) => Object.preventExtensions(store.config),
    (store) => store.config.y,
    1,
    false,
  ],
  [
    'one read-only key that differs, and another that differs',
    () => ({title: 'a', config: {x: 1, z: 1}}),
    (store) => {
      store.config.x = 2;
      store.config.z = 2;
    },
    (store) => Object.defineProperty(store.config, 'x', {writable: false}),
    (store) => [store.config.x, store.config.z],
    [1, 1],
    false,
  ],
  [
    'frozen, its child differs',
    () => ({title: 'a', config: {inner: {v: 1}}}),
    (store) => {
      (store.config.inner as {v: number}).v = 2;
    },
    (store) => Object.freeze(store.config),
    (store) => (store.config.inner as {v: number}).v,
    1,
    false,
  ],
  [
    'a frozen array, an element differs',
    () => ({title: 'a', config: [1, 2] as unknown as Record<string, unknown>}),
    (store) => {
      store.config[0] = 9;
    },
    (store) => Object.freeze(store.config),
    (store) => [...(store.config as unknown as number[])],
    [1, 2],
    false,
  ],
  [
    'frozen, not changed by the entry',
    () => ({title: 'a', config: {x: 1}}),
    () => {},
    (store) => Object.freeze(store.config),
    (store) => store.config.x,
    1,
    true,
  ],
  [
    'a read-only key that the entry did not change',
    () => ({title: 'a', config: {x: 1, z: 1}}),
    (store) => {
      store.config.z = 2;
    },
    (store) =>
      Object.defineProperty(store.config, 'x', {
        writable: false,
        configurable: false,
      }),
    (store) => [store.config.x, store.config.z],
    [1, 1],
    true,
  ],
  [
    'a key that cannot be deleted, on an object that is not sealed',
    () => ({title: 'a', config: {x: 1} as Record<string, unknown>}),
    (store) => {
      store.config.y = 2;
    },
    (store) => Object.defineProperty(store.config, 'y', {configurable: false}),
    (store) => 'y' in store.config,
    false,
    false,
  ],
  [
    'a sealed array, an element differs',
    () => ({title: 'a', config: [1, 2] as unknown as Record<string, unknown>}),
    (store) => {
      store.config[0] = 9;
    },
    (store) => Object.seal(store.config),
    (store) => [...(store.config as unknown as number[])],
    [1, 2],
    true,
  ],
  [
    'a sealed array, the undo removes an element',
    () => ({title: 'a', config: [1, 2] as unknown as Record<string, unknown>}),
    (store) => {
      (store.config as unknown as number[]).push(3);
    },
    (store) => Object.seal(store.config),
    (store) => [...(store.config as unknown as number[])],
    [1, 2],
    false,
  ],
  [
    'an array that is not extensible, the undo adds an element back',
    () => ({title: 'a', config: [1, 2] as unknown as Record<string, unknown>}),
    (store) => {
      (store.config as unknown as number[]).pop();
    },
    (store) => Object.preventExtensions(store.config),
    (store) => [...(store.config as unknown as number[])],
    [1, 2],
    false,
  ],
  [
    'not extensible, the undo adds back a key whose value was undefined',
    () => ({
      title: 'a',
      config: {x: 1, y: undefined} as Record<string, unknown>,
    }),
    (store) => {
      delete store.config.y;
    },
    (store) => Object.preventExtensions(store.config),
    (store) => 'y' in store.config,
    true,
    false,
  ],
  [
    'an array with a read-only element the entry did not change',
    () => ({title: 'a', config: [1, 2] as unknown as Record<string, unknown>}),
    (store) => {
      store.config[1] = 9;
    },
    (store) => Object.defineProperty(store.config, '0', {writable: false}),
    (store) => [...(store.config as unknown as number[])],
    [1, 2],
    true,
  ],
  [
    'an array that is not extensible, the undo adds back an undefined element',
    () => ({
      title: 'a',
      config: [1, undefined] as unknown as Record<string, unknown>,
    }),
    (store) => {
      (store.config as unknown as number[]).pop();
    },
    (store) => Object.preventExtensions(store.config),
    (store) => (store.config as unknown as unknown[]).length,
    2,
    false,
  ],
  [
    'an array that is not extensible, the undo removes an element',
    () => ({title: 'a', config: [1, 2] as unknown as Record<string, unknown>}),
    (store) => {
      (store.config as unknown as number[]).push(3);
    },
    (store) => Object.preventExtensions(store.config),
    (store) => [...(store.config as unknown as number[])],
    [1, 2],
    true,
  ],
  [
    'an array whose length is read-only, the undo changes no length',
    () => ({title: 'a', config: [1, 2] as unknown as Record<string, unknown>}),
    (store) => {
      store.config[1] = 9;
    },
    (store) => Object.defineProperty(store.config, 'length', {writable: false}),
    (store) => [...(store.config as unknown as number[])],
    [1, 2],
    true,
  ],
  [
    'an array whose length is read-only, the undo changes the length',
    () => ({title: 'a', config: [1, 2] as unknown as Record<string, unknown>}),
    (store) => {
      (store.config as unknown as number[]).splice(1, 1, 7, 8);
    },
    (store) => Object.defineProperty(store.config, 'length', {writable: false}),
    (store) => [...(store.config as unknown as number[])],
    [1, 2],
    false,
  ],
];

describe('withHistory() — a container locked after the entry (decision 30)', () => {
  it.each(locks)(
    '%s: the undo returns, with the values and one notification',
    async (_, initial, change, lock, read, value, same) => {
      const store = createClassyStore(initial());
      const history = withHistory(store);
      const child = (store.config as {inner?: object}).inner;
      store.title = 'b';
      change(store);
      await flush();
      lock(store);
      await flush();
      const container = store.config;
      const seen = mock(() => {});
      subscribe(store, seen, {sync: true});

      history.undo();

      expect(store.title).toBe('a');
      expect(read(store)).toEqual(value);
      expect(store.config === container).toBe(same);
      if (child)
        expect((store.config as {inner: object}).inner).not.toBe(child);
      expect(Object.isFrozen(store.config)).toBe(
        same && Object.isFrozen(container),
      );
      expect(seen).toHaveBeenCalledTimes(1);
      expect(history.canUndo).toBe(false);
      expect(history.canRedo).toBe(true);
      history.redo();
      expect(store.title).toBe('b');
      history.dispose();
    },
  );

  it('the copy that replaces a frozen object has its getter, and can change', async () => {
    const store = createClassyStore({
      doc: {
        n: 1,
        get double() {
          return this.n * 2;
        },
      },
    });
    const history = withHistory(store);
    const {doc} = store;
    doc.n = 2;
    await flush();
    Object.freeze(doc);
    history.undo();
    expect(store.doc).not.toBe(doc);
    expect(store.doc.double).toBe(2);
    store.doc.n = 5;
    expect(store.doc.double).toBe(10);
    history.dispose();
  });

  it('a frozen root throws restore-locked before it writes, and the history does not move', async () => {
    const store = createClassyStore({title: 'a', config: {x: 1}});
    const history = withHistory(store);
    store.title = 'b';
    store.config.x = 2;
    await flush();
    Object.freeze(store);
    await flush();
    const seen = mock(() => {});
    subscribe(store, seen, {sync: true});

    expect(() => history.undo()).toThrow(
      new TypeError('@codebelt/classy-store [restore-locked]'),
    );

    expect(store.title).toBe('b');
    expect(store.config.x).toBe(2);
    expect(seen).not.toHaveBeenCalled();
    expect(history.canUndo).toBe(true);
    expect(history.canRedo).toBe(false);
    history.dispose();
  });
});
