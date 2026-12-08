import {afterEach, describe, expect, mock, spyOn, test} from 'bun:test';
import {createClassyStore} from '../../index';
import type {PersistHandle} from '../index';
import {persist} from '../index';

const stored = (state: Record<string, unknown>, extra: object = {}) =>
  JSON.stringify({version: 0, state, ...extra});
const handles: PersistHandle[] = [];
afterEach(() => {
  for (const handle of handles.splice(0)) handle.dispose();
});

/** Synchronous storage that holds one record. */
function recordStorage(initial: string | null = null) {
  let saved = initial;
  return {
    get saved() {
      return saved;
    },
    storage: {
      getItem: () => saved,
      setItem: (_name: string, value: string) => {
        saved = value;
      },
      removeItem: () => {
        saved = null;
      },
    },
  };
}

describe('persist stored records that are not an envelope', () => {
  test.each([
    ['the JSON value null', 'null'],
    ['a number', '42'],
    ['a string', '"text"'],
    ['an object without state', '{"version":0}'],
    ['an envelope whose state is null', '{"version":0,"state":null}'],
    ['an envelope whose state is a string', '{"version":0,"state":"text"}'],
  ])(
    '%s is reported as persist-invalid and replaced by the next save',
    async (_name, record) => {
      const onError = mock(() => {});
      const backing = recordStorage(record);
      const store = createClassyStore({count: 1});
      const handle = persist(store, {
        name: 'draft',
        storage: backing.storage,
        skipHydration: true,
        onError,
      });
      handles.push(handle);

      const rehydrated = handle.rehydrate();
      await expect(rehydrated).rejects.toThrow(
        '@codebelt/classy-store [persist-invalid]: draft',
      );

      expect(store.count).toBe(1);
      expect(onError).toHaveBeenCalledTimes(1);
      expect(handle.getSnapshot().lastError?.operation).toBe('parse');
      expect(handle.isExpired).toBe(false);
      await handle.save();
      expect(backing.saved).toBe('{"version":0,"state":{"count":1}}');
    },
  );

  // Stage 1 finding 53: an array where the state object should be passed the envelope check, so its length was restored into a field named `length`.
  test('a record whose state is an array is reported and restores nothing', async () => {
    const store = createClassyStore({count: 0, length: 0});
    const handle = persist(store, {
      name: 'draft',
      storage: recordStorage('{"version":0,"state":[1,2,3]}').storage,
      onError: () => {},
    });
    handles.push(handle);

    await handle.hydrated;

    expect(store.length).toBe(0);
    expect(handle.getSnapshot().lastError?.operation).toBe('parse');
  });
});

describe('persist record expiry', () => {
  test.each([
    {now: 4_999, isExpired: false, count: 7},
    {now: 5_000, isExpired: true, count: 0},
  ])(
    'a record with expiresAt 5000 read at $now has isExpired $isExpired',
    async ({now, isExpired, count}) => {
      const clock = spyOn(Date, 'now').mockReturnValue(now);
      const store = createClassyStore({count: 0});
      const handle = persist(store, {
        name: 'draft',
        storage: recordStorage(stored({count: 7}, {expiresAt: 5_000})).storage,
        skipHydration: true,
      });
      handles.push(handle);

      try {
        await handle.rehydrate();
      } finally {
        clock.mockRestore();
      }

      expect(handle.isExpired).toBe(isExpired);
      expect(store.count).toBe(count);
    },
  );

  test('a record saved with expireIn: Infinity never expires', async () => {
    const backing = recordStorage();
    const writer = persist(createClassyStore({count: 7}), {
      name: 'draft',
      storage: backing.storage,
      expireIn: Number.POSITIVE_INFINITY,
      skipHydration: true,
    });
    handles.push(writer);
    // A handle writes only after it has read (decision 21).
    await writer.rehydrate();
    await writer.save();

    const store = createClassyStore({count: 0});
    const reader = persist(store, {
      name: 'draft',
      storage: backing.storage,
      expireIn: Number.POSITIVE_INFINITY,
    });
    handles.push(reader);
    await reader.hydrated;

    expect(reader.isExpired).toBe(false);
    expect(store.count).toBe(7);
  });
});

describe('persist default properties', () => {
  test('an own getter of an object literal is not saved', async () => {
    const backing = recordStorage();
    const store = createClassyStore({
      count: 1,
      get double() {
        return this.count * 2;
      },
    });
    handles.push(persist(store, {name: 'draft', storage: backing.storage}));

    store.count = 2;
    await new Promise<void>((resolve) => setTimeout(resolve, 0));

    expect(backing.saved).toBe('{"version":0,"state":{"count":2}}');
  });

  test('a stored value does not replace a method held as an own property', async () => {
    const store = createClassyStore({
      count: 0,
      reset() {
        this.count = 0;
      },
    });
    const handle = persist(store, {
      name: 'draft',
      storage: recordStorage(stored({count: 5, reset: 'not a function'}))
        .storage,
    });
    handles.push(handle);

    await handle.hydrated;

    expect(store.count).toBe(5);
    expect(typeof store.reset).toBe('function');
  });
});

describe('persist explicit properties', () => {
  // Stage 1 finding 52: a getter named in `properties` was saved, and restoring it failed part-way.
  test('a getter named in properties throws at persist(), before anything is read or written', () => {
    class Counter {
      count = 1;
      get doubled() {
        return this.count * 2;
      }
      tail = 0;
    }
    const backing = recordStorage(stored({count: 5, doubled: 10, tail: 9}));
    const getItem = spyOn(backing.storage, 'getItem');

    expect(() =>
      persist(createClassyStore(new Counter()), {
        name: 'draft',
        storage: backing.storage,
        properties: ['count', 'doubled', 'tail'],
      }),
    ).toThrow(
      new TypeError('@codebelt/classy-store [persist-option]: doubled'),
    );
    expect(getItem).not.toHaveBeenCalled();
    expect(backing.saved).toBe(stored({count: 5, doubled: 10, tail: 9}));
  });
});

describe('persist properties entries that are neither a key nor a full transform', () => {
  const serialize = mock(() => 'serialized');
  afterEach(() => {
    serialize.mockClear();
  });

  // Stage 1 finding 55: such an entry was ignored in silence.
  test.each<[string, unknown]>([
    ['null', null],
    ['a transform without a key', {serialize, deserialize: Number}],
    ['a transform without serialize', {key: 'other', deserialize: Number}],
    ['a transform without deserialize', {key: 'other', serialize}],
  ])('%s throws at persist(), before anything is read', (_name, entry) => {
    const backing = recordStorage(stored({count: 5}));
    const getItem = spyOn(backing.storage, 'getItem');
    const store = createClassyStore({count: 1, other: 2});

    expect(() =>
      persist(store, {
        name: 'draft',
        storage: backing.storage,
        // An untyped caller can pass anything here.
        properties: ['count', entry as 'count'],
      }),
    ).toThrow('@codebelt/classy-store [persist-option]');

    expect(getItem).not.toHaveBeenCalled();
    expect(store.count).toBe(1);
    expect(serialize).not.toHaveBeenCalled();
  });
});

describe('persist() checks its options when it is called (decision 22)', () => {
  class Profile {
    name = 'anonymous';
    get displayName() {
      return this.name;
    }
    set displayName(value: string) {
      this.name = value;
    }
    rename(value: string) {
      this.name = value;
    }
  }

  test.each([
    ['__proto__', '__proto__'],
    ['constructor', 'constructor'],
    ['prototype', 'prototype'],
    ['an accessor pair', 'displayName'],
    ['a method', 'rename'],
  ])('%s named in properties throws a TypeError with the key', (_name, key) => {
    const backing = recordStorage(stored({name: 'Stored'}));
    const getItem = spyOn(backing.storage, 'getItem');

    expect(() =>
      persist(createClassyStore(new Profile()), {
        name: 'profile',
        storage: backing.storage,
        properties: [key as 'name'],
      }),
    ).toThrow(new TypeError(`@codebelt/classy-store [persist-option]: ${key}`));
    expect(getItem).not.toHaveBeenCalled();
  });

  test.each(['__proto__', 'constructor', 'prototype'])(
    '%s throws also on a store whose object has no prototype',
    (key) => {
      const data = Object.assign(Object.create(null), {name: 'anonymous'});
      expect(() =>
        persist(createClassyStore(data as {name: string}), {
          name: 'profile',
          storage: recordStorage().storage,
          properties: [key as 'name'],
        }),
      ).toThrow(`@codebelt/classy-store [persist-option]: ${key}`);
    },
  );

  test('a setter without a getter named in properties throws', () => {
    class Secret {
      stored = '';
      set value(next: string) {
        this.stored = next;
      }
    }
    expect(() =>
      persist(createClassyStore(new Secret()), {
        name: 'secret',
        storage: recordStorage().storage,
        properties: ['value' as 'stored'],
      }),
    ).toThrow('@codebelt/classy-store [persist-option]: value');
  });

  test('a transform that names a method throws as the key does', () => {
    expect(() =>
      persist(createClassyStore(new Profile()), {
        name: 'profile',
        storage: recordStorage().storage,
        properties: [
          {key: 'rename', serialize: String, deserialize: () => () => {}},
        ],
      }),
    ).toThrow('@codebelt/classy-store [persist-option]: rename');
  });

  test.each([
    ['-1', -1],
    ['NaN', Number.NaN],
    ['Infinity', Number.POSITIVE_INFINITY],
    ["'1'", '1'],
    ['null', null],
  ])('a version of %s throws a TypeError', (_name, version) => {
    const backing = recordStorage(stored({count: 5}));
    const getItem = spyOn(backing.storage, 'getItem');

    expect(() =>
      persist(createClassyStore({count: 0}), {
        name: 'draft',
        storage: backing.storage,
        version: version as number,
      }),
    ).toThrow(
      new TypeError('@codebelt/classy-store [persist-option]: version'),
    );
    expect(getItem).not.toHaveBeenCalled();
  });

  test('path 4d: a native async migrate throws a TypeError, and nothing is read', () => {
    const backing = recordStorage(stored({count: 5}));
    const getItem = spyOn(backing.storage, 'getItem');

    expect(() =>
      persist(createClassyStore({count: 0}), {
        name: 'draft',
        storage: backing.storage,
        version: 1,
        migrate: (async (state: Record<string, unknown>) => state) as never,
      }),
    ).toThrow(
      new TypeError('@codebelt/classy-store [persist-option]: migrate'),
    );
    expect(getItem).not.toHaveBeenCalled();
  });

  test('a mock function of the test runner is accepted as migrate', () => {
    const migrate = mock((state: Record<string, unknown>) => state);
    const store = createClassyStore({count: 0});
    handles.push(
      persist(store, {
        name: 'draft',
        storage: recordStorage(JSON.stringify({version: 0, state: {count: 5}}))
          .storage,
        version: 1,
        migrate,
      }),
    );

    expect(migrate).toHaveBeenCalledTimes(1);
    expect(store.count).toBe(5);
  });

  test('a version of 0, 1.5 or a default is accepted', () => {
    for (const version of [0, 1.5, undefined]) {
      expect(() =>
        persist(createClassyStore({count: 0}), {
          name: 'draft',
          storage: recordStorage().storage,
          version,
          skipHydration: true,
        }).dispose(),
      ).not.toThrow();
    }
  });
});
