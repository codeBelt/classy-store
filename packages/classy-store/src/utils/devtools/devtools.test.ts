import {afterEach, describe, expect, it, mock, spyOn} from 'bun:test';
import {
  ClassyStore,
  createClassyStore,
  getInternal,
  installedMethodHook,
  subscribe,
} from '../../core/core';
import {snapshot} from '../../snapshot/snapshot';
import {type DevtoolsHandle, devtools} from './devtools';

/** Flush the queueMicrotask-based batching. */
const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/**
 * Every handle a test opens is disposed after it, so that no connection, and
 * no method hook, outlives its test.
 */
const opened: DevtoolsHandle[] = [];
function connect(...args: Parameters<typeof devtools>): DevtoolsHandle {
  const handle = devtools(...args);
  opened.push(handle);
  return handle;
}
afterEach(() => {
  for (const handle of opened.splice(0)) handle.dispose();
});

// ── Mock DevTools Extension ──────────────────────────────────────────────────

type MockConnection = {
  init: ReturnType<typeof mock>;
  send: ReturnType<typeof mock>;
  subscribe: ReturnType<typeof mock>;
  _listener: ((message: unknown) => void) | null;
};

function createMockConnection(): MockConnection {
  const conn: MockConnection = {
    init: mock(() => {}),
    send: mock(() => {}),
    subscribe: mock((listener: (message: unknown) => void) => {
      conn._listener = listener;
      return () => {
        conn._listener = null;
      };
    }),
    _listener: null,
  };
  return conn;
}

function createMockExtension(conn: MockConnection) {
  return {
    connect: mock(() => conn),
  };
}

/** Helper to set the mock extension on window. */
function setExtension(ext: ReturnType<typeof createMockExtension>) {
  (window as unknown as Record<string, unknown>).__REDUX_DEVTOOLS_EXTENSION__ =
    ext;
}

/** Helper to delete the extension from window. */
function deleteExtension() {
  if (typeof window !== 'undefined') {
    delete (window as unknown as Record<string, unknown>)
      .__REDUX_DEVTOOLS_EXTENSION__;
  }
}

// ── Tests ────────────────────────────────────────────────────────────────────

describe('devtools', () => {
  afterEach(() => {
    deleteExtension();
  });

  it('returns a noop if __REDUX_DEVTOOLS_EXTENSION__ is not available', () => {
    deleteExtension();

    class Store {
      count = 0;
    }

    const store = createClassyStore(new Store());
    const handle = connect(store);

    // Should not throw and return an inert handle
    expect(typeof handle.dispose).toBe('function');
    handle.dispose(); // noop
  });

  it('returns a noop where there is no window, even when enabled', () => {
    setExtension(createMockExtension(createMockConnection()));
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'window');
    Reflect.deleteProperty(globalThis, 'window');
    let handle: DevtoolsHandle | undefined;
    try {
      expect(typeof window).toBe('undefined');
      handle = connect(createClassyStore({count: 0}), {enabled: true});
    } finally {
      if (descriptor) Object.defineProperty(globalThis, 'window', descriptor);
    }
    expect(installedMethodHook()).toBeUndefined();
    handle.dispose();
  });

  it('dispose releases its store subscription', () => {
    setExtension(createMockExtension(createMockConnection()));
    const store = createClassyStore({count: 0});
    const listeners = () =>
      getInternal(store).syncListeners.size +
      getInternal(store).batchedListeners.size;
    const handle = connect(store);
    expect(listeners()).toBe(1);

    handle.dispose();

    expect(listeners()).toBe(0);
  });

  it('returns a noop when enabled is false', () => {
    const conn = createMockConnection();
    const ext = createMockExtension(conn);
    setExtension(ext);

    class Store {
      count = 0;
    }

    const store = createClassyStore(new Store());
    const handle = connect(store, {enabled: false});

    expect(ext.connect).not.toHaveBeenCalled();
    handle.dispose();
  });

  it('connects with a custom name and sends init state', () => {
    const conn = createMockConnection();
    const ext = createMockExtension(conn);
    setExtension(ext);

    class Store {
      count = 0;
    }

    const store = createClassyStore(new Store());
    connect(store, {name: 'MyStore'});

    expect(ext.connect).toHaveBeenCalledWith({name: 'MyStore', maxAge: 50});
    expect(conn.init).toHaveBeenCalledTimes(1);

    // Init should receive a snapshot of the store
    const initState = conn.init.mock.calls[0][0] as Record<string, unknown>;
    expect(initState.count).toBe(0);
  });

  it('sends state updates to DevTools on store mutation', async () => {
    const conn = createMockConnection();
    const ext = createMockExtension(conn);
    setExtension(ext);

    class Store {
      count = 0;
    }

    const store = createClassyStore(new Store());
    connect(store);

    store.count = 5;
    await tick();

    expect(conn.send).toHaveBeenCalledTimes(1);
    const [action, state] = conn.send.mock.calls[0] as [
      {type: string},
      Record<string, unknown>,
    ];
    expect(action.type).toBe('STORE_UPDATE');
    expect(state.count).toBe(5);
  });

  it('handles JUMP_TO_STATE time-travel', async () => {
    const conn = createMockConnection();
    const ext = createMockExtension(conn);
    setExtension(ext);

    class Store {
      count = 0;
      name = 'hello';
    }

    const store = createClassyStore(new Store());
    connect(store);

    store.count = 10;
    store.name = 'world';
    await tick();

    // Simulate time-travel back to initial state
    conn._listener?.({
      type: 'DISPATCH',
      payload: {type: 'JUMP_TO_STATE'},
      state: JSON.stringify({count: 0, name: 'hello'}),
    });
    await tick();

    expect(store.count).toBe(0);
    expect(store.name).toBe('hello');
  });

  it('skips getters during time-travel restore', async () => {
    const conn = createMockConnection();
    const ext = createMockExtension(conn);
    setExtension(ext);

    class Store {
      count = 5;

      get doubled() {
        return this.count * 2;
      }
    }

    const store = createClassyStore(new Store());
    connect(store);

    // Simulate time-travel with a getter key included
    conn._listener?.({
      type: 'DISPATCH',
      payload: {type: 'JUMP_TO_STATE'},
      state: JSON.stringify({count: 3, doubled: 999}),
    });
    await tick();

    expect(store.count).toBe(3);
    // Getter should recompute, not be overwritten
    expect(store.doubled).toBe(6);
  });

  it('handles JUMP_TO_ACTION time-travel', async () => {
    const conn = createMockConnection();
    const ext = createMockExtension(conn);
    setExtension(ext);

    class Store {
      count = 0;
    }

    const store = createClassyStore(new Store());
    connect(store);

    store.count = 10;
    await tick();

    conn._listener?.({
      type: 'DISPATCH',
      payload: {type: 'JUMP_TO_ACTION'},
      state: JSON.stringify({count: 3}),
    });
    await tick();

    expect(store.count).toBe(3);
  });

  it('skips methods during time-travel restore', async () => {
    const conn = createMockConnection();
    const ext = createMockExtension(conn);
    setExtension(ext);

    class Store {
      count = 0;
      increment() {
        this.count++;
      }
    }

    const store = createClassyStore(new Store());
    connect(store);

    conn._listener?.({
      type: 'DISPATCH',
      payload: {type: 'JUMP_TO_STATE'},
      state: JSON.stringify({count: 5, increment: 'should be skipped'}),
    });
    await tick();

    expect(store.count).toBe(5);
    expect(typeof store.increment).toBe('function');
  });

  it('does not send state updates during time-travel', async () => {
    const conn = createMockConnection();
    const ext = createMockExtension(conn);
    setExtension(ext);

    class Store {
      count = 0;
    }

    const store = createClassyStore(new Store());
    connect(store);

    store.count = 5;
    await tick();
    const sendCountBefore = conn.send.mock.calls.length;

    // Simulate time-travel — should NOT trigger a send
    conn._listener?.({
      type: 'DISPATCH',
      payload: {type: 'JUMP_TO_STATE'},
      state: JSON.stringify({count: 0}),
    });
    await tick();

    expect(conn.send.mock.calls.length).toBe(sendCountBefore);
  });

  it('ignores non-DISPATCH messages', async () => {
    const conn = createMockConnection();
    const ext = createMockExtension(conn);
    setExtension(ext);

    class Store {
      count = 0;
    }

    const store = createClassyStore(new Store());
    connect(store);

    conn._listener?.({
      type: 'ACTION',
      state: JSON.stringify({count: 999}),
    });
    // Only a DISPATCH may time-travel, even when the rest looks like a jump.
    conn._listener?.({
      type: 'ACTION',
      payload: {type: 'JUMP_TO_STATE'},
      state: JSON.stringify({count: 999}),
    });
    await tick();

    expect(store.count).toBe(0);
  });

  it('ignores DISPATCH messages without state', async () => {
    const conn = createMockConnection();
    const ext = createMockExtension(conn);
    setExtension(ext);

    class Store {
      count = 0;
    }

    const store = createClassyStore(new Store());
    connect(store);

    conn._listener?.({
      type: 'DISPATCH',
      payload: {type: 'JUMP_TO_STATE'},
      // no state field
    });
    await tick();

    expect(store.count).toBe(0);
  });

  it('ignores DISPATCH messages with non-jump payload types', async () => {
    const conn = createMockConnection();
    const ext = createMockExtension(conn);
    setExtension(ext);

    class Store {
      count = 0;
    }

    const store = createClassyStore(new Store());
    connect(store);

    conn._listener?.({
      type: 'DISPATCH',
      payload: {type: 'COMMIT'},
      state: JSON.stringify({count: 999}),
    });
    await tick();

    expect(store.count).toBe(0);
  });

  it('handles corrupted JSON in time-travel state gracefully', async () => {
    const conn = createMockConnection();
    const ext = createMockExtension(conn);
    setExtension(ext);

    class Store {
      count = 5;
    }

    const store = createClassyStore(new Store());
    connect(store);

    // Should not throw
    conn._listener?.({
      type: 'DISPATCH',
      payload: {type: 'JUMP_TO_STATE'},
      state: 'not-valid-json!!!',
    });
    await tick();

    expect(store.count).toBe(5); // unchanged
  });

  it('uses default name ClassyStore when no name provided', () => {
    const conn = createMockConnection();
    const ext = createMockExtension(conn);
    setExtension(ext);

    class Store {
      count = 0;
    }

    const store = createClassyStore(new Store());
    connect(store);

    expect(ext.connect).toHaveBeenCalledWith({
      name: 'ClassyStore',
      maxAge: 50,
    });
  });

  it('sends multiple state updates for sequential mutations', async () => {
    const conn = createMockConnection();
    const ext = createMockExtension(conn);
    setExtension(ext);

    class Store {
      count = 0;
    }

    const store = createClassyStore(new Store());
    connect(store);

    store.count = 1;
    await tick();
    store.count = 2;
    await tick();
    store.count = 3;
    await tick();

    expect(conn.send).toHaveBeenCalledTimes(3);
    const lastState = conn.send.mock.calls[2][1] as Record<string, unknown>;
    expect(lastState.count).toBe(3);
  });

  it('disposes correctly (unsubscribes from store and devtools)', async () => {
    const conn = createMockConnection();
    const ext = createMockExtension(conn);
    setExtension(ext);

    class Store {
      count = 0;
    }

    const store = createClassyStore(new Store());
    const handle = connect(store);

    store.count = 1;
    await tick();
    expect(conn.send).toHaveBeenCalledTimes(1);

    handle.dispose();
    handle.dispose(); // Disposing twice disconnects once.

    store.count = 2;
    await tick();
    // No additional send after dispose
    expect(conn.send).toHaveBeenCalledTimes(1);
    // DevTools listener should be removed
    expect(conn._listener).toBeNull();
  });

  it('does not send partial time-travel state as STORE_UPDATE when assignment throws', async () => {
    const conn = createMockConnection();
    const ext = createMockExtension(conn);
    setExtension(ext);

    class Store {
      count = 0;
      name = 'hello';

      // A setter that throws on a specific value
      set bomb(_v: unknown) {
        throw new Error('assignment failed');
      }
    }

    const store = createClassyStore(new Store());
    connect(store);

    store.count = 5;
    await tick();
    const sendCountBefore = conn.send.mock.calls.length;

    // Simulate time-travel with a key that triggers a throwing setter.
    // The `count` assignment succeeds but `bomb` throws mid-loop.
    conn._listener?.({
      type: 'DISPATCH',
      payload: {type: 'JUMP_TO_STATE'},
      state: JSON.stringify({count: 0, bomb: 'trigger', name: 'world'}),
    });
    await tick();

    // The partial state change should NOT be sent as a STORE_UPDATE
    expect(conn.send.mock.calls.length).toBe(sendCountBefore);
  });

  it('JUMP_TO_ACTION followed by user mutation does not loop', async () => {
    const conn = createMockConnection();
    setExtension(createMockExtension(conn));

    class Store {
      count = 0;
    }
    const store = createClassyStore(new Store());
    connect(store);

    store.count = 5;
    await tick();

    // Time-travel back to count=0.
    conn._listener?.({
      type: 'DISPATCH',
      payload: {type: 'JUMP_TO_ACTION'},
      state: JSON.stringify({count: 0}),
    });
    await tick();

    const sendCountAfterJump = conn.send.mock.calls.length;

    // User mutates after the time-travel.
    store.count = 99;
    await tick();

    // Exactly ONE additional send (the user mutation), not multiple.
    expect(conn.send.mock.calls.length).toBe(sendCountAfterJump + 1);

    // Subsequent mutation also single send.
    store.count = 100;
    await tick();
    expect(conn.send.mock.calls.length).toBe(sendCountAfterJump + 2);
  });
});

// ── Entries named after the method (decision 27) ─────────────────────────────

/**
 * A fake extension that records, per connection, the options `connect()` got,
 * the type of every entry sent, and the state sent with it.
 */
function fakeExtension() {
  const connections: {
    options: unknown;
    types: (string | null)[];
    states: unknown[];
    inits: unknown[];
    listener: ((message: unknown) => void) | null;
  }[] = [];
  setExtension({
    connect: mock((options: unknown) => {
      const record = {
        options,
        types: [] as (string | null)[],
        states: [] as unknown[],
        inits: [] as unknown[],
        listener: null as ((message: unknown) => void) | null,
      };
      connections.push(record);
      return {
        init: (state: unknown) => {
          record.inits.push(state);
        },
        send: (action: {type: string} | null, state: unknown) => {
          record.types.push(action ? action.type : null);
          record.states.push(state);
        },
        subscribe: (listener: (message: unknown) => void) => {
          record.listener = listener;
          return () => {
            record.listener = null;
          };
        },
      };
    }) as unknown as ReturnType<typeof createMockExtension>['connect'],
  } as ReturnType<typeof createMockExtension>);
  return connections;
}

class Person {
  name = 'a';
  age = 1;
  rename(name: string) {
    this.name = name;
  }
  birthday() {
    this.age++;
    this.rename(`${this.name}!`);
  }
  fail() {
    this.age = 99;
    throw new Error('refused');
  }
}

describe('devtools: entries named after the method', () => {
  afterEach(() => {
    deleteExtension();
  });

  it('sends one entry per outermost method, named after it, before the method returns', () => {
    const sent = fakeExtension();
    const person = createClassyStore(new Person());
    const handle = connect(person);

    person.rename('b');
    expect(sent[0].types).toEqual(['rename']);
    person.birthday();
    expect(sent[0].types).toEqual(['rename', 'birthday']);
    expect(sent[0].states[1]).toEqual({name: 'b!', age: 2});
    handle.dispose();
  });

  it('sends direct writes made in one task as one STORE_UPDATE, from a microtask', async () => {
    const sent = fakeExtension();
    const person = createClassyStore(new Person());
    const handle = connect(person);

    person.age = 5;
    person.age = 6;
    expect(sent[0].types).toEqual([]);
    await Promise.resolve();
    expect(sent[0].types).toEqual(['STORE_UPDATE']);
    expect(sent[0].states[0]).toEqual({name: 'a', age: 6});
    handle.dispose();
  });

  it('folds a direct write still waiting into the entry of a method', async () => {
    const sent = fakeExtension();
    const person = createClassyStore(new Person());
    const handle = connect(person);

    person.age = 5;
    person.rename('b');
    await Promise.resolve();
    expect(sent[0].types).toEqual(['rename']);
    expect(sent[0].states[0]).toEqual({name: 'b', age: 5});
    handle.dispose();
  });

  it('sends nothing for a direct write made before dispose() in the same task', async () => {
    const sent = fakeExtension();
    const person = createClassyStore(new Person());
    const handle = connect(person);

    person.age = 5;
    handle.dispose();
    await Promise.resolve();
    expect(sent[0].types).toEqual([]);
  });

  it('names entries with two connections, after one is disposed, and after a reconnect', () => {
    const sent = fakeExtension();
    const first = createClassyStore(new Person());
    const second = createClassyStore(new Person());
    const one = connect(first, {name: 'first'});
    const two = connect(second, {name: 'second'});

    first.rename('b');
    second.birthday();
    expect(sent[0].types).toEqual(['rename']);
    expect(sent[1].types).toEqual(['birthday']);

    one.dispose();
    second.rename('c');
    expect(sent[1].types).toEqual(['birthday', 'rename']);
    expect(sent[0].types).toEqual(['rename']);

    two.dispose();
    two.dispose();
    first.rename('d');
    expect(first.name).toBe('d');

    const again = connect(first, {name: 'again'});
    first.birthday();
    expect(sent[2].types).toEqual(['birthday']);
    again.dispose();
  });

  it('fills the method hook of the core while a connection is open, and empties it after the last', () => {
    fakeExtension();
    expect(installedMethodHook()).toBeUndefined();
    const first = connect(createClassyStore(new Person()));
    const hook = installedMethodHook();
    expect(hook).toBeFunction();
    const second = connect(createClassyStore(new Person()));
    expect(installedMethodHook()).toBe(hook);
    first.dispose();
    first.dispose();
    expect(installedMethodHook()).toBe(hook);
    second.dispose();
    expect(installedMethodHook()).toBeUndefined();
  });

  it('clears the name when a method throws while connected', async () => {
    const sent = fakeExtension();
    const person = createClassyStore(new Person());
    const handle = connect(person);

    expect(() => person.fail()).toThrow('refused');
    expect(sent[0].types).toEqual(['fail']);
    person.name = 'direct';
    await Promise.resolve();
    expect(sent[0].types).toEqual(['fail', 'STORE_UPDATE']);
    handle.dispose();
  });

  it('constructs a function held as data with new, while connected, and sends nothing', () => {
    const sent = fakeExtension();
    function Point(this: {x: number}, x: number) {
      this.x = x;
    }
    const store = createClassyStore({Point, count: 0});
    const handle = connect(store);

    const point = new (
      store.Point as unknown as new (
        x: number,
      ) => {x: number}
    )(3);
    expect(point).toBeInstanceOf(Point);
    expect(point.x).toBe(3);
    expect(sent[0].types).toEqual([]);
    handle.dispose();
  });

  it('names an arrow function written to a new key after that key', () => {
    const sent = fakeExtension();
    const store = createClassyStore<{count: number; bump?: () => void}>({
      count: 0,
    });
    const handle = connect(store);

    store.bump = () => {
      store.count++;
    };
    store.bump();
    expect(sent[0].types.at(-1)).toBe('bump');
    expect(store.count).toBe(1);
    handle.dispose();
  });

  it('names an arrow function assigned in a constructor, whose own name is empty, after its key', () => {
    const sent = fakeExtension();
    class Counter {
      count = 0;
      bump: () => void;
      constructor() {
        this.bump = () => {
          counter.count++;
        };
      }
    }
    expect(new Counter().bump.name).toBe('');
    const counter = createClassyStore(new Counter());
    const handle = connect(counter);

    counter.bump();
    expect(sent[0].types).toEqual(['bump']);
    handle.dispose();
  });

  it('names a call of store.b() after store.b = store.a by the key read first, a', () => {
    const sent = fakeExtension();
    const store = createClassyStore<{
      count: number;
      a: () => void;
      b?: () => void;
    }>({
      count: 0,
      a() {
        this.count++;
      },
    });
    const handle = connect(store);

    store.b = store.a;
    (store.b as () => void)();
    expect(sent[0].types).toEqual(['a']);
    expect(store.count).toBe(1);
    handle.dispose();
  });

  it('passes the five options of the extension to connect(), with the name', () => {
    const sent = fakeExtension();
    const handle = connect(createClassyStore({count: 0}), {
      name: 'opts',
      maxAge: 30,
      trace: true,
      traceLimit: 10,
      actionsDenylist: ['noise'],
      actionsAllowlist: 'rename',
    });
    expect(sent[0].options).toEqual({
      name: 'opts',
      maxAge: 30,
      trace: true,
      traceLimit: 10,
      actionsDenylist: ['noise'],
      actionsAllowlist: 'rename',
    });
    handle.dispose();
  });

  it('refuses a misspelt option by its type', () => {
    const handle = connect(createClassyStore({count: 0}), {
      enabled: false,
      // @ts-expect-error: the option list is named, so a misspelling is an error.
      maxage: 30,
    });
    handle.dispose();
    expect(typeof handle.dispose).toBe('function');
  });
});

// ── Time travel (decision 27) ────────────────────────────────────────────────

/** A message the extension sends when the user moves in its panel. */
function dispatch(
  record: {listener: ((message: unknown) => void) | null},
  payload: Record<string, unknown>,
  state?: unknown,
) {
  record.listener?.({
    type: 'DISPATCH',
    payload,
    state: state === undefined ? undefined : JSON.stringify(state),
  });
}

class Profile {
  name = 'a';
  age = 1;
  when = new Date(0);
  rename(name: string) {
    this.name = name;
  }
  setWhen(when: Date) {
    this.when = when;
  }
}

describe('devtools: time travel', () => {
  afterEach(() => {
    deleteExtension();
  });

  it('restores a jump in one transaction: a synchronous subscriber is called once', () => {
    const sent = fakeExtension();
    const store = createClassyStore({a: 1, b: 2, c: 3});
    connect(store);
    const seen = mock(() => {});
    subscribe(store, seen, {sync: true});

    dispatch(sent[0], {type: 'JUMP_TO_STATE'}, {a: 7, b: 8, c: 9});
    expect(seen).toHaveBeenCalledTimes(1);
    expect({...store}).toEqual({a: 7, b: 8, c: 9});
  });

  it('adds no field from JSON that the store does not have, and drops __proto__ at every depth', () => {
    const sent = fakeExtension();
    const store = createClassyStore({name: 'a', inner: {n: 1}});
    connect(store);

    sent[0].listener?.({
      type: 'DISPATCH',
      payload: {type: 'JUMP_TO_STATE'},
      state:
        '{"name":"b","added":1,"__proto__":{"root":1},"inner":{"n":2,"__proto__":{"deep":1}}}',
    });
    expect(store.name).toBe('b');
    expect(store.inner.n).toBe(2);
    expect(Object.hasOwn(store, 'added')).toBe(false);
    expect(Object.keys(store.inner)).toEqual(['n']);
    expect(Object.getPrototypeOf(store.inner)).toBe(Object.prototype);
    expect(Object.getPrototypeOf(store)).toBe(Object.prototype);
  });

  it('calls no setter-only accessor named in the state', () => {
    const sent = fakeExtension();
    const calls: unknown[] = [];
    class Store {
      count = 0;
      set level(value: unknown) {
        calls.push(value);
      }
    }
    const store = createClassyStore(new Store());
    connect(store);

    dispatch(sent[0], {type: 'JUMP_TO_STATE'}, {count: 3, level: 9});
    expect(store.count).toBe(3);
    expect(calls).toEqual([]);
  });

  it('restores the snapshot this session sent for a known id, so a Date stays a Date', () => {
    const sent = fakeExtension();
    const profile = createClassyStore(new Profile());
    connect(profile);
    profile.setWhen(new Date(5));
    profile.rename('b');

    delete (profile as Partial<Profile>).age;

    // Entry 1 is setWhen; the extension also sends its JSON, which is ignored.
    dispatch(sent[0], {type: 'JUMP_TO_ACTION', actionId: 1}, sent[0].states[0]);
    expect(profile.when).toBeInstanceOf(Date);
    expect(profile.when.getTime()).toBe(5);
    expect(profile.name).toBe('a');
    // A field deleted since is put back: the state is the library's own.
    expect(profile.age).toBe(1);

    dispatch(sent[0], {type: 'JUMP_TO_STATE', actionId: 0}, {});
    expect(profile.when.getTime()).toBe(0);
  });

  it('restores data from JSON for an id it does not know', () => {
    const sent = fakeExtension();
    const profile = createClassyStore(new Profile());
    connect(profile);

    dispatch(
      sent[0],
      {type: 'JUMP_TO_ACTION', actionId: 40},
      {name: 'json', age: 3, when: new Date(7)},
    );
    expect(profile.name).toBe('json');
    expect(profile.when).toBe(new Date(7).toJSON() as unknown as Date);
  });

  it('deletes a data field missing from the state, and keeps a method', () => {
    const sent = fakeExtension();
    const store = createClassyStore<{
      name: string;
      age?: number;
      bump: () => void;
    }>({
      name: 'a',
      age: 1,
      bump() {
        this.name += '!';
      },
    });
    connect(store);

    dispatch(sent[0], {type: 'JUMP_TO_STATE'}, {name: 'b'});
    expect(Object.keys(store)).toEqual(['name', 'bump']);
    store.bump();
    expect(store.name).toBe('b!');
  });

  it('sends an edit made in the same tick as a jump, and not the jump itself', async () => {
    const sent = fakeExtension();
    const store = createClassyStore({count: 0});
    connect(store);

    dispatch(sent[0], {type: 'JUMP_TO_STATE'}, {count: 5});
    expect(sent[0].types).toEqual([]);
    store.count = 6;
    await Promise.resolve();
    expect(sent[0].types).toEqual(['STORE_UPDATE']);
    expect(sent[0].states[0]).toEqual({count: 6});
  });

  it('changes nothing for a malformed state or one that is not an object', () => {
    const sent = fakeExtension();
    const store = createClassyStore({count: 5});
    connect(store);
    const logged = spyOn(console, 'error');
    const seen = mock(() => {});
    subscribe(store, seen, {sync: true});

    for (const state of ['not json', '5', 'null', '[1]', '"text"']) {
      sent[0].listener?.({
        type: 'DISPATCH',
        payload: {type: 'JUMP_TO_STATE'},
        state,
      });
    }
    sent[0].listener?.({
      type: 'DISPATCH',
      payload: {type: 'JUMP_TO_STATE'},
      state: 7,
    });
    sent[0].listener?.({type: 'DISPATCH'});
    expect(store.count).toBe(5);
    expect(seen).not.toHaveBeenCalled();
    // Not even a restore that fails: nothing is logged.
    expect(logged).not.toHaveBeenCalled();
    logged.mockRestore();
  });

  it('logs a restore that throws with console.error, and sends nothing', () => {
    const sent = fakeExtension();
    const raw = {count: 0};
    Object.defineProperty(raw, 'fixed', {
      value: 1,
      enumerable: true,
      writable: true,
      configurable: false,
    });
    const store = createClassyStore(raw);
    connect(store);
    const logged = spyOn(console, 'error').mockImplementation(() => {});
    try {
      dispatch(sent[0], {type: 'JUMP_TO_STATE'}, {count: 3});
      expect(logged).toHaveBeenCalledTimes(1);
      expect(logged.mock.calls[0][0]).toBeInstanceOf(TypeError);
    } finally {
      logged.mockRestore();
    }
    expect(store.count).toBe(0);
    expect(sent[0].types).toEqual([]);
  });

  it('keeps 50 sent snapshots by default', () => {
    const sent = fakeExtension();
    const profile = createClassyStore(new Profile());
    connect(profile);
    for (let at = 1; at <= 50; at++) profile.setWhen(new Date(at));

    dispatch(sent[0], {type: 'JUMP_TO_ACTION', actionId: 1}, {});
    expect(profile.when.getTime()).toBe(1);
    dispatch(
      sent[0],
      {type: 'JUMP_TO_ACTION', actionId: 0},
      {name: 'a', age: 1, when: new Date(0)},
    );
    expect(typeof profile.when).toBe('string');
  });

  it('keeps no more than maxAge sent snapshots for an exact jump', () => {
    const sent = fakeExtension();
    const profile = createClassyStore(new Profile());
    connect(profile, {maxAge: 2});
    profile.setWhen(new Date(1));
    profile.setWhen(new Date(2));

    // Ids 1 and 2 are kept; the state at connect, id 0, is not.
    dispatch(sent[0], {type: 'JUMP_TO_ACTION', actionId: 1}, {});
    expect(profile.when.getTime()).toBe(1);
    dispatch(
      sent[0],
      {type: 'JUMP_TO_ACTION', actionId: 0},
      {name: 'a', age: 1, when: new Date(0)},
    );
    expect(profile.when).toBe(new Date(0).toJSON() as unknown as Date);
  });

  it('restores from JSON when a filter in the settings of the extension may keep its ids apart', () => {
    const host = window as unknown as {devToolsOptions?: {filter?: string}};
    try {
      for (const [filter, exact] of [
        ['DENYLIST_SPECIFIC', false],
        ['ALLOWLIST_SPECIFIC', false],
        ['DO_NOT_FILTER', true],
      ] as const) {
        const sent = fakeExtension();
        const profile = createClassyStore(new Profile());
        connect(profile);
        // The extension reads its settings after the page has connected.
        host.devToolsOptions = {filter};
        profile.setWhen(new Date(5));
        dispatch(
          sent[0],
          {type: 'JUMP_TO_ACTION', actionId: 0},
          {name: 'from JSON', age: 1, when: new Date(0)},
        );
        expect(profile.name).toBe(exact ? 'a' : 'from JSON');
      }
    } finally {
      delete host.devToolsOptions;
    }
  });

  it('restores from JSON when a deny or allow list may keep the ids of the extension apart', () => {
    for (const filter of [{actionsDenylist: 'x'}, {actionsAllowlist: 'x'}]) {
      const sent = fakeExtension();
      const profile = createClassyStore(new Profile());
      connect(profile, filter);
      profile.setWhen(new Date(3));
      dispatch(
        sent.at(-1) as (typeof sent)[number],
        {type: 'JUMP_TO_ACTION', actionId: 0},
        {name: 'a', age: 1, when: new Date(0)},
      );
      expect(typeof profile.when).toBe('string');
    }
  });

  it('RESET restores the state at connect and starts the panel again from it', () => {
    const sent = fakeExtension();
    const profile = createClassyStore(new Profile());
    connect(profile);
    profile.rename('b');
    profile.setWhen(new Date(9));
    delete (profile as Partial<Profile>).age;

    dispatch(sent[0], {type: 'RESET'});
    expect(profile.name).toBe('a');
    expect(profile.when.getTime()).toBe(0);
    expect(profile.age).toBe(1);
    expect(sent[0].inits).toHaveLength(2);
    expect(sent[0].inits[1]).toEqual(snapshot(profile));
    // The ids start again: entry 1 is the next method.
    profile.rename('c');
    dispatch(sent[0], {type: 'JUMP_TO_ACTION', actionId: 0}, {});
    expect(profile.name).toBe('a');
    dispatch(sent[0], {type: 'JUMP_TO_ACTION', actionId: 1}, {});
    expect(profile.name).toBe('c');
    // Entry 2 of the panel before the reset is not kept.
    dispatch(sent[0], {type: 'JUMP_TO_ACTION', actionId: 2}, {name: 'json'});
    expect(profile.name).toBe('json');
    expect(Object.hasOwn(profile, 'when')).toBe(false);
  });

  it('COMMIT starts the panel again from the current state, and changes nothing', () => {
    const sent = fakeExtension();
    const profile = createClassyStore(new Profile());
    connect(profile);
    profile.rename('b');
    const seen = mock(() => {});
    subscribe(profile, seen, {sync: true});

    dispatch(sent[0], {type: 'COMMIT'}, {name: 'ignored'});
    expect(seen).not.toHaveBeenCalled();
    expect(sent[0].inits).toEqual([sent[0].inits[0], snapshot(profile)]);
    profile.rename('c');
    dispatch(sent[0], {type: 'JUMP_TO_ACTION', actionId: 0}, {});
    expect(profile.name).toBe('b');
  });

  it('ROLLBACK restores the state the extension sends and starts the panel again from it', () => {
    const sent = fakeExtension();
    const profile = createClassyStore(new Profile());
    connect(profile);
    profile.rename('b');

    dispatch(
      sent[0],
      {type: 'ROLLBACK'},
      {name: 'committed', age: 4, added: 1},
    );
    expect(profile.name).toBe('committed');
    expect(profile.age).toBe(4);
    expect(Object.hasOwn(profile, 'added')).toBe(false);
    expect(sent[0].inits).toHaveLength(2);
    expect(sent[0].inits[1]).toEqual(snapshot(profile));
  });

  it('IMPORT_STATE restores the last computed state and sends the lifted state back', () => {
    const sent = fakeExtension();
    const profile = createClassyStore(new Profile());
    connect(profile);
    profile.rename('b');
    const lifted = {
      nextActionId: 3,
      computedStates: [
        {state: {name: 'x'}},
        {state: {name: 'imported', age: 9, added: 1}},
      ],
    };

    dispatch(sent[0], {type: 'IMPORT_STATE', nextLiftedState: lifted});
    expect(profile.name).toBe('imported');
    expect(profile.age).toBe(9);
    expect(Object.hasOwn(profile, 'added')).toBe(false);
    expect(sent[0].types.at(-1)).toBeNull();
    expect(sent[0].states.at(-1)).toBe(lifted);

    // The snapshots kept before the import are gone; ids go on from the import.
    dispatch(sent[0], {type: 'JUMP_TO_ACTION', actionId: 1}, {name: 'json'});
    expect(profile.name).toBe('json');
    profile.rename('after');
    profile.rename('later');
    dispatch(sent[0], {type: 'JUMP_TO_ACTION', actionId: 3}, {});
    expect(profile.name).toBe('after');
  });

  it('IMPORT_STATE without a next id keeps no snapshot from then on', () => {
    const sent = fakeExtension();
    const profile = createClassyStore(new Profile());
    connect(profile);

    dispatch(sent[0], {
      type: 'IMPORT_STATE',
      nextLiftedState: {computedStates: 'not a list'},
    });
    expect(profile.name).toBe('a');
    profile.setWhen(new Date(4));
    profile.setWhen(new Date(5));
    dispatch(
      sent[0],
      {type: 'JUMP_TO_ACTION', actionId: 1},
      {name: 'a', age: 1, when: new Date(4)},
    );
    expect(typeof profile.when).toBe('string');

    dispatch(sent[0], {type: 'IMPORT_STATE'});
    expect(profile.name).toBe('a');
  });

  // An own `__proto__` key reaches the restore from `IMPORT_STATE` as it is:
  // that state is not parsed again. The restore drops it at every depth.
  it.each([
    [
      'IMPORT_STATE',
      (record: Parameters<typeof dispatch>[0], text: string) =>
        dispatch(record, {
          type: 'IMPORT_STATE',
          nextLiftedState: {computedStates: [{state: JSON.parse(text)}]},
        }),
    ],
    [
      'a jump by JSON',
      (record: Parameters<typeof dispatch>[0], text: string) =>
        record.listener?.({
          type: 'DISPATCH',
          payload: {type: 'JUMP_TO_STATE', actionId: 40},
          state: text,
        }),
    ],
    [
      'ROLLBACK',
      (record: Parameters<typeof dispatch>[0], text: string) =>
        record.listener?.({
          type: 'DISPATCH',
          payload: {type: 'ROLLBACK'},
          state: text,
        }),
    ],
  ])('%s keeps a nested own __proto__ key out of the store', (_, send) => {
    const sent = fakeExtension();
    const store = createClassyStore({
      nested: {a: 1} as Record<string, unknown>,
      empty: null as Record<string, unknown> | null,
    });
    connect(store);

    send(
      sent[0],
      '{"nested":{"a":2,"inner":{"b":1,"__proto__":{"deep":1}},"__proto__":{"polluted":true}},"empty":{"__proto__":{"x":1},"c":1}}',
    );

    expect(store.nested.a).toBe(2);
    expect(Object.keys(store.nested)).toEqual(['a', 'inner']);
    expect(Object.hasOwn(store.nested, '__proto__')).toBe(false);
    expect(Object.getPrototypeOf(store.nested)).toBe(Object.prototype);
    const inner = store.nested.inner as Record<string, unknown>;
    expect(Object.keys(inner)).toEqual(['b']);
    expect(Object.hasOwn(inner, '__proto__')).toBe(false);
    expect(Object.keys(store.empty as object)).toEqual(['c']);
    expect(Object.hasOwn(store.empty as object, '__proto__')).toBe(false);
    expect(JSON.stringify(snapshot(store))).toBe(
      '{"nested":{"a":2,"inner":{"b":1}},"empty":{"c":1}}',
    );
  });

  it('IMPORT_STATE treats an own __proto__ key of the state as absent, as the JSON of a jump does', () => {
    const sent = fakeExtension();
    const store = createClassyStore({count: 0} as Record<string, unknown>);
    Object.defineProperty(store, '__proto__', {
      value: 'data',
      enumerable: true,
      writable: true,
      configurable: true,
    });
    connect(store);

    dispatch(sent[0], {
      type: 'IMPORT_STATE',
      nextLiftedState: {
        computedStates: [
          {state: JSON.parse('{"count":1,"__proto__":{"x":1}}')},
        ],
      },
    });

    expect(store.count).toBe(1);
    expect(Object.keys(store)).toEqual(['count']);
  });
});

// ── The panel's pause button (finding C6.2) ─────────────────────────────────

describe('devtools: the pause button', () => {
  afterEach(() => {
    deleteExtension();
  });

  it('sends no entry while paused, for a method or a direct write', async () => {
    const sent = fakeExtension();
    const person = createClassyStore(new Person());
    connect(person);

    dispatch(sent[0], {type: 'PAUSE_RECORDING', status: true});
    person.rename('b');
    person.age = 5;
    await Promise.resolve();
    expect(sent[0].types).toEqual([]);
  });

  it('records again after a second press', async () => {
    const sent = fakeExtension();
    const person = createClassyStore(new Person());
    connect(person);

    person.rename('b');
    dispatch(sent[0], {type: 'PAUSE_RECORDING', status: true});
    person.rename('c');
    dispatch(sent[0], {type: 'PAUSE_RECORDING', status: false});
    person.rename('d');
    person.age = 5;
    await Promise.resolve();
    expect(sent[0].types).toEqual(['rename', 'rename', 'STORE_UPDATE']);
    expect(sent[0].states[1]).toEqual({name: 'd', age: 1});
  });

  it('still restores a jump while paused, and keeps the ids of later entries', () => {
    const sent = fakeExtension();
    const profile = createClassyStore(new Profile());
    connect(profile);
    profile.setWhen(new Date(5));

    dispatch(sent[0], {type: 'PAUSE_RECORDING', status: true});
    profile.rename('unrecorded');
    dispatch(sent[0], {type: 'JUMP_TO_ACTION', actionId: 0}, {});
    expect(profile.when.getTime()).toBe(0);
    expect(profile.name).toBe('a');
    expect(sent[0].types).toEqual(['setWhen']);

    dispatch(sent[0], {type: 'PAUSE_RECORDING', status: false});
    profile.setWhen(new Date(9));
    profile.rename('b');
    // Entry 2 is the first sent after the pause, in the extension, which
    // recorded nothing while paused, and here.
    dispatch(sent[0], {type: 'JUMP_TO_ACTION', actionId: 2}, {});
    expect(profile.when).toBeInstanceOf(Date);
    expect(profile.when.getTime()).toBe(9);
    expect(profile.name).toBe('a');
  });

  it('still handles the other buttons while paused', () => {
    const sent = fakeExtension();
    const person = createClassyStore(new Person());
    connect(person);
    person.rename('b');

    dispatch(sent[0], {type: 'PAUSE_RECORDING', status: true});
    dispatch(sent[0], {type: 'COMMIT'});
    expect(sent[0].inits).toEqual([
      {name: 'a', age: 1},
      {name: 'b', age: 1},
    ]);
    dispatch(sent[0], {type: 'RESET'});
    expect(person.name).toBe('a');
    expect(sent[0].inits).toHaveLength(3);
    expect(sent[0].types).toEqual(['rename']);
  });

  // The extension stays paused through a new initial state and drops what it
  // is sent, though its panel then shows that it records. The next press sends
  // `status: true` again. An entry counted meanwhile would part the ids.
  it.each([
    {type: 'COMMIT', state: undefined},
    {type: 'RESET', state: undefined},
    {type: 'ROLLBACK', state: {name: 'a', age: 1, when: new Date(0)}},
  ])(
    'stays paused after $type until the panel sends status false, and keeps the ids',
    ({type, state}) => {
      const sent = fakeExtension();
      const profile = createClassyStore(new Profile());
      connect(profile);

      dispatch(sent[0], {type: 'PAUSE_RECORDING', status: true});
      dispatch(sent[0], {type}, state);
      profile.setWhen(new Date(5));
      dispatch(sent[0], {type: 'PAUSE_RECORDING', status: true});
      profile.setWhen(new Date(6));
      expect(sent[0].types).toEqual([]);

      dispatch(sent[0], {type: 'PAUSE_RECORDING', status: false});
      profile.setWhen(new Date(7));
      profile.rename('b');
      expect(sent[0].types).toEqual(['setWhen', 'rename']);
      dispatch(sent[0], {type: 'JUMP_TO_ACTION', actionId: 1}, {});
      expect(profile.when.getTime()).toBe(7);
      expect(profile.name).toBe('a');
    },
  );

  it('restores an import while paused, and keeps the entries of the panel, which drops the history sent back', () => {
    const sent = fakeExtension();
    const profile = createClassyStore(new Profile());
    connect(profile);
    profile.setWhen(new Date(5));
    profile.setWhen(new Date(6));

    dispatch(sent[0], {type: 'PAUSE_RECORDING', status: true});
    dispatch(sent[0], {
      type: 'IMPORT_STATE',
      nextLiftedState: {
        nextActionId: 1,
        computedStates: [{state: {name: 'imported', age: 1}}],
      },
    });
    expect(profile.name).toBe('imported');
    expect(sent[0].types).toEqual(['setWhen', 'setWhen']);

    dispatch(sent[0], {type: 'PAUSE_RECORDING', status: false});
    profile.setWhen(new Date(7));
    // Entry 1 is still the first of the panel, and entry 3 the one just sent.
    dispatch(sent[0], {type: 'JUMP_TO_ACTION', actionId: 1}, {});
    expect(profile.when.getTime()).toBe(5);
    dispatch(sent[0], {type: 'JUMP_TO_ACTION', actionId: 3}, {});
    expect(profile.when.getTime()).toBe(7);
  });

  it('follows the status the panel sends, not the number of presses', () => {
    const sent = fakeExtension();
    const person = createClassyStore(new Person());
    connect(person);

    dispatch(sent[0], {type: 'PAUSE_RECORDING', status: true});
    dispatch(sent[0], {type: 'PAUSE_RECORDING', status: true});
    person.birthday();
    expect(sent[0].types).toEqual([]);
    dispatch(sent[0], {type: 'PAUSE_RECORDING', status: false});
    person.birthday();
    expect(sent[0].types).toEqual(['birthday']);
  });
});

// ── The default of `enabled` (decision 27, the guard form of decision 36) ────

describe('devtools: enabled by default only where NODE_ENV says development', () => {
  afterEach(() => {
    deleteExtension();
  });

  /** Run `body` with `NODE_ENV` set to `value`, or unset for `undefined`. */
  function withNodeEnv(value: string | undefined, body: () => void) {
    const before = process.env.NODE_ENV;
    const set = (to: string | undefined) => {
      if (to === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = to;
    };
    set(value);
    try {
      body();
    } finally {
      set(before);
    }
  }

  it('connects nothing where NODE_ENV is production', () => {
    const sent = fakeExtension();
    withNodeEnv('production', () => {
      connect(createClassyStore({count: 0}));
    });
    expect(sent).toHaveLength(0);
  });

  it('connects nothing where there is no process to read', () => {
    const sent = fakeExtension();
    const host = globalThis as {process?: unknown};
    const saved = host.process;
    delete host.process;
    try {
      expect(typeof process).toBe('undefined');
      connect(createClassyStore({count: 0}));
    } finally {
      host.process = saved;
    }
    expect(sent).toHaveLength(0);
  });

  it('connects nothing where process has no env, and throws nothing', () => {
    const sent = fakeExtension();
    const host = globalThis as {process?: unknown};
    const saved = host.process;
    host.process = {};
    try {
      connect(createClassyStore({count: 0}));
    } finally {
      host.process = saved;
    }
    expect(sent).toHaveLength(0);
  });

  it('connects with enabled: true where there is no process', () => {
    const sent = fakeExtension();
    const host = globalThis as {process?: unknown};
    const saved = host.process;
    delete host.process;
    try {
      connect(createClassyStore({count: 0}), {enabled: true});
    } finally {
      host.process = saved;
    }
    expect(sent).toHaveLength(1);
  });

  it('connects where NODE_ENV is test, or is not set', () => {
    const sent = fakeExtension();
    withNodeEnv('test', () => {
      connect(createClassyStore({count: 0}));
    });
    withNodeEnv(undefined, () => {
      connect(createClassyStore({count: 0}));
    });
    expect(sent).toHaveLength(2);
  });

  it('connects with enabled: true in production, and nowhere with enabled: false', () => {
    const sent = fakeExtension();
    withNodeEnv('production', () => {
      connect(createClassyStore({count: 0}), {enabled: true});
    });
    withNodeEnv('development', () => {
      connect(createClassyStore({count: 0}), {enabled: false});
    });
    expect(sent).toHaveLength(1);
  });
});

// ── The root store's getter values (decisions 27 and 43) ─────────────────────

class Base {
  get label() {
    return `${(this as unknown as Cart).owner}'s cart`;
  }
}

class Line {
  n = 4;
  get half() {
    return this.n / 2;
  }
}

class Cart extends Base {
  owner = 'ann';
  price = 3;
  qty = 2;
  line = createClassyStore(new Line());
  get total() {
    return this.price * this.qty;
  }
  get broken(): number {
    throw new Error(`no discount for ${this.owner}`);
  }
  setQty(qty: number) {
    this.qty = qty;
  }
}

describe('devtools: the values of the root store class getters', () => {
  afterEach(() => {
    deleteExtension();
  });

  it('adds each getter of the root, inherited ones too, beside the fields; nested objects go as they are', () => {
    const sent = fakeExtension();
    const cart = createClassyStore(new Cart());
    connect(cart);
    cart.setQty(5);

    const expected = {
      owner: 'ann',
      price: 3,
      qty: 5,
      line: {n: 4},
      total: 15,
      broken: 'Error: no discount for ann',
      label: "ann's cart",
    };
    expect(JSON.parse(JSON.stringify(sent[0].states[0]))).toEqual(expected);
    expect(JSON.parse(JSON.stringify(sent[0].inits[0]))).toEqual({
      ...expected,
      qty: 2,
      total: 6,
    });
    // The nested store is its snapshot, without its getter's value.
    expect((sent[0].states[0] as {line: unknown}).line).toBe(
      snapshot(cart).line,
    );
  });

  it('sends the entry when a getter throws, with its error text', () => {
    const sent = fakeExtension();
    const cart = createClassyStore(new Cart());
    connect(cart);
    cart.owner = 'bob';
    cart.setQty(1);

    expect(sent[0].types).toEqual(['setQty']);
    expect((sent[0].states[0] as {broken: string}).broken).toBe(
      'Error: no discount for bob',
    );
  });

  it('sends the snapshot itself for a root without class getters', async () => {
    const sent = fakeExtension();
    const store = createClassyStore({
      n: 1,
      get twice() {
        return this.n * 2;
      },
    });
    const before = snapshot(store);
    connect(store);
    expect(sent[0].inits[0]).toBe(before);
    store.n = 2;
    await Promise.resolve();
    expect(sent[0].states[0]).toBe(snapshot(store));
    // A getter of an object literal is an own accessor of the snapshot.
    expect(JSON.stringify(sent[0].states[0])).toBe('{"n":2,"twice":4}');
  });

  it('connects a root without a prototype', () => {
    const sent = fakeExtension();
    const raw = Object.assign(Object.create(null) as {n: number}, {n: 1});
    const store = createClassyStore(raw);
    connect(store);
    expect(sent[0].inits[0]).toBe(snapshot(store));
  });

  it('returns for a class store that holds itself, and sends the root once more under the field', () => {
    const sent = fakeExtension();
    class Node {
      n = 1;
      self: unknown = null;
      get double() {
        return this.n * 2;
      }
      setN(n: number) {
        this.n = n;
      }
    }
    const node = createClassyStore(new Node());
    node.self = node;
    connect(node);
    node.setN(2);

    const state = sent[0].states[0] as {
      n: number;
      double: number;
      self: unknown;
    };
    expect(state.n).toBe(2);
    expect(state.double).toBe(4);
    expect(Object.keys(state)).toEqual(['n', 'self', 'double']);
    expect(state.self).toBe(snapshot(node));
  });

  it('restores the fields from JSON that carries the getter values back, and adds no key', () => {
    const sent = fakeExtension();
    const cart = createClassyStore(new Cart());
    connect(cart);
    const first = JSON.stringify(sent[0].inits[0]);
    cart.setQty(7);

    sent[0].listener?.({
      type: 'DISPATCH',
      payload: {type: 'JUMP_TO_STATE'},
      state: first,
    });
    expect(cart.qty).toBe(2);
    expect(cart.total).toBe(6);
    expect(Object.keys(cart)).toEqual(['owner', 'price', 'qty', 'line']);
  });
});

// ── A jump restores in place (decision 30) ───────────────────────────────────

class Task {
  done = false;

  constructor(readonly id: string) {}

  toggle() {
    this.done = !this.done;
  }
}

describe('devtools: a jump restores a nested object in place', () => {
  afterEach(() => {
    deleteExtension();
  });

  it('a jump by JSON on a sealed store whose methods are own fields writes the data and keeps every method', () => {
    const sent = fakeExtension();
    const store = createClassyStore({
      count: 0,
      bump() {
        this.count++;
      },
      reset: () => {},
    });
    Object.seal(store);
    connect(store);
    const logged = spyOn(console, 'error').mockImplementation(() => {});
    try {
      dispatch(sent[0], {type: 'JUMP_TO_STATE', actionId: 40}, {count: 3});
      expect(logged).not.toHaveBeenCalled();
    } finally {
      logged.mockRestore();
    }
    expect(store.count).toBe(3);
    expect(typeof store.reset).toBe('function');
    store.bump();
    expect(store.count).toBe(4);
  });

  it('a jump by JSON on a store that is not extensible skips a field it does not have, and writes the rest', () => {
    const sent = fakeExtension();
    const store = createClassyStore({count: 0});
    Object.preventExtensions(store);
    connect(store);

    dispatch(
      sent[0],
      {type: 'JUMP_TO_STATE', actionId: 40},
      {count: 3, added: 1},
    );

    expect({...store}).toEqual({count: 3});
  });

  it('a jump by JSON neither writes nor deletes a function field, and a jump by id puts one back by reference', () => {
    const sent = fakeExtension();
    const first = () => 'first';
    const store = createClassyStore({
      count: 0,
      describe: first,
      bump() {
        this.count++;
      },
    });
    connect(store);
    const bump = store.bump;
    store.describe = () => 'second';

    dispatch(
      sent[0],
      {type: 'JUMP_TO_STATE', actionId: 40},
      {count: 3, describe: 5},
    );
    expect(store.count).toBe(3);
    expect(store.describe()).toBe('second');
    expect(store.bump).toBe(bump);

    dispatch(sent[0], {type: 'JUMP_TO_STATE', actionId: 0}, {});
    expect(store.count).toBe(0);
    expect(snapshot(store).describe).toBe(first);
    expect(store.bump).toBe(bump);
  });

  it('a jump by JSON on a root with a read-only field that differs writes nothing, and logs restore-locked', () => {
    const sent = fakeExtension();
    const store = createClassyStore({count: 0, x: 1});
    Object.defineProperty(store, 'x', {writable: false});
    connect(store);
    const logged = spyOn(console, 'error').mockImplementation(() => {});
    try {
      dispatch(
        sent[0],
        {type: 'JUMP_TO_STATE', actionId: 40},
        {count: 3, x: 2},
      );
      expect(logged).toHaveBeenCalledTimes(1);
    } finally {
      logged.mockRestore();
    }
    expect({...store}).toEqual({count: 0, x: 1});
  });

  it('a jump by JSON does not count a read-only function field it does not write', () => {
    const sent = fakeExtension();
    const store = createClassyStore({count: 0, bump: () => {}});
    Object.defineProperty(store, 'bump', {writable: false});
    connect(store);
    const logged = spyOn(console, 'error').mockImplementation(() => {});
    try {
      dispatch(
        sent[0],
        {type: 'JUMP_TO_STATE', actionId: 40},
        {count: 3, bump: 5},
      );
      expect(logged).not.toHaveBeenCalled();
    } finally {
      logged.mockRestore();
    }
    expect(store.count).toBe(3);
    expect(typeof store.bump).toBe('function');
  });

  it('a jump by id puts back each row as the store that was made', () => {
    const sent = fakeExtension();
    const made = ['a', 'b', 'c'].map((id) => createClassyStore(new Task(id)));
    const list = createClassyStore({rows: [...made]});
    connect(list);
    list.rows[1].toggle();
    list.rows[1].toggle();

    dispatch(sent[0], {type: 'JUMP_TO_ACTION', actionId: 1}, {});

    expect(list.rows[1].done).toBe(true);
    list.rows.forEach((row, at) => {
      expect(row).toBe(made[at]);
    });
    expect(Object.isFrozen(list.rows[0])).toBe(false);
    list.rows[0].toggle();
    expect(made[0].done).toBe(true);
  });

  it('a jump by JSON restores each row that is a store in place, and it keeps its class (R2, R8)', () => {
    const sent = fakeExtension();
    const made = ['a', 'b'].map((id) => createClassyStore(new Task(id)));
    const list = createClassyStore({rows: [...made]});
    connect(list);

    dispatch(
      sent[0],
      {type: 'JUMP_TO_ACTION', actionId: 40},
      {rows: [{id: 'a', done: true}]},
    );

    expect(list.rows).toHaveLength(1);
    expect(list.rows[0]).toBe(made[0]);
    expect({...list.rows[0]}).toEqual({id: 'a', done: true});
    expect(list.rows[0]).toBeInstanceOf(Task);
  });

  it.each([
    [
      '{n: 1, self: store}, n = 2',
      () => {
        const store = createClassyStore({n: 1, self: null as unknown});
        store.self = store;
        return store as Record<string, unknown>;
      },
      (store: Record<string, unknown>) => {
        store.n = 2;
      },
      (store: Record<string, unknown>) => [store.n, store.self === store],
      [1, true],
    ],
    [
      'a and b refer to each other, a.name = x',
      () => {
        type Peer = {name: string; peer: Peer | null};
        const store = createClassyStore({
          a: {name: 'a', peer: null} as Peer,
          b: {name: 'b', peer: null} as Peer,
        });
        store.a.peer = store.b;
        store.b.peer = store.a;
        return store as unknown as Record<string, unknown>;
      },
      (store: Record<string, unknown>) => {
        (store.a as {name: string}).name = 'x';
      },
      (store: Record<string, unknown>, held: Record<string, unknown>) => {
        const {a, b} = store as Record<string, {peer: unknown; name: string}>;
        return [a.name, a === held.a, b === held.b, a.peer === b, b.peer === a];
      },
      ['a', true, true, true, true],
    ],
    [
      '3 rows, each row.up is the store, rows[1].done = true',
      () => {
        const store = createClassyStore({
          rows: [0, 1, 2].map((id) => ({id, done: false, up: null as unknown})),
        });
        for (const row of store.rows) row.up = store;
        return store as unknown as Record<string, unknown>;
      },
      (store: Record<string, unknown>) => {
        (store.rows as {done: boolean}[])[1].done = true;
      },
      (store: Record<string, unknown>, held: Record<string, unknown>) => {
        const rows = store.rows as {done: boolean; up: unknown}[];
        return [
          rows.map((row) => row.done).join(),
          rows.every((row, at) => row === (held.rows as unknown[])[at]),
          rows.every((row) => row.up === store),
        ];
      },
      ['false,false,false', true, true],
    ],
    [
      '3 rows, each row.up is the rows array, rows[2].done = true',
      () => {
        const store = createClassyStore({
          rows: [0, 1, 2].map((id) => ({id, done: false, up: null as unknown})),
        });
        for (const row of store.rows) row.up = store.rows;
        return store as unknown as Record<string, unknown>;
      },
      (store: Record<string, unknown>) => {
        (store.rows as {done: boolean}[])[2].done = true;
      },
      (store: Record<string, unknown>, held: Record<string, unknown>) => {
        const rows = store.rows as {done: boolean; up: unknown}[];
        return [
          rows.map((row) => row.done).join(),
          rows.every((row, at) => row === (held.rows as unknown[])[at]),
          rows.every((row) => row.up === store.rows),
        ];
      },
      ['false,false,false', true, true],
    ],
    [
      '{n, self: store}, self = null breaks the cycle',
      () => {
        const store = createClassyStore({n: 1, self: null as unknown});
        store.self = store;
        return store as Record<string, unknown>;
      },
      (store: Record<string, unknown>) => {
        store.self = null;
      },
      (store: Record<string, unknown>) => [store.self === store],
      [true],
    ],
    [
      '{n, self: null}, self = store closes the cycle',
      () =>
        createClassyStore({n: 1, self: null as unknown}) as Record<
          string,
          unknown
        >,
      (store: Record<string, unknown>) => {
        store.self = store;
      },
      (store: Record<string, unknown>) => [store.self],
      [null],
    ],
  ])(
    '%s: a jump to entry 0 by its id returns, with one notification',
    (_, make, change, read, expected) => {
      const sent = fakeExtension();
      const store = make();
      const held = {
        a: store.a,
        b: store.b,
        rows: [...((store.rows as unknown[]) ?? [])],
      };
      connect(store);
      change(store);
      const seen = mock(() => {});
      subscribe(store, seen, {sync: true});

      dispatch(sent[0], {type: 'JUMP_TO_STATE', actionId: 0}, {});

      expect(read(store, held)).toEqual(expected);
      expect(seen).toHaveBeenCalledTimes(1);
    },
  );

  it('a jump on a frozen root writes nothing, and logs restore-locked', () => {
    const sent = fakeExtension();
    const store = createClassyStore({title: 'a', config: {x: 1}});
    connect(store);
    store.title = 'b';
    store.config.x = 2;
    Object.freeze(store);
    const seen = mock(() => {});
    subscribe(store, seen, {sync: true});
    const logged = spyOn(console, 'error').mockImplementation(() => {});
    try {
      dispatch(sent[0], {type: 'JUMP_TO_STATE', actionId: 0}, {});
      dispatch(sent[0], {type: 'JUMP_TO_STATE', actionId: 40}, {title: 'c'});
      expect(logged).toHaveBeenCalledTimes(2);
      for (const [error] of logged.mock.calls) {
        expect(error).toEqual(
          new TypeError('@codebelt/classy-store [restore-locked]'),
        );
      }
    } finally {
      logged.mockRestore();
    }
    expect(store.title).toBe('b');
    expect(store.config.x).toBe(2);
    expect(seen).not.toHaveBeenCalled();
  });
});

// ── A jump from outside goes down into the live containers (R2) ─────────────

class Counter extends ClassyStore {
  count = 0;
  label = 'counter';
  onDone = () => 'callback';
  inc = () => {
    this.count++;
  };
}

// Data is replaced; an object with behaviour of its own, or one something
// subscribes to, is restored in place (decision 49).
describe('devtools: a jump by JSON goes down into the live containers', () => {
  afterEach(() => {
    deleteExtension();
  });

  it('keeps a nested ClassyStore with its arrow method and callback, and it stays the same store', () => {
    const sent = fakeExtension();
    const child = new Counter();
    const store = createClassyStore({title: 'a', child});
    connect(store, {actionsDenylist: 'x'});
    const seen = mock(() => {});
    subscribe(store, seen, {sync: true});

    dispatch(
      sent[0],
      {type: 'JUMP_TO_STATE', actionId: 0},
      {title: 'b', child: {count: 5, label: 'counter'}},
    );

    expect(store.title).toBe('b');
    expect(store.child).toBe(child);
    expect(store.child).toBeInstanceOf(Counter);
    expect(store.child.count).toBe(5);
    expect(store.child.onDone()).toBe('callback');
    store.child.inc();
    expect(child.count).toBe(6);
    expect(seen).toHaveBeenCalledTimes(2);
  });

  it('keeps the identity and the snapshot of an unchanged row, and replaces a changed row', () => {
    const sent = fakeExtension();
    const store = createClassyStore({
      rows: [
        {id: 1, done: false},
        {id: 2, done: false},
      ],
    });
    connect(store);
    const [first, second] = store.rows;
    const firstSnapshot = snapshot(store).rows[0];
    const keysWritten: string[] = [];
    subscribe(
      second,
      () => {
        keysWritten.push(JSON.stringify(snapshot(second)));
      },
      {sync: true},
    );

    dispatch(
      sent[0],
      {type: 'JUMP_TO_STATE', actionId: 40},
      {
        rows: [
          {id: 1, done: false},
          {id: 2, done: true},
        ],
      },
    );

    expect(store.rows[0]).toBe(first);
    expect(snapshot(store).rows[0]).toBe(firstSnapshot);
    expect(store.rows[1]).not.toBe(second);
    expect({...store.rows[1]}).toEqual({id: 2, done: true});
    expect(second.done).toBe(false);
    expect(keysWritten).toEqual([]);
  });

  it('lengthens and shortens a list as a new list, in place when something subscribes to it', () => {
    const sent = fakeExtension();
    const store = createClassyStore({rows: [{id: 1}], tags: ['a', 'b', 'c']});
    connect(store);
    const rows = store.rows;
    const tags = store.tags;
    subscribe(tags, () => {});
    const [first] = rows;

    dispatch(
      sent[0],
      {type: 'JUMP_TO_STATE', actionId: 40},
      {rows: [{id: 1}, {id: 2}], tags: ['a']},
    );

    expect(store.rows).not.toBe(rows);
    expect(rows).toHaveLength(1);
    expect(store.rows[0]).toBe(first);
    expect({...store.rows[1]}).toEqual({id: 2});
    expect(Object.getPrototypeOf(store.rows[1])).toBe(Object.prototype);
    expect(store.tags).toBe(tags);
    expect([...store.tags]).toEqual(['a']);
  });

  it('replaces a sealed nested object that would refuse the restore with a copy', () => {
    const sent = fakeExtension();
    const store = createClassyStore({
      sealed: {a: 1} as Record<string, number>,
      locked: {a: 1, fixed: 1} as Record<string, number>,
    });
    Object.seal(store.sealed);
    Object.defineProperty(store.locked, 'fixed', {writable: false});
    connect(store);
    const {sealed, locked} = store;
    subscribe(sealed, () => {});
    subscribe(locked, () => {});

    dispatch(
      sent[0],
      {type: 'JUMP_TO_STATE', actionId: 40},
      {sealed: {a: 2, added: 1}, locked: {a: 2, fixed: 2}},
    );

    expect(store.sealed).not.toBe(sealed);
    expect({...store.sealed}).toEqual({a: 2, added: 1});
    expect(Object.isSealed(store.sealed)).toBe(false);
    expect(store.locked).not.toBe(locked);
    expect({...store.locked}).toEqual({a: 2, fixed: 2});
  });

  it('restores a sealed nested object in place when no write it makes is refused', () => {
    const sent = fakeExtension();
    const store = createClassyStore({sealed: {a: 1, b: 1}});
    Object.seal(store.sealed);
    connect(store);
    const {sealed} = store;
    subscribe(sealed, () => {});

    dispatch(
      sent[0],
      {type: 'JUMP_TO_STATE', actionId: 40},
      {sealed: {a: 2, b: 1}},
    );

    expect(store.sealed).toBe(sealed);
    expect({...sealed}).toEqual({a: 2, b: 1});
  });

  it('adds a field below the root, and none at the root', () => {
    const sent = fakeExtension();
    const store = createClassyStore({
      nested: {a: 1} as Record<string, unknown>,
    });
    connect(store);
    const {nested} = store;

    dispatch(
      sent[0],
      {type: 'JUMP_TO_STATE', actionId: 40},
      {nested: {a: 1, added: {deep: true}}, rootAdded: 1},
    );

    expect(store.nested).not.toBe(nested);
    expect(store.nested.added).toEqual({deep: true});
    expect(Object.keys(nested)).toEqual(['a']);
    expect(Object.keys(store)).toEqual(['nested']);
  });

  it('neither writes nor deletes a function field at any depth, and deletes a nested data field the state lacks', () => {
    const sent = fakeExtension();
    const callback = () => 'kept';
    const store = createClassyStore({
      nested: {n: 1, extra: 2, callback, other: callback} as Record<
        string,
        unknown
      >,
    });
    connect(store);

    dispatch(
      sent[0],
      {type: 'JUMP_TO_STATE', actionId: 40},
      {nested: {n: 2, callback: 5}},
    );

    expect(Object.keys(store.nested)).toEqual(['n', 'callback', 'other']);
    expect(store.nested.n).toBe(2);
    expect((store.nested.callback as () => string)()).toBe('kept');
    expect((store.nested.other as () => string)()).toBe('kept');
  });

  it('gives each place the data the state has for it, where the store holds one object twice', () => {
    const sent = fakeExtension();
    const store = createClassyStore({
      a: {n: 1} as {n: number; self?: unknown},
      b: null as unknown,
    });
    store.b = store.a;
    store.a.self = store;
    connect(store);
    const shared = store.a;

    dispatch(
      sent[0],
      {type: 'JUMP_TO_STATE', actionId: 40},
      {a: {n: 2, self: {a: {n: 9}}}, b: {n: 3}},
    );

    expect(snapshot(store)).toEqual({
      a: {n: 2, self: {a: {n: 9}}},
      b: {n: 3},
    } as never);
    expect(store.a).not.toBe(shared);
    expect(shared.n).toBe(1);
    expect(shared.self).toBe(store);
  });

  it('enters an object it keeps once: a second place gets it back while the data is the same', () => {
    const sent = fakeExtension();
    const child = new Counter();
    const store = createClassyStore({
      a: child,
      b: child as unknown,
      c: child as unknown,
    });
    connect(store);

    dispatch(
      sent[0],
      {type: 'JUMP_TO_STATE', actionId: 40},
      {
        a: {count: 5, label: 'counter'},
        b: {count: 5, label: 'counter'},
        c: {count: 6, label: 'counter'},
      },
    );

    expect(store.a).toBe(child);
    expect(store.b).toBe(child);
    expect(child.count).toBe(5);
    expect(store.c).not.toBe(child);
    expect(store.c).toEqual({count: 6, label: 'counter'});
  });

  it('copies a value whose live field is not a container of the same kind', () => {
    const sent = fakeExtension();
    const store = createClassyStore({
      list: [1, 2] as unknown,
      object: {a: 1} as unknown,
      empty: null as unknown,
      frozen: Object.freeze({a: 1}) as unknown,
    });
    connect(store);
    const {list, object} = store;

    dispatch(
      sent[0],
      {type: 'JUMP_TO_STATE', actionId: 40},
      {list: {a: 1}, object: [1], empty: {b: 1}, frozen: {a: 2}},
    );

    expect(store.list).not.toBe(list);
    expect(store.list).toEqual({a: 1});
    expect(store.object).not.toBe(object);
    expect(store.object).toEqual([1]);
    expect(store.empty).toEqual({b: 1});
    expect(store.frozen).toEqual({a: 2});
    expect(Object.isFrozen(store.frozen)).toBe(false);
  });

  it('IMPORT_STATE drops an own __proto__ key in place, on a nested object without a prototype', () => {
    const sent = fakeExtension();
    const bare = Object.assign(Object.create(null), {a: 1});
    const store = createClassyStore({bare: bare as Record<string, unknown>});
    connect(store);
    const live = store.bare;
    subscribe(live, () => {});

    dispatch(sent[0], {
      type: 'IMPORT_STATE',
      nextLiftedState: {
        computedStates: [
          {state: JSON.parse('{"bare":{"a":2,"__proto__":{"x":1}}}')},
        ],
      },
    });

    expect(store.bare).toBe(live);
    expect(Reflect.ownKeys(live)).toEqual(['a']);
    expect(live.a).toBe(2);
  });

  it('does not count an own __proto__ key of the state as a key to add to an object that is not extensible', () => {
    const sent = fakeExtension();
    const bare = Object.assign(Object.create(null), {a: 1});
    const store = createClassyStore({bare: bare as Record<string, unknown>});
    Object.preventExtensions(store.bare);
    connect(store);
    const live = store.bare;
    subscribe(live, () => {});

    dispatch(sent[0], {
      type: 'IMPORT_STATE',
      nextLiftedState: {
        computedStates: [
          {state: JSON.parse('{"bare":{"a":2,"__proto__":{"x":1}}}')},
        ],
      },
    });

    expect(store.bare).toBe(live);
    expect(live.a).toBe(2);
  });

  it('puts one object of the state met twice at both places, as one new object', () => {
    const sent = fakeExtension();
    const store = createClassyStore({a: {n: 1}, b: {n: 2}});
    connect(store);
    const {a} = store;
    const shared = {n: 5};

    // IMPORT_STATE hands the state over as it is, so it can hold one object
    // twice; JSON cannot.
    dispatch(sent[0], {
      type: 'IMPORT_STATE',
      nextLiftedState: {computedStates: [{state: {a: shared, b: shared}}]},
    });

    expect(store.a).toBe(store.b);
    expect(store.a.n).toBe(5);
    expect(a.n).toBe(1);
  });
});
