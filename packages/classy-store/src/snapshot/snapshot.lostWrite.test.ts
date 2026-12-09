import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  type Mock,
  spyOn,
} from 'bun:test';
import {ClassyStore, codedMessage, createClassyStore} from '../core/core';
import {snapshot} from './snapshot';

/**
 * Decision 36: in development, a snapshot asked for after a field of the raw
 * object changed without a write through the store logs `lost-write` once,
 * with the field's name. The comparison runs at most once per task for a
 * store. The rows follow the table of `spike-classes.md`, C4, for (b).
 */

/** Let the microtasks queued so far run, so the next snapshot is a new task's. */
const nextTask = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

const lostWrite = (field: string) => codedMessage('lost-write', field);

let warn: Mock<typeof console.warn>;

beforeEach(() => {
  warn = spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  warn.mockRestore();
});

/** Cache a snapshot, run `act`, then ask for a snapshot again. */
async function snapshotAround<T extends object>(
  store: T,
  act: (store: T) => unknown,
): Promise<void> {
  snapshot(store);
  await act(store);
  snapshot(store);
}

describe('a lost write is reported', () => {
  // The check runs inside `try`, so an error in it would hide the report:
  // fields of null and undefined come before the one written.
  it('for a field after fields that hold null and undefined', () => {
    const raw = {none: null, missing: undefined, count: 0};
    const store = createClassyStore(raw);
    snapshot(store);
    raw.count = 1;
    snapshot(store);
    expect(warn.mock.calls).toEqual([[lostWrite('count')]]);
  });

  it('for an arrow function that writes this.count', async () => {
    class Counter {
      count = 0;
      increment = () => {
        this.count++;
      };
    }
    const store = createClassyStore(new Counter());
    await snapshotAround(store, (s) => s.increment());
    expect(warn.mock.calls).toEqual([[lostWrite('count')]]);
  });

  it('for an async arrow function that writes', async () => {
    class Counter {
      count = 0;
      load = async () => {
        await Promise.resolve();
        this.count = 5;
      };
    }
    const store = createClassyStore(new Counter());
    await snapshotAround(store, (s) => s.load());
    expect(warn.mock.calls).toEqual([[lostWrite('count')]]);
  });

  it('for an arrow function that pushes to this.rows', async () => {
    class List {
      rows: number[] = [];
      add = (row: number) => {
        this.rows.push(row);
      };
    }
    const store = createClassyStore(new List());
    await snapshotAround(store, (s) => s.add(1));
    expect(warn.mock.calls).toEqual([[lostWrite('rows')]]);
  });

  it('for an arrow function that replaces this.rows', async () => {
    class List {
      rows: number[] = [];
      reset = () => {
        this.rows = [1];
      };
    }
    const store = createClassyStore(new List());
    await snapshotAround(store, (s) => s.reset());
    expect(warn.mock.calls).toEqual([[lostWrite('rows')]]);
  });

  it('for a method bound in the constructor', async () => {
    class Counter {
      count = 0;
      constructor() {
        this.increment = this.increment.bind(this);
      }
      increment() {
        this.count++;
      }
    }
    const store = createClassyStore(new Counter());
    await snapshotAround(store, (s) => s.increment());
    expect(warn.mock.calls).toEqual([[lostWrite('count')]]);
  });

  it('for an arrow function compiled to ES5, over a saved this', async () => {
    class Counter {
      count = 0;
      increment: () => void;
      constructor() {
        this.increment = () => {
          this.count++;
        };
      }
    }
    const store = createClassyStore(new Counter());
    await snapshotAround(store, (s) => s.increment());
    expect(warn.mock.calls).toEqual([[lostWrite('count')]]);
  });

  it('for a timer the constructor started', async () => {
    class Clock {
      ticks = 0;
      constructor() {
        setTimeout(() => {
          this.ticks++;
        }, 0);
      }
    }
    const store = createClassyStore(new Clock());
    await snapshotAround(store, () => nextTask());
    expect(warn.mock.calls).toEqual([[lostWrite('ticks')]]);
  });

  it('for a write through the raw object', async () => {
    const raw = {count: 0, label: 'a'};
    const store = createClassyStore(raw);
    await snapshotAround(store, () => {
      raw.label = 'b';
    });
    expect(warn.mock.calls).toEqual([[lostWrite('label')]]);
  });

  it('for a field added to the raw object', async () => {
    const raw: {count: number; extra?: number} = {count: 0};
    const store = createClassyStore(raw);
    await snapshotAround(store, () => {
      raw.extra = 1;
    });
    expect(warn.mock.calls).toEqual([[lostWrite('extra')]]);
  });

  it('for a symbol field, by its description', async () => {
    const key = Symbol('hidden');
    const raw: Record<symbol, number> = {[key]: 0};
    const store = createClassyStore(raw);
    await snapshotAround(store, () => {
      raw[key] = 1;
    });
    expect(warn.mock.calls).toEqual([[lostWrite('Symbol(hidden)')]]);
  });

  it('naming the first field that differs, once', async () => {
    const raw = {a: 0, b: 0, c: 0};
    const store = createClassyStore(raw);
    await snapshotAround(store, () => {
      raw.b = 1;
      raw.c = 1;
    });
    expect(warn.mock.calls).toEqual([[lostWrite('b')]]);
  });
});

describe('nothing is reported', () => {
  it('when every write went through the store', async () => {
    class Counter {
      count = 0;
      nested = {value: 0};
      rows = [{n: 0}];
      increment() {
        this.count++;
        this.nested.value++;
        this.rows.push({n: this.count});
      }
    }
    const store = createClassyStore(new Counter());
    await snapshotAround(store, (s) => s.increment());
    await nextTask();
    snapshot(store);
    expect(warn).not.toHaveBeenCalled();
  });

  it.each([
    {
      kind: 'an arrow function that only reads this',
      make: () =>
        new (class {
          count = 0;
          run = () => this.count;
        })(),
    },
    {
      kind: 'an arrow function that does not use this',
      make: () =>
        new (class {
          count = 0;
          run = (value = 1) => value + 1;
        })(),
    },
    {
      kind: 'an arrow function with defaults',
      make: () =>
        new (class {
          count = 0;
          run = (a = Math.max(1, 2), b = () => 3) => a + b();
        })(),
    },
    {
      kind: 'an arrow function made elsewhere, over another this',
      make: () => {
        const other = {
          n: 0,
          make() {
            return () => {
              this.n++;
            };
          },
        };
        return new (class {
          count = 0;
          run = other.make();
        })();
      },
    },
    {
      kind: 'an arrow function made elsewhere, without this',
      make: () => {
        const double = (value = 1) => value * 2;
        return new (class {
          count = 0;
          run = double;
        })();
      },
    },
    {
      kind: 'a method borrowed from another object',
      make: () => {
        const library = {
          run(this: {count: number}) {
            this.count++;
          },
        };
        return new (class {
          count = 0;
          run = library.run;
        })();
      },
    },
    {
      kind: 'a function expression assigned in the constructor',
      make: () =>
        new (class {
          count = 0;
          run: () => void;
          constructor() {
            this.run = function (this: {count: number}) {
              this.count++;
            };
          }
        })(),
    },
  ])('for $kind', async ({make}) => {
    const store = createClassyStore(make());
    await snapshotAround(store, (s) => s.run());
    await nextTask();
    snapshot(store);
    expect(warn).not.toHaveBeenCalled();
  });

  it('for a ClassyStore subclass whose arrow function writes this.count', async () => {
    class Counter extends ClassyStore {
      count = 0;
      increment = () => {
        this.count++;
      };
    }
    const store = new Counter();
    await snapshotAround(store, (s) => s.increment());
    expect(snapshot(store).count).toBe(1);
    expect(warn).not.toHaveBeenCalled();
  });

  it('for a write two levels down, which the check does not see', async () => {
    class Todos {
      deep = [{done: false}];
      finish = () => {
        this.deep[0].done = true;
      };
    }
    const store = createClassyStore(new Todos());
    await snapshotAround(store, (s) => s.finish());
    expect(warn).not.toHaveBeenCalled();
  });

  it('for an own accessor of the raw object', async () => {
    let value = 0;
    const raw = {
      get live() {
        return value;
      },
    };
    const store = createClassyStore(raw);
    await snapshotAround(store, () => {
      value = 1;
    });
    expect(warn).not.toHaveBeenCalled();
  });

  it('for a store whose root is an array', async () => {
    const raw = [1, 2];
    const store = createClassyStore(raw);
    await snapshotAround(store, () => {
      raw.push(3);
    });
    expect(warn).not.toHaveBeenCalled();
  });

  it('for fields that hold objects the store shares with its snapshot', async () => {
    class Holder {
      at = new Date(0);
      fn = (value: number) => value;
      frozen = Object.freeze({n: 1});
      child = createClassyStore({n: 1});
    }
    const store = createClassyStore(new Holder());
    await snapshotAround(store, (s) => s.fn(1));
    expect(warn).not.toHaveBeenCalled();
  });

  it('when a write through the store came after the lost write', async () => {
    const raw = {count: 0, label: 'a'};
    const store = createClassyStore(raw);
    await snapshotAround(store, () => {
      raw.label = 'b';
      store.count++;
    });
    expect(snapshot(store).label).toBe('b');
    expect(warn).not.toHaveBeenCalled();
  });
});

describe('how often it is reported', () => {
  it('once per object, however many lost writes follow', async () => {
    const raw = {count: 0, label: 'a'};
    const store = createClassyStore(raw);
    await snapshotAround(store, () => {
      raw.count = 1;
    });
    await nextTask();
    raw.label = 'b';
    snapshot(store);
    await nextTask();
    snapshot(store);
    expect(warn.mock.calls).toEqual([[lostWrite('count')]]);
  });

  it('once per object for two stores, each of its own field', async () => {
    const first = {a: 0};
    const second = {b: 0};
    const one = createClassyStore(first);
    const two = createClassyStore(second);
    snapshot(one);
    snapshot(two);
    first.a = 1;
    second.b = 1;
    snapshot(one);
    snapshot(two);
    expect(warn.mock.calls).toEqual([[lostWrite('a')], [lostWrite('b')]]);
  });

  it('compares once per task: a lost write after the check waits for the next task', async () => {
    const raw = {count: 0};
    const store = createClassyStore(raw);
    snapshot(store);
    snapshot(store);
    raw.count = 1;
    snapshot(store);
    expect(warn).not.toHaveBeenCalled();
    await Promise.resolve();
    snapshot(store);
    expect(warn.mock.calls).toEqual([[lostWrite('count')]]);
  });

  it('compares each store once per task, not only the last one asked for', async () => {
    const first = {a: 0};
    const second = {b: 0};
    const one = createClassyStore(first);
    const two = createClassyStore(second);
    snapshot(one);
    snapshot(two);
    snapshot(one);
    snapshot(two);
    first.a = 1;
    second.b = 1;
    snapshot(one);
    snapshot(two);
    expect(warn).not.toHaveBeenCalled();
    await Promise.resolve();
    snapshot(two);
    snapshot(one);
    expect(warn.mock.calls).toEqual([[lostWrite('b')], [lostWrite('a')]]);
  });

  it('keeps a store compared in a microtask marked until the microtask its own check queued', async () => {
    const one = createClassyStore({a: 0});
    const two = createClassyStore({b: 0});
    const third = {c: 0};
    const three = createClassyStore(third);
    for (const store of [one, two, three]) snapshot(store);
    await nextTask();
    let seenInY = -1;
    const done = new Promise<void>((resolve) => {
      // The first check of the task queues the microtask that clears the
      // marks; X runs after it, and Y after X.
      snapshot(one);
      queueMicrotask(() => {
        queueMicrotask(() => {
          snapshot(three);
          seenInY = warn.mock.calls.length;
          resolve();
        });
        snapshot(three);
        third.c = 1;
      });
      snapshot(two);
    });
    await done;
    expect(seenInY).toBe(0);
    await nextTask();
    snapshot(three);
    expect(warn.mock.calls).toEqual([[lostWrite('c')]]);
  });
});

describe('where there is no process', () => {
  /**
   * Run `body` with `process` replaced as `how` says: gone, `undefined`, or
   * an object without `env`. Each makes the read throw, which counts as
   * production (finding C6.1).
   */
  function withoutProcess(
    how: 'deleted' | 'undefined' | 'no env',
    body: () => void,
  ) {
    const descriptor = Object.getOwnPropertyDescriptor(
      globalThis,
      'process',
    ) as PropertyDescriptor;
    if (how === 'deleted') {
      delete (globalThis as {process?: unknown}).process;
    } else {
      Object.defineProperty(globalThis, 'process', {
        value: how === 'undefined' ? undefined : {},
        configurable: true,
        writable: true,
      });
    }
    try {
      body();
    } finally {
      Object.defineProperty(globalThis, 'process', descriptor);
    }
  }

  it.each(['deleted', 'undefined', 'no env'] as const)(
    'logs nothing and throws nothing where process is %s, and the snapshot is handed out',
    (how) => {
      const raw = {count: 0};
      const store = createClassyStore(raw);
      const first = snapshot(store);
      raw.count = 1;
      let second: unknown;
      withoutProcess(how, () => {
        second = snapshot(store);
      });
      expect(second).toBe(first);
      expect(warn).not.toHaveBeenCalled();
    },
  );

  it('reports in the next task once process is back', async () => {
    const raw = {count: 0};
    const store = createClassyStore(raw);
    snapshot(store);
    raw.count = 1;
    withoutProcess('deleted', () => {
      snapshot(store);
    });
    expect(warn).not.toHaveBeenCalled();
    await nextTask();
    snapshot(store);
    expect(warn.mock.calls).toEqual([[lostWrite('count')]]);
  });
});

describe('in production', () => {
  let before: string | undefined;

  beforeEach(() => {
    before = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
  });

  afterEach(() => {
    if (before === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = before;
  });

  it('logs nothing', async () => {
    class Counter {
      count = 0;
      increment = () => {
        this.count++;
      };
    }
    const store = createClassyStore(new Counter());
    await snapshotAround(store, (s) => s.increment());
    await nextTask();
    snapshot(store);
    expect(snapshot(store).count).toBe(0);
    expect(warn).not.toHaveBeenCalled();
  });
});

describe('how often the environment is read by cached snapshots', () => {
  /**
   * Put a stand-in `process` whose `NODE_ENV` is `value` in place of the real
   * one. It counts the reads; `restore` puts the real one back.
   */
  function standInProcess(value: string) {
    const descriptor = Object.getOwnPropertyDescriptor(
      globalThis,
      'process',
    ) as PropertyDescriptor;
    const counter = {
      reads: 0,
      restore: () => Object.defineProperty(globalThis, 'process', descriptor),
    };
    const env = {
      get NODE_ENV() {
        counter.reads++;
        return value;
      },
    };
    Object.defineProperty(globalThis, 'process', {
      value: {env},
      configurable: true,
      writable: true,
    });
    return counter;
  }

  it.each(['production', 'development'])(
    'where NODE_ENV is %s, at most once per store per task',
    async (value) => {
      const one = createClassyStore({a: 0});
      const two = createClassyStore({b: 0});
      snapshot(one);
      snapshot(two);
      await nextTask();
      const stand = standInProcess(value);
      try {
        for (let index = 0; index < 100; index++) {
          snapshot(one);
          snapshot(two);
        }
        await Promise.resolve();
        for (let index = 0; index < 100; index++) snapshot(one);
      } finally {
        stand.restore();
      }
      expect(stand.reads).toBe(3);
    },
  );

  it('in production, marks the store, so development waits for the next task', async () => {
    const raw = {count: 0};
    const store = createClassyStore(raw);
    snapshot(store);
    await nextTask();
    raw.count = 1;
    const stand = standInProcess('production');
    try {
      snapshot(store);
    } finally {
      stand.restore();
    }
    snapshot(store);
    expect(warn).not.toHaveBeenCalled();
    await Promise.resolve();
    snapshot(store);
    expect(warn.mock.calls).toEqual([[lostWrite('count')]]);
  });
});
