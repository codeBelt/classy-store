import {afterEach, describe, expect, mock, spyOn, test} from 'bun:test';
import {ClassyStore, createClassyStore, snapshot, subscribe} from '../../index';
import type {PersistHandle} from '../index';
import {persist, subscribeKey} from '../index';

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
const stored = (state: Record<string, unknown>) =>
  JSON.stringify({version: 0, state});
const handles: PersistHandle[] = [];
afterEach(() => {
  for (const handle of handles.splice(0)) handle.dispose();
});

describe('persist restoring stored fields', () => {
  test('a restore in which one stored field already matches writes nothing back and does not swallow the next edit', async () => {
    const writes: string[] = [];
    const store = createClassyStore({theme: 'light', fontSize: 12});
    const handle = persist(store, {
      name: 'settings',
      storage: {
        getItem: () => stored({theme: 'light', fontSize: 20}),
        setItem: (_name, value) => {
          writes.push(value);
        },
        removeItem: () => {},
      },
    });
    handles.push(handle);

    await handle.hydrated;
    await tick();
    expect(store.fontSize).toBe(20);
    expect(writes).toEqual([]);

    store.theme = 'dark';
    await tick();
    expect(writes.map((value) => JSON.parse(value).state)).toEqual([
      {theme: 'dark', fontSize: 20},
    ]);
  });

  test("after clear() during a restore, a subscriber's edit made while a later field is restored is still saved", async () => {
    let saved: string | null = stored({count: 1, tail: 2});
    const events: string[] = [];
    const store = createClassyStore({count: 0, tail: 0, label: 'initial'});
    const handle = persist(store, {
      name: 'draft',
      skipHydration: true,
      storage: {
        getItem: () => saved,
        setItem: (_name, value) => {
          saved = value;
          events.push('write');
        },
        removeItem: () => {
          saved = null;
          events.push('clear');
        },
      },
    });
    handles.push(handle);
    let cleared: Promise<void> | undefined;
    const stopCount = subscribeKey(
      store,
      'count',
      () => {
        cleared = handle.clear();
      },
      {sync: true},
    );
    const stopTail = subscribeKey(
      store,
      'tail',
      () => {
        store.label = 'edited';
      },
      {sync: true},
    );

    try {
      await handle.rehydrate();
      await cleared;
      await tick();

      expect(store.tail).toBe(2);
      expect(events).toEqual(['clear', 'write']);
      expect(JSON.parse(String(saved)).state).toEqual({
        count: 1,
        tail: 2,
        label: 'edited',
      });
    } finally {
      stopCount();
      stopTail();
    }
  });

  test('a setter pair is refused in properties, and its backing field is listed instead (decision 22)', async () => {
    class Profile {
      name = 'anonymous';
      get displayName() {
        return this.name;
      }
      set displayName(value: string) {
        this.name = value;
      }
    }
    const storage = {
      getItem: () => stored({displayName: 'From the setter', name: 'Stored'}),
      setItem: () => {},
      removeItem: () => {},
    };
    expect(() =>
      persist(createClassyStore(new Profile()), {
        name: 'profile',
        properties: ['displayName', 'name'],
        storage,
      }),
    ).toThrow('[persist-option]: displayName');

    const store = createClassyStore(new Profile());
    const handle = persist(store, {
      name: 'profile',
      properties: ['name'],
      storage,
    });
    handles.push(handle);

    await handle.hydrated;

    expect(store.name).toBe('Stored');
  });
});

describe('a restore is all or nothing (decision 23)', () => {
  /** A record whose field `deep` is nested `depth` objects deep. */
  function deepRecord(depth: number) {
    let value = '0';
    for (let level = 0; level < depth; level++) value = `{"a":${value}}`;
    return `{"version":0,"state":{"count":5,"deep":${value}}}`;
  }
  function backing(initial: string | null) {
    const box = {
      saved: initial,
      storage: {
        getItem: () => box.saved,
        setItem: (_name: string, value: string) => {
          box.saved = value;
        },
        removeItem: () => {
          box.saved = null;
        },
      },
    };
    return box;
  }

  // How deep a value can be copied or snapshotted depends on the engine and
  // on how far its code is compiled, so the test sweeps the depths around
  // those limits: whatever the depth, the store can be snapshotted after the
  // read, and a record too deep is reported and replaced by the next save.
  test('path 14: a record too deep to restore is reported as persist-invalid, restores nothing, and the next save replaces it', async () => {
    let refused = 0;
    for (let depth = 10_000; depth <= 40_000; depth += 500) {
      const box = backing(deepRecord(depth));
      const onError = mock(() => {});
      const store = createClassyStore({count: 0, deep: {} as unknown});
      const handle = persist(store, {name: 'k', storage: box.storage, onError});

      expect(() => snapshot(store)).not.toThrow();
      if (onError.mock.calls.length === 0) {
        expect(store.count).toBe(5);
        handle.dispose();
        continue;
      }
      refused++;
      expect(onError).toHaveBeenCalledTimes(1);
      const [error, operation] = onError.mock.calls[0] as unknown as [
        Error,
        string,
      ];
      expect(operation).toBe('parse');
      expect(error.message).toBe('@codebelt/classy-store [persist-invalid]: k');
      expect(store.count).toBe(0);
      expect(snapshot(store).deep).toEqual({});

      store.count = 1;
      await tick();
      expect(box.saved).toBe('{"version":0,"state":{"count":1,"deep":{}}}');
      handle.dispose();
    }
    expect(refused).toBeGreaterThan(0);
  });

  test('the rollback removes a field the store did not have before the restore', () => {
    const data = {count: 0} as {count: number; extra?: number};
    Object.defineProperty(data, 'count', {value: 0, writable: false});
    const store = createClassyStore(data);
    const onError = mock(() => {});
    handles.push(
      persist(store, {
        name: 'k',
        storage: backing(stored({extra: 1, count: 2})).storage,
        properties: ['extra', 'count'],
        onError,
      }),
    );

    expect(onError).toHaveBeenCalledTimes(1);
    expect(Object.hasOwn(store, 'extra')).toBe(false);
    expect(snapshot(store)).toEqual({count: 0});
  });

  test('a write that throws rolls back the fields written before it, touches none after it, and writes nothing back', async () => {
    const data = {a: 0, b: 0, c: {deep: 0}};
    Object.defineProperty(data, 'b', {value: 0, writable: false});
    const store = createClassyStore(data);
    const c = store.c;
    const onError = mock(() => {});
    const box = backing(stored({a: 1, b: 2, c: {deep: 3}}));
    const setItem = spyOn(box.storage, 'setItem');
    handles.push(persist(store, {name: 'k', storage: box.storage, onError}));

    expect(snapshot(store)).toEqual({a: 0, b: 0, c: {deep: 0}});
    expect(store.c).toBe(c);
    await tick();
    expect(setItem).not.toHaveBeenCalled();
    expect(onError).toHaveBeenCalledTimes(1);
    expect(
      ((onError.mock.calls[0] as unknown[])[0] as Error).message,
    ).toContain('[persist-invalid]');
  });

  test('a nested __proto__ key is dropped, and is not saved again', async () => {
    const box = backing(
      '{"version":0,"state":{"prefs":{"__proto__":{"polluted":true},"theme":"dark"}}}',
    );
    const store = createClassyStore({prefs: {theme: 'light'} as object});
    handles.push(persist(store, {name: 'k', storage: box.storage}));

    expect(Reflect.ownKeys(store.prefs)).toEqual(['theme']);
    expect(Object.getPrototypeOf(store.prefs)).toBe(Object.prototype);
    expect((store.prefs as {polluted?: boolean}).polluted).toBeUndefined();

    (store.prefs as {theme: string}).theme = 'blue';
    await tick();
    expect(box.saved).toBe('{"version":0,"state":{"prefs":{"theme":"blue"}}}');
  });

  test('a synchronous subscriber is told once, after the whole record is in', () => {
    const store = createClassyStore({a: 0, b: 0, c: 0});
    const seen: object[] = [];
    subscribe(store, () => seen.push({...snapshot(store)}), {sync: true});
    handles.push(
      persist(store, {
        name: 'k',
        storage: backing(stored({a: 1, b: 2, c: 3})).storage,
      }),
    );

    expect(seen).toEqual([{a: 1, b: 2, c: 3}]);
    expect(Reflect.ownKeys(store)).toEqual(['a', 'b', 'c']);
  });
});

// ── A stored container goes into the live one, in place (R6) ────────────────

describe('a nested store is restored in place, and a plain object or array is replaced (decision 49)', () => {
  function backing(initial: string | null) {
    const box = {
      saved: initial,
      storage: {
        getItem: () => box.saved,
        setItem: (_name: string, value: string) => {
          box.saved = value;
        },
        removeItem: () => {
          box.saved = null;
        },
      },
    };
    return box;
  }

  class Prefs extends ClassyStore {
    theme = 'light';
    size = 12;
    onChange = () => 'callback';
    toggle = () => {
      this.theme = this.theme === 'light' ? 'dark' : 'light';
    };
    get label() {
      return `${this.theme} ${this.size}`;
    }
  }
  class App extends ClassyStore {
    prefs = new Prefs();
    count = 0;
  }

  test('a nested ClassyStore field survives a reload with its methods, its getter and its identity', async () => {
    const box = backing(stored({count: 3, prefs: {theme: 'dark', size: 12}}));
    const app = new App();
    const prefs = app.prefs;
    handles.push(persist(app, {name: 'app', storage: box.storage}));

    expect(app.count).toBe(3);
    expect(app.prefs).toBe(prefs);
    expect(app.prefs).toBeInstanceOf(Prefs);
    expect(app.prefs.theme).toBe('dark');
    expect(app.prefs.label).toBe('dark 12');
    expect(app.prefs.onChange()).toBe('callback');
    app.prefs.toggle();
    expect(prefs.theme).toBe('light');
    await tick();
    expect(JSON.parse(box.saved as string).state).toEqual({
      count: 3,
      prefs: {theme: 'light', size: 12},
    });
  });

  test('a nested plain object and an array are replaced, and an unchanged row keeps its identity', () => {
    const box = backing(
      stored({
        settings: {a: 2, added: {deep: 1}},
        rows: [{id: 1}, {id: 2, done: true}, {id: 3}],
      }),
    );
    const store = createClassyStore({
      settings: {a: 1, gone: true} as Record<string, unknown>,
      rows: [{id: 1}, {id: 2}] as Record<string, unknown>[],
    });
    const {settings, rows} = store;
    const [first, second] = rows;
    const firstSnapshot = snapshot(store).rows[0];
    handles.push(persist(store, {name: 'k', storage: box.storage}));

    expect(store.settings).not.toBe(settings);
    expect({...settings}).toEqual({a: 1, gone: true});
    expect(snapshot(store).settings).toEqual({a: 2, added: {deep: 1}});
    expect(store.rows).not.toBe(rows);
    expect(rows).toHaveLength(2);
    expect(store.rows[0]).toBe(first);
    expect(snapshot(store).rows[0]).toBe(firstSnapshot);
    expect(store.rows[1]).not.toBe(second);
    expect(second.done).toBeUndefined();
    expect(snapshot(store).rows).toEqual([
      {id: 1},
      {id: 2, done: true},
      {id: 3},
    ]);
  });

  test('a nested function field and an own accessor stay', () => {
    const callback = () => 'kept';
    const box = backing(stored({nested: {n: 2, callback: 5, view: 9}}));
    const store = createClassyStore({
      nested: {
        n: 1,
        callback,
        get view() {
          return this.n * 10;
        },
      },
    });
    const {nested} = store;
    handles.push(persist(store, {name: 'k', storage: box.storage}));

    expect(store.nested).toBe(nested);
    expect(nested.n).toBe(2);
    expect(nested.callback()).toBe('kept');
    expect(nested.view).toBe(20);
  });

  test.each([
    ['null', null],
    ['a number', 5],
    ['an array', [1, 2]],
  ])('a field whose stored value is %s replaces the object', (_, value) => {
    const box = backing(stored({field: value}));
    const store = createClassyStore({field: {a: 1} as unknown});
    const held = store.field;
    handles.push(persist(store, {name: 'k', storage: box.storage}));

    expect(store.field).not.toBe(held);
    expect(snapshot(store).field).toEqual(value);
  });

  test('a copy written where the store holds no container has no own __proto__ key at any depth', () => {
    const box = backing(
      '{"version":0,"state":{"empty":{"__proto__":{"x":1},"a":{"__proto__":{"y":1},"b":1}}}}',
    );
    const store = createClassyStore({empty: null as unknown});
    handles.push(persist(store, {name: 'k', storage: box.storage}));

    const empty = store.empty as Record<string, Record<string, unknown>>;
    expect(Reflect.ownKeys(empty)).toEqual(['a']);
    expect(Reflect.ownKeys(empty.a)).toEqual(['b']);
    expect(Object.getPrototypeOf(empty)).toBe(Object.prototype);
  });

  test('a stored object replaces an array, and a frozen object, as a copy', () => {
    const box = backing(stored({list: {a: 1}, frozen: {b: 2}}));
    const store = createClassyStore({
      list: [1] as unknown,
      frozen: Object.freeze({b: 1}) as unknown,
    });
    handles.push(persist(store, {name: 'k', storage: box.storage}));

    expect(Array.isArray(store.list)).toBe(false);
    expect(snapshot(store).list).toEqual({a: 1});
    expect(Object.isFrozen(store.frozen)).toBe(false);
    expect(snapshot(store).frozen).toEqual({b: 2});
  });

  test('a sealed object that would refuse the restore is replaced by a copy', () => {
    const box = backing(stored({sealed: {a: 2, added: 1}}));
    const store = createClassyStore({sealed: {a: 1} as Record<string, number>});
    Object.seal(store.sealed);
    const held = store.sealed;
    handles.push(persist(store, {name: 'k', storage: box.storage}));

    expect(store.sealed).not.toBe(held);
    expect(snapshot(store).sealed).toEqual({a: 2, added: 1});
  });

  test("a transform's Date is written as it is", () => {
    const box = backing(stored({when: 5, range: 7}));
    const store = createClassyStore({
      when: new Date(0),
      range: {from: 0} as unknown,
    });
    const toDate = {
      serialize: (value: unknown) => (value as Date).getTime(),
      deserialize: (value: unknown) => new Date(value as number),
    };
    handles.push(
      persist(store, {
        name: 'k',
        storage: box.storage,
        properties: [
          {key: 'when', ...toDate},
          {key: 'range', ...toDate},
        ],
      }),
    );

    expect(store.when).toBeInstanceOf(Date);
    expect(store.when.getTime()).toBe(5);
    expect(store.range).toBeInstanceOf(Date);
    expect((store.range as Date).getTime()).toBe(7);
  });

  // The shallow merge writes the stored field as it is, so a key the record
  // lacks is deleted from the nested store, as the copy had none.
  test.each([
    ['shallow', 'shallow' as const, 'dark undefined'],
    [
      'a custom merge',
      (persisted: Record<string, unknown>, current: Record<string, unknown>) =>
        ({
          ...current,
          prefs: {...(current.prefs as object), ...(persisted.prefs as object)},
        }) as Record<string, unknown>,
      'dark 12',
    ],
  ])(
    'with the merge option %s, the nested store keeps its identity',
    (_, merge, label) => {
      const box = backing(stored({prefs: {theme: 'dark'}}));
      const app = new App();
      const prefs = app.prefs;
      handles.push(persist(app, {name: 'app', storage: box.storage, merge}));

      expect(app.prefs).toBe(prefs);
      expect(app.prefs.theme).toBe('dark');
      expect(typeof app.prefs.toggle).toBe('function');
      expect(app.prefs.label).toBe(label);
    },
  );

  test('a rollback puts back the object restored in place, as it was', () => {
    const data = {nested: {a: 0, b: 0}, fixed: 0};
    Object.defineProperty(data, 'fixed', {value: 0, writable: false});
    const store = createClassyStore(data);
    const {nested} = store;
    // What something subscribes to is restored in place (decision 49).
    subscribe(nested, () => {});
    const onError = mock(() => {});
    handles.push(
      persist(store, {
        name: 'k',
        storage: backing(stored({nested: {a: 1, c: 1}, fixed: 2})).storage,
        properties: ['nested', 'fixed'],
        onError,
      }),
    );

    expect(onError).toHaveBeenCalledTimes(1);
    expect(store.nested).toBe(nested);
    expect(snapshot(store)).toEqual({nested: {a: 0, b: 0}, fixed: 0});
  });

  test.each([
    ['longer', [{id: 1}, {id: 2}, {id: 3}, {id: 4}]],
    ['shorter', [{id: 9}]],
  ])(
    'a rollback puts back a list restored in place that got %s, with its rows',
    (_, saved) => {
      const data = {rows: [{id: 1}, {id: 2}, {id: 3}], fixed: 0};
      Object.defineProperty(data, 'fixed', {value: 0, writable: false});
      const store = createClassyStore(data);
      const {rows} = store;
      subscribe(rows, () => {});
      const held = [...rows];
      const onError = mock(() => {});
      handles.push(
        persist(store, {
          name: 'k',
          storage: backing(stored({rows: saved, fixed: 2})).storage,
          properties: ['rows', 'fixed'],
          onError,
        }),
      );

      expect(onError).toHaveBeenCalledTimes(1);
      expect(store.rows).toBe(rows);
      expect(rows).toHaveLength(3);
      rows.forEach((row, at) => {
        expect(row).toBe(held[at]);
      });
      expect(snapshot(store).rows).toEqual([{id: 1}, {id: 2}, {id: 3}]);
    },
  );

  test('a storage event from another tab restores the nested store in place', () => {
    const box = backing(stored({count: 1, prefs: {theme: 'light', size: 12}}));
    const app = new App();
    const prefs = app.prefs;
    handles.push(
      persist(app, {name: 'app', storage: box.storage, syncTabs: true}),
    );

    window.dispatchEvent(
      new StorageEvent('storage', {
        key: 'app',
        newValue: stored({count: 2, prefs: {theme: 'dark', size: 14}}),
      }),
    );

    expect(app.count).toBe(2);
    expect(app.prefs).toBe(prefs);
    expect(app.prefs.label).toBe('dark 14');
  });
});
