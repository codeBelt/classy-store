import {afterEach, describe, expect, mock, test} from 'bun:test';
import {createClassyStore} from '../../index';
import type {PersistHandle} from '../index';
import {persist} from '../index';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise;
  });
  return {promise, resolve};
}

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
const stored = (state: Record<string, unknown>, extra: object = {}) =>
  JSON.stringify({version: 0, state, ...extra});
const handles: PersistHandle[] = [];
afterEach(() => {
  for (const handle of handles.splice(0)) handle.dispose();
});

describe('persist reads in flight', () => {
  test.each([
    {trigger: 'save()', second: 0},
    {trigger: 'clear()', second: 0},
    {trigger: 'a record from another tab', second: 5},
  ])(
    '$trigger supersedes every read in flight, not only the latest',
    async ({trigger, second}) => {
      // The first read settles at once: a handle writes only after it has
      // read (decision 21). The next two stay in flight.
      const reads = [
        deferred<string | null>(),
        deferred<string | null>(),
        deferred<string | null>(),
      ];
      reads[0].resolve(null);
      let issued = 0;
      const store = createClassyStore({first: 0, second: 0});
      const handle = persist(store, {
        name: 'draft',
        skipHydration: true,
        syncTabs: true,
        storage: {
          getItem: () => reads[issued++].promise,
          setItem: () => {},
          removeItem: () => {},
        },
      });
      handles.push(handle);
      await handle.rehydrate();
      const older = handle.rehydrate();
      const newer = handle.rehydrate();

      if (trigger === 'save()') {
        await handle.save();
      } else if (trigger === 'clear()') {
        await handle.clear();
      } else {
        globalThis.dispatchEvent(
          new StorageEvent('storage', {
            key: 'draft',
            newValue: stored({second: 5}),
          }),
        );
      }

      // Both reads return records older than what just happened.
      reads[1].resolve(stored({first: 1}));
      reads[2].resolve(stored({first: 2}));
      await Promise.all([older, newer]);

      expect(store.first).toBe(0);
      expect(store.second).toBe(second);
    },
  );

  test('a read still waiting for an earlier write does not touch storage once the handle is disposed', async () => {
    const write = deferred<void>();
    const getItem = mock(() => null);
    const handle = persist(createClassyStore({count: 0}), {
      name: 'draft',
      skipHydration: true,
      storage: {getItem, setItem: () => write.promise, removeItem: () => {}},
    });
    handles.push(handle);
    // A handle writes only after it has read (decision 21).
    await handle.rehydrate();
    const saving = handle.save();
    const reading = handle.rehydrate();

    handle.dispose();
    write.resolve();
    await Promise.all([saving, reading]);

    expect(getItem).toHaveBeenCalledTimes(1);
  });

  test('an explicit save during the first read rejects, and the edit made before it is saved after the read', async () => {
    const read = deferred<string | null>();
    const writes: string[] = [];
    const store = createClassyStore({count: 0});
    const handle = persist(store, {
      name: 'draft',
      storage: {
        getItem: () => read.promise,
        setItem: (_name, value) => {
          writes.push(value);
        },
        removeItem: () => {},
      },
    });
    handles.push(handle);

    store.count = 3;
    await tick(); // The edit now waits for the read before it is saved.
    // Decision 21: save() does not replace a record nobody has read.
    await expect(handle.save()).rejects.toThrow('[persist-unread]');
    read.resolve(stored({count: 1}));
    await handle.hydrated;
    await tick();

    expect(store.count).toBe(3);
    expect(writes.map((value) => JSON.parse(value).state)).toEqual([
      {count: 3},
    ]);
  });

  test('rehydrate() publishes the cleared expiry flag before its read settles', async () => {
    const read = deferred<string | null>();
    const getItem = mock<() => string | null | Promise<string | null>>()
      .mockReturnValueOnce(stored({count: 1}, {expiresAt: 1}))
      .mockReturnValueOnce(read.promise);
    const handle = persist(createClassyStore({count: 0}), {
      name: 'draft',
      skipHydration: true,
      storage: {getItem, setItem: () => {}, removeItem: () => {}},
    });
    handles.push(handle);
    await handle.rehydrate();
    expect(handle.getSnapshot().isExpired).toBe(true);
    const listener = mock(() => {});
    const stop = handle.subscribe(listener);

    const rereading = handle.rehydrate();

    try {
      expect(handle.getSnapshot().isExpired).toBe(false);
      expect(listener).toHaveBeenCalledTimes(1);
    } finally {
      stop();
      read.resolve(null);
      await rereading;
    }
  });
});

describe('a handle writes only after it has read (decision 21)', () => {
  /** A storage with one key; its reads wait for release() when slow. */
  function backing(initial: string | null, slow = false) {
    let read = deferred<void>();
    const box = {
      saved: initial,
      writes: 0,
      release: () => read.resolve(),
      storage: {
        getItem: async () => {
          if (slow) {
            await read.promise;
            read = deferred<void>();
          }
          return box.saved;
        },
        setItem: (_name: string, value: string) => {
          box.writes++;
          box.saved = value;
        },
        removeItem: () => {
          box.saved = null;
        },
      },
    };
    if (!slow) box.storage.getItem = (() => box.saved) as never;
    return box;
  }
  const record = (version: number, state: object) =>
    JSON.stringify({version, state});

  test('a save() before the first read is reported with persist-unread and rejects with the same error', async () => {
    const box = backing(record(0, {count: 5}));
    const onError = mock(() => {});
    const handle = persist(createClassyStore({count: 0}), {
      name: 'k',
      storage: box.storage,
      skipHydration: true,
      onError,
    });
    handles.push(handle);

    const error = await handle.save().catch((caught: unknown) => caught);

    expect((error as Error).message).toBe(
      '@codebelt/classy-store [persist-unread]: k',
    );
    expect(onError).toHaveBeenCalledWith(error, 'write', handle);
    expect(box.writes).toBe(0);
  });

  test('path 8: with skipHydration an edit is kept, wins for its field after rehydrate(), and is saved then', async () => {
    const box = backing(record(0, {count: 5, other: 'a'}));
    const store = createClassyStore({count: 0, other: ''});
    const handle = persist(store, {
      name: 'k',
      storage: box.storage,
      skipHydration: true,
      onError: () => {},
    });
    handles.push(handle);

    store.count = 1;
    await tick();
    await expect(handle.save()).rejects.toThrow('[persist-unread]');
    expect(box.writes).toBe(0);

    await handle.rehydrate();
    await tick();
    expect(store.other).toBe('a');
    expect(store.count).toBe(1);
    expect(box.saved).toBe(record(0, {count: 1, other: 'a'}));
  });

  test('path 8: with skipHydration and a newer record, save() and rehydrate() reject and the record is kept', async () => {
    const box = backing(record(2, {count: 5}));
    const store = createClassyStore({count: 0});
    const handle = persist(store, {
      name: 'k',
      storage: box.storage,
      version: 1,
      skipHydration: true,
      onError: () => {},
    });
    handles.push(handle);

    store.count = 1;
    await tick();
    await expect(handle.save()).rejects.toThrow('[persist-unread]');
    await expect(handle.rehydrate()).rejects.toThrow('[persist-newer]');
    await tick();
    expect(box.saved).toBe(record(2, {count: 5}));
    expect(store.count).toBe(1);
  });

  test.each([
    {
      kind: 'no record',
      initial: null,
      version: 0,
      end: record(0, {a: 1, b: 0}),
    },
    {
      kind: 'a restorable record',
      initial: record(0, {a: 7, b: 7}),
      version: 0,
      end: record(0, {a: 1, b: 7}),
    },
    {
      kind: 'not JSON',
      initial: 'not json',
      version: 0,
      end: record(0, {a: 1, b: 0}),
    },
    {
      kind: 'a lower version, no migrate',
      initial: record(0, {a: 7, b: 7}),
      version: 1,
      end: record(1, {a: 1, b: 0}),
    },
    {
      kind: 'a newer record',
      initial: record(2, {a: 7, b: 7}),
      version: 1,
      end: record(2, {a: 7, b: 7}),
    },
  ])(
    'path 9: an async storage, an edit and a save() during the first read, $kind',
    async ({initial, version, end}) => {
      const box = backing(initial, true);
      const store = createClassyStore({a: 0, b: 0});
      const handle = persist(store, {
        name: 'k',
        storage: box.storage,
        version,
        onError: () => {},
      });
      handles.push(handle);

      store.a = 1;
      await tick();
      await expect(handle.save()).rejects.toThrow('[persist-unread]');
      box.release();
      await handle.hydrated;
      await tick();

      expect(box.saved).toBe(end);
      expect(store.a).toBe(1);
    },
  );

  test('path 9: an async storage whose migrate throws keeps the record through an edit made during the read', async () => {
    const box = backing(record(1, {a: 7}), true);
    const store = createClassyStore({a: 0});
    const handle = persist(store, {
      name: 'k',
      storage: box.storage,
      version: 2,
      migrate: () => {
        throw new Error('bug');
      },
      onError: () => {},
    });
    handles.push(handle);

    store.a = 1;
    await tick();
    box.release();
    await handle.hydrated;
    await tick();

    expect(box.saved).toBe(record(1, {a: 7}));
    expect(box.writes).toBe(0);
  });

  test('path 13: a first read that throws counts as no read, so an edit keeps the record until a read succeeds', async () => {
    const box = backing(record(0, {n: 7}));
    let failing = true;
    const read = box.storage.getItem;
    box.storage.getItem = (() => {
      if (failing) throw new Error('read failed');
      return read();
    }) as never;
    const onError = mock(() => {});
    const store = createClassyStore({n: 0});
    const handle = persist(store, {name: 'k', storage: box.storage, onError});
    handles.push(handle);
    expect(onError).toHaveBeenCalledTimes(1);

    store.n = 1;
    await tick();
    expect(box.saved).toBe(record(0, {n: 7}));
    await expect(handle.save()).rejects.toThrow('[persist-unread]');

    failing = false;
    await handle.rehydrate();
    await tick();
    // The edit wins for its field and is saved once something was read.
    expect(box.saved).toBe(record(0, {n: 1}));
  });

  test('a save() during a later read replaces the save an edit made meanwhile was waiting for', async () => {
    const read = deferred<string | null>();
    let reads = 0;
    const writes: string[] = [];
    const store = createClassyStore({count: 0});
    const handle = persist(store, {
      name: 'k',
      storage: {
        getItem: () => (reads++ === 0 ? null : read.promise),
        setItem: (_name: string, value: string) => {
          writes.push(value);
        },
        removeItem: () => {},
      },
    });
    handles.push(handle);

    const rereading = handle.rehydrate();
    store.count = 3;
    await tick(); // The edit waits for the read before it is saved.
    await handle.save();
    read.resolve(record(0, {count: 1}));
    await rereading;
    await tick();

    expect(store.count).toBe(3);
    expect(writes).toEqual([record(0, {count: 3})]);
  });

  test('clear() works before the first read, and the handle writes after it', async () => {
    const box = backing(record(0, {n: 7}));
    const store = createClassyStore({n: 0});
    const handle = persist(store, {
      name: 'k',
      storage: box.storage,
      skipHydration: true,
    });
    handles.push(handle);

    await handle.clear();
    expect(box.saved).toBeNull();
    store.n = 2;
    await tick();
    expect(box.saved).toBe(record(0, {n: 2}));
  });
});
