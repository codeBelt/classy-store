import {afterEach, describe, expect, it, mock} from 'bun:test';
import {createClassyStore, installedMethodHook} from '../../core/core';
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

    expect(ext.connect).toHaveBeenCalledWith({name: 'MyStore'});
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

    expect(ext.connect).toHaveBeenCalledWith({name: 'ClassyStore'});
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
