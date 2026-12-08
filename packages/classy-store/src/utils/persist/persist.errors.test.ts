import {afterEach, describe, expect, mock, spyOn, test} from 'bun:test';
import {createClassyStore} from '../../core/core';
import {persist} from './persist';
import type {PersistHandle, StorageAdapter} from './persist.types';

const handles: PersistHandle[] = [];
const storage: StorageAdapter = {
  getItem: () => null,
  setItem: () => {},
  removeItem: () => {},
};
const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return {promise, resolve, reject};
}

afterEach(() => {
  for (const handle of handles.splice(0)) handle.dispose();
});

describe('persistence error propagation', () => {
  test.each([
    {
      description: 'save',
      method: 'save' as const,
      adapter: 'setItem',
      operation: 'write',
    },
    {
      description: 'clear',
      method: 'clear' as const,
      adapter: 'removeItem',
      operation: 'remove',
    },
    {
      description: 'rehydrate',
      method: 'rehydrate' as const,
      adapter: 'getItem',
      operation: 'read',
    },
  ])(
    '$description preserves a synchronous adapter failure when onError throws',
    async ({method, adapter, operation}) => {
      const failure = new Error('adapter failure');
      const reporting = new Error('reporting failure');
      const onError = mock(() => {
        throw reporting;
      });
      const logged = spyOn(console, 'error').mockImplementation(() => {});
      const handle = persist(createClassyStore({count: 0}), {
        name: 'qa-synchronous-error',
        skipHydration: true,
        storage: {
          ...storage,
          [adapter]: () => {
            throw failure;
          },
        },
        onError,
      });
      handles.push(handle);
      // A handle writes only after it has read (decision 21).
      if (method === 'save') await handle.rehydrate();
      try {
        await expect(handle[method]()).rejects.toBe(failure);
        expect(logged).toHaveBeenCalledWith(reporting);
      } finally {
        logged.mockRestore();
      }
      expect(onError).toHaveBeenCalledTimes(1);
      expect(onError).toHaveBeenCalledWith(failure, operation, handle);
      expect(handle.getSnapshot().lastError).toEqual({
        error: failure,
        operation,
      });
    },
  );

  test('an issued save rejects after disposal without reporting or starting queued work', async () => {
    const pending = deferred<void>();
    const failure = new Error('late adapter failure');
    const onError = mock(() => {});
    const removeItem = mock(() => {});
    const handle = persist(createClassyStore({count: 0}), {
      name: 'qa-disposed-error',
      skipHydration: true,
      storage: {...storage, setItem: () => pending.promise, removeItem},
      onError,
    });
    handles.push(handle);
    // A handle writes only after it has read (decision 21).
    await handle.rehydrate();
    const saving = handle.save().catch((error: unknown) => error);
    const clearing = handle.clear().catch((error: unknown) => error);
    handle.dispose();
    const disposedStatus = handle.getSnapshot();
    pending.reject(failure);
    expect(await saving).toBe(failure);
    expect(await clearing).toBeInstanceOf(Error);
    expect(handle.getSnapshot()).toBe(disposedStatus);
    expect(removeItem).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
  });

  test('a failed expiration removal rejects hydration and releases a queued save', async () => {
    const removal = deferred<void>();
    const removalStarted = deferred<void>();
    const failure = new Error('expiration removal failed');
    const onError = mock(() => {});
    const setItem = mock((_name: string, _value: string) => {});
    const store = createClassyStore({count: 0});
    const handle = persist(store, {
      name: 'qa-expiration-queue',
      skipHydration: true,
      clearOnExpire: true,
      debounce: 1000,
      storage: {
        getItem: () => JSON.stringify({version: 0, state: {}, expiresAt: 1}),
        setItem,
        removeItem: () => {
          removalStarted.resolve();
          return removal.promise;
        },
      },
      onError,
    });
    handles.push(handle);
    const hydration = handle.rehydrate().catch((error: unknown) => error);
    await removalStarted.promise;
    await tick();
    store.count = 3;
    await tick();
    const saving = handle.save();
    expect(setItem).not.toHaveBeenCalled();
    removal.reject(failure);
    expect(await hydration).toBe(failure);
    await saving;
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledWith(failure, 'remove', handle);
    expect(setItem).toHaveBeenCalledTimes(1);
    expect(JSON.parse(setItem.mock.calls[0][1]).state.count).toBe(3);
    expect(handle.getSnapshot().lastError).toBeNull();
  });

  test('a read failure superseded by clear settles without overwriting newer status', async () => {
    const reading = deferred<string | null>();
    const onError = mock(() => {});
    const store = createClassyStore({count: 3});
    const handle = persist(store, {
      name: 'qa-obsolete-error',
      skipHydration: true,
      storage: {...storage, getItem: () => reading.promise},
      onError,
    });
    handles.push(handle);
    const hydration = handle.rehydrate();
    await handle.clear();
    reading.reject(new Error('obsolete read'));
    await expect(hydration).resolves.toBeUndefined();
    expect(onError).not.toHaveBeenCalled();
    expect(handle.getSnapshot()).toMatchObject({
      isHydrated: true,
      lastError: null,
    });
    expect(store.count).toBe(3);
  });

  test('automatic serialization failure reports once and a later explicit save recovers', async () => {
    let failing = true;
    const failure = new Error('serialization failed');
    const setItem = mock(() => {});
    const onError = mock(() => {});
    const store = createClassyStore({count: 0});
    const handle = persist(store, {
      name: 'qa-automatic-serialization',
      skipHydration: true,
      storage: {...storage, setItem},
      properties: [
        {
          key: 'count',
          serialize: (value) => {
            if (failing) throw failure;
            return value;
          },
          deserialize: Number,
        },
      ],
      onError,
    });
    handles.push(handle);
    // A handle writes only after it has read (decision 21).
    await handle.rehydrate();
    store.count = 4;
    await tick();
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledWith(failure, 'write', handle);
    expect(setItem).not.toHaveBeenCalled();
    failing = false;
    await handle.save();
    expect(setItem).toHaveBeenCalledTimes(1);
    expect(handle.getSnapshot().lastError).toBeNull();
  });
});

/** A storage with one key, synchronous or returning promises. */
function memory(initial?: object | string, async = false) {
  let saved: string | null =
    initial === undefined
      ? null
      : typeof initial === 'string'
        ? initial
        : JSON.stringify(initial);
  const later = <T>(value: T) => (async ? Promise.resolve(value) : value);
  const backing = {
    writes: 0,
    get saved() {
      return saved;
    },
    set saved(value: string | null) {
      saved = value;
    },
    get record() {
      return saved === null ? null : JSON.parse(saved);
    },
    storage: {
      getItem: () => later(saved),
      setItem: (_name: string, value: string) => {
        backing.writes++;
        saved = value;
        return later(undefined);
      },
      removeItem: () => {
        saved = null;
        return later(undefined);
      },
    } as StorageAdapter,
  };
  return backing;
}
const record = (version: number, state: object, more: object = {}) => ({
  version,
  state,
  ...more,
});
const thenKey = ['th', 'en'].join('');
const upgrade = (state: Record<string, unknown>) => ({n: state.old});
const settle = (promise: Promise<unknown>) =>
  promise.then(
    () => 'resolved',
    (error: unknown) => error,
  );

describe('stored records persist cannot use (decision 21)', () => {
  test('path 1: a first install saves the first edit', async () => {
    const backing = memory();
    const onError = mock(() => {});
    const store = createClassyStore({n: 0});
    handles.push(
      persist(store, {
        name: 'k',
        storage: backing.storage,
        version: 2,
        onError,
      }),
    );
    store.n = 1;
    await tick();
    expect(backing.record).toEqual(record(2, {n: 1}));
    expect(onError).not.toHaveBeenCalled();
  });

  test('path 3: a migrate that throws keeps the record through an edit and save(), for a corrected release', async () => {
    const backing = memory(record(1, {old: 7}));
    const bug = new Error('bug');
    const onError = mock(() => {});
    const broken = createClassyStore({n: 0});
    const handle = persist(broken, {
      name: 'k',
      storage: backing.storage,
      version: 2,
      migrate: () => {
        throw bug;
      },
      onError,
    });
    handles.push(handle);
    expect(onError).toHaveBeenCalledWith(bug, 'parse', handle);
    expect(handle.getSnapshot().lastError).toEqual({
      error: bug,
      operation: 'parse',
    });

    broken.n = 5;
    await tick();
    expect(backing.record).toEqual(record(1, {old: 7}));
    // An edit does not repeat the report.
    expect(onError).toHaveBeenCalledTimes(1);

    expect(await settle(handle.save())).toBe(bug);
    expect(onError).toHaveBeenLastCalledWith(bug, 'write', handle);
    expect(backing.writes).toBe(0);
    handle.dispose();

    const fixed = createClassyStore({n: 0});
    handles.push(
      persist(fixed, {
        name: 'k',
        storage: backing.storage,
        version: 3,
        migrate: upgrade,
      }),
    );
    expect(fixed.n).toBe(7);
  });

  test('path 4: a migrate that drops a field without throwing keeps the record until the first edit, which loses the field', async () => {
    const backing = memory(record(1, {old: 7, keep: 'x'}));
    const store = createClassyStore({n: 0, keep: ''});
    handles.push(
      persist(store, {
        name: 'k',
        storage: backing.storage,
        version: 2,
        migrate: upgrade,
      }),
    );
    await tick();
    expect(backing.record).toEqual(record(1, {old: 7, keep: 'x'}));

    store.n++;
    await tick();
    // One of the two losses that stay: the library cannot tell the result is wrong.
    expect(backing.record).toEqual(record(2, {n: 8, keep: ''}));
  });

  test.each([
    ['returns null', () => null],
    ['returns an array', () => []],
    ['returns a rejected promise', () => Promise.reject(new Error('late'))],
    // A plain object can still be a thenable; the key is built so that the
    // linter, which warns against such an object, lets the test make one.
    [
      'returns a plain object with a then method',
      () => ({[thenKey]() {}, n: 1}),
    ],
  ])(
    'paths 4b and 4c: a migrate that %s keeps the record and reports persist-not-plain',
    async (_name, migrate) => {
      const backing = memory(record(1, {old: 7}));
      const onError = mock(() => {});
      const unhandled = mock(() => {});
      process.on('unhandledRejection', unhandled);
      try {
        const store = createClassyStore({n: 0});
        const handle = persist(store, {
          name: 'k',
          storage: backing.storage,
          version: 2,
          migrate: migrate as never,
          onError,
        });
        handles.push(handle);
        store.n = 9;
        await tick();
        await tick();

        expect(backing.record).toEqual(record(1, {old: 7}));
        expect(onError).toHaveBeenCalledTimes(1);
        const [error, operation] = onError.mock.calls[0] as unknown as [
          Error,
          string,
        ];
        expect(operation).toBe('parse');
        expect(error.message).toBe(
          '@codebelt/classy-store [persist-not-plain]: k',
        );
        expect(unhandled).not.toHaveBeenCalled();
      } finally {
        process.off('unhandledRejection', unhandled);
      }
    },
  );

  test.each([
    [
      'throws',
      () => {
        throw new Error('merge bug');
      },
      'merge bug',
    ],
    [
      'returns null',
      () => null,
      '@codebelt/classy-store [persist-not-plain]: k',
    ],
    [
      'returns a promise',
      () => Promise.resolve({n: 1}),
      '@codebelt/classy-store [persist-not-plain]: k',
    ],
  ])(
    'path 4e: a merge that %s keeps the record',
    async (_name, merge, message) => {
      const backing = memory(record(0, {n: 7}));
      const onError = mock(() => {});
      const store = createClassyStore({n: 0});
      handles.push(
        persist(store, {
          name: 'k',
          storage: backing.storage,
          merge: merge as never,
          onError,
        }),
      );
      store.n = 9;
      await tick();

      expect(store.n).toBe(9);
      expect(backing.record).toEqual(record(0, {n: 7}));
      expect(onError).toHaveBeenCalledTimes(1);
      expect((onError.mock.calls[0] as unknown as [Error])[0].message).toBe(
        message,
      );
    },
  );

  test('a deserialize that throws keeps the record', async () => {
    const backing = memory(record(0, {n: 7}));
    const bug = new Error('deserialize bug');
    const onError = mock(() => {});
    const store = createClassyStore({n: 0});
    handles.push(
      persist(store, {
        name: 'k',
        storage: backing.storage,
        properties: [
          {
            key: 'n',
            serialize: (value) => value,
            deserialize: () => {
              throw bug;
            },
          },
        ],
        onError,
      }),
    );
    store.n = 9;
    await tick();

    expect(backing.record).toEqual(record(0, {n: 7}));
    expect(onError).toHaveBeenCalledWith(bug, 'parse', expect.anything());
  });

  test('path 5: a version raised with no migrate drops the old record in silence', async () => {
    const backing = memory(record(1, {n: 7}));
    const onError = mock(() => {});
    const store = createClassyStore({n: 0});
    const handle = persist(store, {
      name: 'k',
      storage: backing.storage,
      version: 2,
      onError,
    });
    handles.push(handle);
    expect(store.n).toBe(0);
    expect(backing.record).toEqual(record(1, {n: 7}));

    store.n = 1;
    await tick();
    expect(backing.record).toEqual(record(2, {n: 1}));
    expect(onError).not.toHaveBeenCalled();
    expect(handle.getSnapshot().lastError).toBeNull();
  });

  test('path 6: after a rollback, a newer record is reported, not migrated and kept', async () => {
    const backing = memory(record(2, {n: 7, extra: true}));
    const onError = mock(() => {});
    const migrate = mock(upgrade);
    const store = createClassyStore({n: 0});
    const handle = persist(store, {
      name: 'k',
      storage: backing.storage,
      version: 1,
      migrate,
      onError,
    });
    handles.push(handle);
    await tick();

    expect(migrate).not.toHaveBeenCalled();
    expect(store.n).toBe(0);
    expect(backing.record).toEqual(record(2, {n: 7, extra: true}));
    const [error, operation, passed] = onError.mock.calls[0] as unknown as [
      Error,
      string,
      PersistHandle,
    ];
    expect(error.message).toBe('@codebelt/classy-store [persist-newer]: k');
    expect(operation).toBe('parse');
    expect(passed).toBe(handle);
  });

  test('path 6: after a rollback, an edit, save() and rehydrate() keep the newer record', async () => {
    const backing = memory(record(2, {n: 7}));
    const onError = mock(() => {});
    const store = createClassyStore({n: 0});
    const handle = persist(store, {
      name: 'k',
      storage: backing.storage,
      version: 1,
      migrate: upgrade,
      onError,
    });
    handles.push(handle);
    const newer = handle.getSnapshot().lastError?.error as Error;

    store.n = 1;
    await tick();
    const saved = await settle(handle.save());
    const reread = await settle(handle.rehydrate());

    expect(saved).toBe(newer);
    expect(reread).toBeInstanceOf(Error);
    expect((reread as Error).message).toBe(
      '@codebelt/classy-store [persist-newer]: k',
    );
    expect(onError.mock.calls.map((call) => (call as unknown[])[1])).toEqual([
      'parse',
      'write',
      'parse',
    ]);
    expect(backing.record).toEqual(record(2, {n: 7}));
    // The edit stays in the store, unsaved.
    expect(store.n).toBe(1);
    expect(handle.getSnapshot().lastError?.operation).toBe('parse');
  });

  test('path 7c: an older build opened after a newer one wrote keeps the newer record through an edit', async () => {
    const backing = memory();
    const newer = createClassyStore({n: 0});
    const v2 = persist(newer, {
      name: 'k',
      storage: backing.storage,
      version: 2,
    });
    newer.n = 4;
    await tick();
    v2.dispose();

    const onError = mock(() => {});
    const older = createClassyStore({n: 0});
    handles.push(
      persist(older, {
        name: 'k',
        storage: backing.storage,
        version: 1,
        onError,
      }),
    );
    older.n = 99;
    await tick();

    expect(backing.record).toEqual(record(2, {n: 4}));
    expect(onError).toHaveBeenCalledTimes(1);
  });

  test('path 7 without syncTabs: an older tab that read before the newer one wrote replaces the newer record (a loss that stays)', async () => {
    const backing = memory(record(1, {old: 3}));
    const older = createClassyStore({old: 0});
    handles.push(
      persist(older, {name: 'k', storage: backing.storage, version: 1}),
    );
    const newer = createClassyStore({n: 0});
    handles.push(
      persist(newer, {
        name: 'k',
        storage: backing.storage,
        version: 2,
        migrate: upgrade,
      }),
    );
    newer.n = 4;
    await tick();
    expect(backing.record).toEqual(record(2, {n: 4}));

    older.old = 99;
    await tick();
    expect(backing.record).toEqual(record(1, {old: 99}));
  });

  test('path 10: an expired record of a newer version is expired, not reported, and replaced by the next save', async () => {
    const backing = memory(record(2, {n: 7}, {expiresAt: 1}));
    const onError = mock(() => {});
    const store = createClassyStore({n: 0});
    const handle = persist(store, {
      name: 'k',
      storage: backing.storage,
      version: 1,
      onError,
    });
    handles.push(handle);
    expect(handle.isExpired).toBe(true);

    store.n = 1;
    await tick();
    expect(backing.record).toEqual(record(1, {n: 1}));
    expect(onError).not.toHaveBeenCalled();
  });

  test.each([
    {kind: 'not JSON', initial: 'not json', async: false},
    {kind: 'not JSON', initial: 'not json', async: true},
    {kind: 'newer', initial: record(2, {n: 7}), async: false},
    {kind: 'newer', initial: record(2, {n: 7}), async: true},
  ])(
    'path 11: clear() from onError, a record $kind, async storage $async',
    async ({initial, async}) => {
      const backing = memory(initial, async);
      const store = createClassyStore({n: 0});
      const onError = mock(
        (_error: unknown, _operation: unknown, handle: PersistHandle) => {
          void handle.clear();
        },
      );
      const handle = persist(store, {
        name: 'k',
        storage: backing.storage,
        version: 1,
        onError,
      });
      handles.push(handle);
      await handle.hydrated;
      await tick();
      expect(backing.saved).toBeNull();

      store.n = 3;
      await tick();
      await tick();
      expect(backing.record).toEqual(record(1, {n: 3}));
      expect(onError).toHaveBeenCalledTimes(1);
    },
  );

  test('path 12: a handle facing a newer record writes again only after clear()', async () => {
    const backing = memory(record(2, {n: 7}));
    const onError = mock(() => {});
    const store = createClassyStore({n: 0});
    const handle = persist(store, {
      name: 'k',
      storage: backing.storage,
      version: 1,
      onError,
    });
    handles.push(handle);

    store.n = 1;
    await tick();
    expect(onError).toHaveBeenCalledTimes(1);
    await expect(handle.save()).rejects.toThrow('[persist-newer]');
    await expect(handle.rehydrate()).rejects.toThrow('[persist-newer]');
    expect(backing.record).toEqual(record(2, {n: 7}));
    expect(handle.getSnapshot().lastError).not.toBeNull();

    await handle.clear();
    expect(handle.getSnapshot().lastError).toBeNull();
    store.n = 2;
    await tick();
    expect(backing.record).toEqual(record(1, {n: 2}));
  });

  test('path 12b: a rehydrate() that restores lets the handle write again, and restores over an edit made meanwhile', async () => {
    const backing = memory(record(2, {n: 7}));
    const store = createClassyStore({n: 0});
    const handle = persist(store, {
      name: 'k',
      storage: backing.storage,
      version: 1,
      onError: () => {},
    });
    handles.push(handle);
    store.n = 1;
    await tick();

    backing.saved = JSON.stringify(record(1, {n: 8}));
    await handle.rehydrate();
    expect(store.n).toBe(8);
    expect(handle.getSnapshot().lastError).toBeNull();

    store.n = 9;
    await tick();
    expect(backing.record).toEqual(record(1, {n: 9}));
  });

  test.each([
    ['finds none', null],
    ['finds one with nothing to keep', 'not json'],
  ])(
    'a rehydrate() that %s lets the handle write again',
    async (_name, next) => {
      const backing = memory(record(2, {n: 7}));
      const store = createClassyStore({n: 0});
      const handle = persist(store, {
        name: 'k',
        storage: backing.storage,
        version: 1,
        onError: () => {},
      });
      handles.push(handle);

      backing.saved = next;
      await handle.rehydrate().catch(() => {});
      store.n = 2;
      await tick();
      expect(backing.record).toEqual(record(1, {n: 2}));
    },
  );

  test.each([
    ['a version of null', JSON.stringify({version: null, state: {n: 7}})],
    ['a version of "2"', JSON.stringify({version: '2', state: {n: 7}})],
    ['a negative version', JSON.stringify({version: -1, state: {n: 7}})],
    [
      'an expiresAt that is a string',
      JSON.stringify({version: 0, state: {n: 7}, expiresAt: 'yesterday'}),
    ],
    ['a state that is an array', JSON.stringify({version: 0, state: [1]})],
  ])(
    'a record with %s has nothing to keep: persist-invalid, and the next save replaces it',
    async (_name, initial) => {
      const backing = memory(initial);
      const onError = mock(() => {});
      const store = createClassyStore({n: 0});
      handles.push(
        persist(store, {name: 'k', storage: backing.storage, onError}),
      );

      expect(store.n).toBe(0);
      const [error, operation] = onError.mock.calls[0] as unknown as [
        Error,
        string,
      ];
      expect(error.message).toBe('@codebelt/classy-store [persist-invalid]: k');
      expect(operation).toBe('parse');
      store.n = 1;
      await tick();
      expect(backing.record).toEqual(record(0, {n: 1}));
    },
  );

  test('a record that is not JSON is reported with the SyntaxError of JSON.parse', () => {
    const onError = mock(() => {});
    handles.push(
      persist(createClassyStore({n: 0}), {
        name: 'k',
        storage: memory('{').storage,
        onError,
      }),
    );
    expect((onError.mock.calls[0] as unknown[])[0]).toBeInstanceOf(SyntaxError);
  });

  test('a version of 1.1 is a version', () => {
    const store = createClassyStore({n: 0});
    handles.push(
      persist(store, {
        name: 'k',
        storage: memory(record(1.1, {n: 7})).storage,
        version: 1.1,
      }),
    );
    expect(store.n).toBe(7);
  });
});

describe('persist reports (decision 21)', () => {
  test('without onError, a report is one console.error call with the code persist-failed, and a newer record is kept', async () => {
    const logged = spyOn(console, 'error').mockImplementation(() => {});
    try {
      const backing = memory(record(2, {n: 7}));
      const store = createClassyStore({n: 0});
      handles.push(
        persist(store, {name: 'k', storage: backing.storage, version: 1}),
      );
      store.n = 1;
      await tick();

      expect(logged).toHaveBeenCalledTimes(1);
      const [first, second] = logged.mock.calls[0] as unknown as [
        string,
        Error,
      ];
      expect(first).toBe('@codebelt/classy-store [persist-failed]: parse "k"');
      expect(second.message).toBe('@codebelt/classy-store [persist-newer]: k');
      expect(backing.record).toEqual(record(2, {n: 7}));
    } finally {
      logged.mockRestore();
    }
  });

  test('path 16: an error onError throws is logged with console.error', () => {
    const logged = spyOn(console, 'error').mockImplementation(() => {});
    const thrown = new Error('callback failed');
    try {
      handles.push(
        persist(createClassyStore({n: 0}), {
          name: 'k',
          storage: memory('{').storage,
          onError: () => {
            throw thrown;
          },
        }),
      );
      expect(logged).toHaveBeenCalledTimes(1);
      expect(logged).toHaveBeenCalledWith(thrown);
    } finally {
      logged.mockRestore();
    }
  });
});
