import {
  afterEach,
  describe,
  expect,
  type Mock,
  mock,
  spyOn,
  test,
} from 'bun:test';
import {createClassyStore} from '../../index';
import type {PersistHandle, StorageAdapter} from '../index';
import {persist} from '../index';

const storage: StorageAdapter = {
  getItem: () => null,
  setItem: () => {},
  removeItem: () => {},
};
const handles: PersistHandle[] = [];
const spies: Mock<(...args: never[]) => unknown>[] = [];
afterEach(() => {
  for (const handle of handles.splice(0)) handle.dispose();
  for (const spy of spies.splice(0)) spy.mockRestore();
});

/**
 * Stands in for the global scope's listener list, so a test can see which
 * `storage` listeners persist() leaves registered and deliver an event itself.
 */
function trackStorageListeners() {
  const listeners = new Set<EventListener>();
  spies.push(
    spyOn(globalThis, 'addEventListener').mockImplementation(
      (type: string, listener: EventListenerOrEventListenerObject | null) => {
        if (type === 'storage' && typeof listener === 'function')
          listeners.add(listener);
      },
    ),
    spyOn(globalThis, 'removeEventListener').mockImplementation(
      (type: string, listener: EventListenerOrEventListenerObject | null) => {
        if (type === 'storage' && typeof listener === 'function')
          listeners.delete(listener);
      },
    ),
  );
  return listeners;
}

describe('persist storage listener', () => {
  test('dispose() removes the storage listener that syncTabs registered', () => {
    const listeners = trackStorageListeners();
    const handle = persist(createClassyStore({count: 0}), {
      name: 'draft',
      storage,
      skipHydration: true,
      syncTabs: true,
    });
    handles.push(handle);
    expect(listeners.size).toBe(1);

    handle.dispose();

    expect(listeners.size).toBe(0);
  });

  test('a storage event that still reaches a disposed handle is ignored', async () => {
    const listeners = trackStorageListeners();
    const store = createClassyStore({count: 0});
    const handle = persist(store, {
      name: 'draft',
      storage,
      skipHydration: true,
      syncTabs: true,
    });
    handles.push(handle);
    // Before the first rehydrate() an event is ignored anyway (R3).
    await handle.rehydrate();
    // Some event targets, happy-dom among them, still call a listener that
    // was removed while the event was being delivered.
    const registered = [...listeners];
    expect(registered).toHaveLength(1);
    handle.dispose();

    for (const deliver of registered) {
      deliver(
        new StorageEvent('storage', {
          key: 'draft',
          newValue: JSON.stringify({version: 0, state: {count: 9}}),
        }),
      );
    }

    expect(store.count).toBe(0);
  });

  test('without syncTabs, persist() and dispose() work where the global scope has no listener API', () => {
    const unavailable = () => {
      throw new TypeError('not available in this runtime');
    };
    spies.push(
      spyOn(globalThis, 'addEventListener').mockImplementation(unavailable),
      spyOn(globalThis, 'removeEventListener').mockImplementation(unavailable),
    );
    const handle = persist(createClassyStore({count: 0}), {
      name: 'draft',
      storage,
      skipHydration: true,
    });
    handles.push(handle);

    expect(() => handle.dispose()).not.toThrow();
    expect(handle.getSnapshot().isDisposed).toBe(true);
  });
});

describe('a record from another tab (decision 21)', () => {
  const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
  const record = (version: number, state: object) =>
    JSON.stringify({version, state});
  function shared(initial: string | null) {
    const backing: {saved: string | null; storage: StorageAdapter} = {
      saved: initial,
      storage: {
        getItem: () => backing.saved,
        setItem: (_name: string, value: string) => {
          backing.saved = value;
        },
        removeItem: () => {
          backing.saved = null;
        },
      } as StorageAdapter,
    };
    return backing;
  }
  const arrive = (newValue: string | null) =>
    globalThis.dispatchEvent(new StorageEvent('storage', {key: 'k', newValue}));

  test('path 7 with syncTabs: a newer record that arrives stops an older tab from writing over it', async () => {
    const backing = shared(record(1, {old: 3}));
    const onError = mock(() => {});
    const older = createClassyStore({old: 0});
    handles.push(
      persist(older, {
        name: 'k',
        storage: backing.storage,
        version: 1,
        syncTabs: true,
        onError,
      }),
    );
    expect(older.old).toBe(3);

    // The newer tab migrates, edits and writes; its event reaches the older one.
    const newer = createClassyStore({n: 0});
    handles.push(
      persist(newer, {
        name: 'k',
        storage: backing.storage,
        version: 2,
        migrate: (state) => ({n: state.old}),
      }),
    );
    newer.n = 4;
    await tick();
    arrive(backing.saved);
    expect(onError).toHaveBeenCalledTimes(1);
    expect((onError.mock.calls[0] as unknown as [Error])[0].message).toBe(
      '@codebelt/classy-store [persist-newer]: k',
    );

    older.old = 99;
    await tick();
    expect(backing.saved).toBe(record(2, {n: 4}));
    await expect(handles[0].save()).rejects.toThrow('[persist-newer]');
  });

  test('a custom adapter cannot tell which area was cleared, and keeps its record', async () => {
    const backing = shared(record(2, {n: 7}));
    const store = createClassyStore({n: 0});
    handles.push(
      persist(store, {
        name: 'k',
        storage: backing.storage,
        version: 1,
        syncTabs: true,
        onError: () => {},
      }),
    );
    globalThis.dispatchEvent(
      new StorageEvent('storage', {
        key: null,
        newValue: null,
        storageArea: localStorage,
      }),
    );
    store.n = 1;
    await tick();
    expect(backing.saved).toBe(record(2, {n: 7}));
  });

  test('a blocked handle writes again when another tab clears the whole storage area', async () => {
    localStorage.setItem('k', record(2, {n: 7}));
    const store = createClassyStore({n: 0});
    handles.push(
      persist(store, {
        name: 'k',
        storage: localStorage,
        version: 1,
        syncTabs: true,
        onError: () => {},
      }),
    );
    const clearedArea = (storageArea: Storage) =>
      globalThis.dispatchEvent(
        new StorageEvent('storage', {key: null, newValue: null, storageArea}),
      );

    // The other area says nothing about this record.
    clearedArea(sessionStorage);
    store.n = 1;
    await tick();
    expect(localStorage.getItem('k')).toBe(record(2, {n: 7}));

    localStorage.clear();
    clearedArea(localStorage);
    store.n = 2;
    await tick();
    expect(localStorage.getItem('k')).toBe(record(1, {n: 2}));
    localStorage.clear();
  });

  test.each([
    ['its removal', null],
    ['a record with nothing to keep', 'not json'],
    ['a record it can restore', record(1, {n: 5})],
  ])(
    'a blocked handle writes again when %s arrives from another tab',
    async (_name, next) => {
      const backing = shared(record(2, {n: 7}));
      const store = createClassyStore({n: 0});
      handles.push(
        persist(store, {
          name: 'k',
          storage: backing.storage,
          version: 1,
          syncTabs: true,
          onError: () => {},
        }),
      );
      store.n = 1;
      await tick();
      expect(backing.saved).toBe(record(2, {n: 7}));

      backing.saved = next;
      arrive(next);
      store.n = 2;
      await tick();
      expect(backing.saved).toBe(record(1, {n: 2}));
    },
  );
});

describe('a record from another tab is never written back (decision 24)', () => {
  const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

  test.each([
    {
      name: 'path 15: a lower version, migrated',
      record: JSON.stringify({version: 1, state: {old: 4}}),
      n: 4,
    },
    {
      name: 'a record without expiresAt, with a finite expireIn',
      record: JSON.stringify({version: 2, state: {n: 5}}),
      n: 5,
    },
  ])('$name', async ({record, n}) => {
    let writes = 0;
    const store = createClassyStore({n: 0});
    handles.push(
      persist(store, {
        name: 'k',
        storage: {...storage, setItem: () => void writes++},
        version: 2,
        expireIn: 1000,
        migrate: (state) => ({n: state.old}),
        syncTabs: true,
      }),
    );
    await tick();

    globalThis.dispatchEvent(
      new StorageEvent('storage', {key: 'k', newValue: record}),
    );
    await tick();

    expect(store.n).toBe(n);
    expect(writes).toBe(0);
  });
});

describe('a storage event from another storage area (decision 25)', () => {
  const record = (n: number) => JSON.stringify({version: 0, state: {n}});
  afterEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });
  const deliver = (storageArea: Storage | null, newValue: string) =>
    globalThis.dispatchEvent(
      new StorageEvent('storage', {key: 'k', newValue, storageArea}),
    );

  test('with a Storage as storage, an event from another area changes nothing', () => {
    const store = createClassyStore({n: 0});
    handles.push(
      persist(store, {name: 'k', storage: localStorage, syncTabs: true}),
    );
    sessionStorage.setItem('k', record(5));

    deliver(sessionStorage, record(5));

    expect(store.n).toBe(0);
  });

  test('with a Storage as storage, an event from that area is applied', () => {
    const store = createClassyStore({n: 0});
    handles.push(
      persist(store, {name: 'k', storage: localStorage, syncTabs: true}),
    );
    localStorage.setItem('k', record(6));

    deliver(localStorage, record(6));

    expect(store.n).toBe(6);
  });

  test('an event without storageArea is applied', () => {
    const store = createClassyStore({n: 0});
    handles.push(
      persist(store, {name: 'k', storage: localStorage, syncTabs: true}),
    );

    deliver(null, record(7));

    expect(store.n).toBe(7);
  });

  test('with a storage that is not a Storage, an event from any area is applied', () => {
    const store = createClassyStore({n: 0});
    handles.push(
      persist(store, {
        name: 'k',
        storage: {
          getItem: (name) => localStorage.getItem(name),
          setItem: (name, value) => localStorage.setItem(name, value),
          removeItem: (name) => localStorage.removeItem(name),
        },
        syncTabs: true,
      }),
    );
    sessionStorage.setItem('k', record(8));

    deliver(sessionStorage, record(8));

    expect(store.n).toBe(8);
  });

  test('where there is no Storage, an event with a storageArea is applied', () => {
    const scope = globalThis as {Storage?: unknown};
    const {Storage: native} = scope;
    const store = createClassyStore({n: 0});
    handles.push(
      persist(store, {
        name: 'k',
        storage: {...storage, getItem: () => null},
        syncTabs: true,
      }),
    );
    sessionStorage.setItem('k', record(4));
    const event = new StorageEvent('storage', {
      key: 'k',
      newValue: record(4),
      storageArea: sessionStorage,
    });
    scope.Storage = undefined;
    try {
      globalThis.dispatchEvent(event);
    } finally {
      scope.Storage = native;
    }

    expect(store.n).toBe(4);
  });

  test('the removal of the record in another area does not let a blocked handle write', async () => {
    localStorage.setItem('k', JSON.stringify({version: 2, state: {n: 9}}));
    const store = createClassyStore({n: 0});
    handles.push(
      persist(store, {
        name: 'k',
        storage: localStorage,
        version: 1,
        syncTabs: true,
        onError: () => {},
      }),
    );

    globalThis.dispatchEvent(
      new StorageEvent('storage', {
        key: 'k',
        newValue: null,
        storageArea: sessionStorage,
      }),
    );
    store.n = 1;
    await new Promise<void>((resolve) => setTimeout(resolve, 0));

    expect(localStorage.getItem('k')).toBe(
      JSON.stringify({version: 2, state: {n: 9}}),
    );
  });
});

describe('with skipHydration, a storage event before the first rehydrate() changes nothing (R3)', () => {
  const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
  const record = (state: object) => JSON.stringify({version: 0, state});
  function shared(initial: string | null) {
    const backing: {
      saved: string | null;
      writes: number;
      storage: StorageAdapter;
    } = {
      saved: initial,
      writes: 0,
      storage: {
        getItem: () => backing.saved,
        setItem: (_name: string, value: string) => {
          backing.saved = value;
          backing.writes++;
        },
        removeItem: () => {
          backing.saved = null;
        },
      } as StorageAdapter,
    };
    return backing;
  }
  const arrive = (newValue: string | null) =>
    globalThis.dispatchEvent(new StorageEvent('storage', {key: 'k', newValue}));

  test.each([
    ['a record', record({a: 9})],
    ['a removal', null],
  ])(
    'an event with %s restores nothing and turns no saving on, and rehydrate() then reads the storage as it is',
    async (_, newValue) => {
      const backing = shared(record({a: 5}));
      const store = createClassyStore({a: 1, b: 1});
      const handle = persist(store, {
        name: 'k',
        storage: backing.storage,
        skipHydration: true,
        syncTabs: true,
      });
      handles.push(handle);

      backing.saved = newValue;
      arrive(newValue);
      expect(store.a).toBe(1);
      expect(handle.isHydrated).toBe(false);
      expect(handle.getSnapshot().lastError).toBeNull();
      store.b = 2;
      await tick();
      expect(backing.writes).toBe(0);
      await expect(handle.save()).rejects.toThrow('[persist-unread]');
      expect(backing.saved).toBe(newValue);

      backing.saved = record({a: 7});
      await handle.rehydrate();
      expect(store.a).toBe(7);
      expect(store.b).toBe(2);
      await tick();
      expect(backing.saved).toBe(record({a: 7, b: 2}));
    },
  );

  test('an event that arrives while the first read is in flight turns saving on', async () => {
    let finishRead!: (value: string | null) => void;
    const backing = shared(null);
    backing.storage.getItem = () =>
      new Promise<string | null>((resolve) => {
        finishRead = resolve;
      });
    const store = createClassyStore({a: 1});
    const handle = persist(store, {
      name: 'k',
      storage: backing.storage,
      syncTabs: true,
    });
    handles.push(handle);

    arrive(record({a: 9}));
    expect(store.a).toBe(9);
    store.a = 10;
    await tick();
    finishRead(record({a: 2}));
    await handle.hydrated;
    await tick();

    expect(store.a).toBe(10);
    expect(backing.saved).toBe(record({a: 10}));
  });

  test('an event after rehydrate() acts as it does without skipHydration', async () => {
    const backing = shared(null);
    const store = createClassyStore({a: 1});
    const handle = persist(store, {
      name: 'k',
      storage: backing.storage,
      skipHydration: true,
      syncTabs: true,
    });
    handles.push(handle);
    await handle.rehydrate();

    arrive(record({a: 9}));

    expect(store.a).toBe(9);
    expect(backing.writes).toBe(0);
  });
});
