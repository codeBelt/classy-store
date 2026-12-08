import {afterEach, describe, expect, mock, spyOn, test} from 'bun:test';
import {createClassyStore, snapshot, subscribe} from '../../index';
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
