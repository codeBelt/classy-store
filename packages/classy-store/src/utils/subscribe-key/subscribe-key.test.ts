import {describe, expect, it, mock, spyOn} from 'bun:test';
import {reactiveMap} from '../../collections/index';
import {createClassyStore} from '../../core/core';
import {snapshot} from '../../snapshot/snapshot';
import * as runtime from '../../storeRuntime';
import {subscribeKey} from './subscribe-key';

/** Flush the queueMicrotask-based batching. */
const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

// ── Tests ────────────────────────────────────────────────────────────────────

describe('subscribeKey', () => {
  it('fires callback when the watched key changes', async () => {
    class Store {
      count = 0;
      name = 'hello';
    }

    const store = createClassyStore(new Store());
    const cb = mock((_value: number, _prev: number) => {});

    subscribeKey(store, 'count', cb);

    store.count = 1;
    await tick();

    expect(cb).toHaveBeenCalledTimes(1);
    expect(cb).toHaveBeenCalledWith(1, 0);
  });

  it('does NOT fire callback when a different key changes', async () => {
    class Store {
      count = 0;
      name = 'hello';
    }

    const store = createClassyStore(new Store());
    const cb = mock((_value: number, _prev: number) => {});

    subscribeKey(store, 'count', cb);

    store.name = 'world';
    await tick();

    expect(cb).toHaveBeenCalledTimes(0);
  });

  it('tracks multiple changes with correct previous values', async () => {
    class Store {
      count = 0;
    }

    const store = createClassyStore(new Store());
    const values: Array<[number, number]> = [];

    subscribeKey(store, 'count', (value, prev) => {
      values.push([value, prev]);
    });

    store.count = 1;
    await tick();
    store.count = 5;
    await tick();
    store.count = 10;
    await tick();

    expect(values).toEqual([
      [1, 0],
      [5, 1],
      [10, 5],
    ]);
  });

  it('returns an unsubscribe function that stops notifications', async () => {
    class Store {
      count = 0;
    }

    const store = createClassyStore(new Store());
    const cb = mock((_value: number, _prev: number) => {});

    const unsub = subscribeKey(store, 'count', cb);

    store.count = 1;
    await tick();
    expect(cb).toHaveBeenCalledTimes(1);

    unsub();

    store.count = 2;
    await tick();
    expect(cb).toHaveBeenCalledTimes(1); // no additional call
  });

  it('works with object/array values using reference comparison', async () => {
    class Store {
      items = [1, 2, 3];
      label = 'test';
    }

    const store = createClassyStore(new Store());
    const cb = mock(() => {});

    subscribeKey(store, 'items', cb);

    // Changing a different key should not fire
    store.label = 'changed';
    await tick();
    expect(cb).toHaveBeenCalledTimes(0);

    // Replacing the array should fire
    store.items = [4, 5, 6];
    await tick();
    expect(cb).toHaveBeenCalledTimes(1);
  });

  it('works with boolean values', async () => {
    class Store {
      active = false;
    }

    const store = createClassyStore(new Store());
    const cb = mock((_value: boolean, _prev: boolean) => {});

    subscribeKey(store, 'active', cb);

    store.active = true;
    await tick();

    expect(cb).toHaveBeenCalledTimes(1);
    expect(cb).toHaveBeenCalledWith(true, false);

    store.active = false;
    await tick();

    expect(cb).toHaveBeenCalledTimes(2);
    expect(cb).toHaveBeenCalledWith(false, true);
  });

  it('works with string values', async () => {
    class Store {
      status = 'idle';
    }

    const store = createClassyStore(new Store());
    const values: string[] = [];

    subscribeKey(store, 'status', (v) => values.push(v));

    store.status = 'loading';
    await tick();
    store.status = 'done';
    await tick();

    expect(values).toEqual(['loading', 'done']);
  });

  it('works with null and undefined transitions', async () => {
    class Store {
      data: string | null = null;
    }

    const store = createClassyStore(new Store());
    const cb = mock((_value: string | null, _prev: string | null) => {});

    subscribeKey(store, 'data', cb);

    store.data = 'hello';
    await tick();
    expect(cb).toHaveBeenCalledWith('hello', null);

    store.data = null;
    await tick();
    expect(cb).toHaveBeenCalledWith(null, 'hello');
  });

  it('can subscribe to multiple keys independently', async () => {
    class Store {
      count = 0;
      name = 'hello';
    }

    const store = createClassyStore(new Store());
    const countCb = mock(() => {});
    const nameCb = mock(() => {});

    subscribeKey(store, 'count', countCb);
    subscribeKey(store, 'name', nameCb);

    store.count = 1;
    await tick();

    expect(countCb).toHaveBeenCalledTimes(1);
    expect(nameCb).toHaveBeenCalledTimes(0);

    store.name = 'world';
    await tick();

    expect(countCb).toHaveBeenCalledTimes(1);
    expect(nameCb).toHaveBeenCalledTimes(1);
  });

  it('multiple subscribers on the same key all fire', async () => {
    class Store {
      count = 0;
    }

    const store = createClassyStore(new Store());
    const cb1 = mock(() => {});
    const cb2 = mock(() => {});

    subscribeKey(store, 'count', cb1);
    subscribeKey(store, 'count', cb2);

    store.count = 5;
    await tick();

    expect(cb1).toHaveBeenCalledTimes(1);
    expect(cb2).toHaveBeenCalledTimes(1);
  });

  it('supports sync notifications', async () => {
    class Store {
      count = 0;
    }

    const store = createClassyStore(new Store());
    const cb = mock((_value: number, _prev: number) => {});

    subscribeKey(store, 'count', cb, {sync: true});

    store.count = 1;

    expect(cb).toHaveBeenCalledTimes(1);
    expect(cb).toHaveBeenCalledWith(1, 0);

    await tick();
    expect(cb).toHaveBeenCalledTimes(1);
  });

  it('unsubscribing one subscriber does not affect others', async () => {
    class Store {
      count = 0;
    }

    const store = createClassyStore(new Store());
    const cb1 = mock(() => {});
    const cb2 = mock(() => {});

    const unsub1 = subscribeKey(store, 'count', cb1);
    subscribeKey(store, 'count', cb2);

    store.count = 1;
    await tick();
    expect(cb1).toHaveBeenCalledTimes(1);
    expect(cb2).toHaveBeenCalledTimes(1);

    unsub1();

    store.count = 2;
    await tick();
    expect(cb1).toHaveBeenCalledTimes(1); // no more calls
    expect(cb2).toHaveBeenCalledTimes(2); // still fires
  });

  it('does not fire when the same value is assigned', async () => {
    class Store {
      count = 42;
    }

    const store = createClassyStore(new Store());
    const cb = mock(() => {});

    subscribeKey(store, 'count', cb);

    // Proxy SET trap prevents notification when value is same via Object.is
    store.count = 42;
    await tick();

    expect(cb).toHaveBeenCalledTimes(0);
  });
});

// ── Decision 31: the live value, without a snapshot of the whole store ─────

class Model {
  count = 0;
  user = {name: 'a', tags: ['x']};
  list = [1, 2];
  when = new Date(0);
  frozen: Readonly<{k: number}> = Object.freeze({k: 1});
  map = reactiveMap<string, {n: number}>([['a', {n: 1}]]);
  other = 0;
  missing?: number;
  callback = () => 'first';
  get double() {
    return this.count * 2;
  }
  get userView() {
    return this.user;
  }
  get pair() {
    return [this.count, this.other];
  }
  bump() {
    this.count++;
  }
}

const keys = [
  'count',
  'user',
  'list',
  'when',
  'frozen',
  'map',
  'missing',
  'callback',
  'double',
  'userView',
  'pair',
  'bump',
] as const;

const steps: [string, (store: Model) => void][] = [
  ['count++', (store) => store.count++],
  ['other++', (store) => store.other++],
  ['user.name = b', (store) => (store.user.name = 'b')],
  ['user.tags.push(y)', (store) => store.user.tags.push('y')],
  [
    'user = the same object',
    (store) => {
      const same = store.user;
      store.user = same;
    },
  ],
  [
    'user = a new equal object',
    (store) => (store.user = {name: 'b', tags: ['x', 'y']}),
  ],
  ['list[0] = 9', (store) => (store.list[0] = 9)],
  ['when = new Date(1)', (store) => (store.when = new Date(1))],
  [
    'frozen = a new frozen object',
    (store) => (store.frozen = Object.freeze({k: 2})),
  ],
  ['map.get(a).n++', (store) => (store.map.get('a') as {n: number}).n++],
  ['map.set(b)', (store) => store.map.set('b', {n: 2})],
  ['missing = 1', (store) => (store.missing = 1)],
  ['delete missing', (store) => delete store.missing],
  ['callback = another function', (store) => (store.callback = () => 'second')],
  ['bump()', (store) => store.bump()],
];

describe('subscribeKey: what the callback is handed (decision 31)', () => {
  it.each([true, false])(
    'with sync %p, each call hands the field of a whole snapshot, new and previous, and only when it changed',
    async (sync) => {
      const store = createClassyStore(new Model());
      const calls = new Map<string, unknown[][]>();
      for (const key of keys) {
        calls.set(key, []);
        subscribeKey(
          store,
          key,
          (value, previous) => {
            calls.get(key)?.push([value, previous]);
          },
          {sync},
        );
      }

      for (const [, run] of steps) {
        const before = snapshot(store) as unknown as Record<string, unknown>;
        for (const list of calls.values()) list.length = 0;
        run(store);
        if (!sync) await tick();
        const after = snapshot(store) as unknown as Record<string, unknown>;
        for (const key of keys) {
          const expected = Object.is(after[key], before[key])
            ? []
            : [[after[key], before[key]]];
          expect(calls.get(key)).toHaveLength(expected.length);
          calls.get(key)?.forEach(([value, previous]) => {
            expect(value).toBe(after[key]);
            expect(previous).toBe(before[key]);
          });
        }
      }
    },
  );

  it('hands a nested object on a cycle as the field of a whole snapshot', () => {
    type Peer = {name: string; peer: Peer | null};
    const store = createClassyStore({
      a: {name: 'a', peer: null} as Peer,
      b: {name: 'b', peer: null} as Peer,
    });
    store.a.peer = store.b;
    store.b.peer = store.a;
    const seen: unknown[] = [];
    subscribeKey(store, 'a', (value) => seen.push(value), {sync: true});

    store.b.name = 'x';

    expect(seen).toHaveLength(1);
    expect(seen[0]).toBe(snapshot(store).a);
  });

  it('takes no snapshot of the whole store for a write elsewhere', () => {
    const store = createClassyStore({
      count: 0,
      rows: [{id: 1}, {id: 2}],
      settings: {theme: 'dark'},
    });
    const seen = mock(() => {});
    subscribeKey(store, 'count', seen, {sync: true});
    subscribeKey(store, 'settings', seen, {sync: true});
    const taken = spyOn(runtime, 'snapshot');
    try {
      store.rows[0].id = 5;
      store.settings.theme = 'light';
      // Each snapshot is of the watched object, none of the root.
      expect(taken.mock.calls.length).toBeGreaterThan(0);
      for (const [node] of taken.mock.calls) expect(node).toBe(store.settings);
    } finally {
      taken.mockRestore();
    }
    expect(seen).toHaveBeenCalledTimes(1);
  });

  it('refuses something that is not a store, with not-a-store', () => {
    expect(() => subscribeKey({count: 0}, 'count', () => {})).toThrow(
      '@codebelt/classy-store [not-a-store]',
    );
  });
});
