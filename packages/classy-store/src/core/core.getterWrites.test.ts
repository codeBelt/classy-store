import {describe, expect, it, mock} from 'bun:test';
import {createClassyStore, subscribe} from './core';

/**
 * Decision 10: a getter must not write to the object it is computed on. On
 * the live store such a write throws a `TypeError` with the code
 * `getter-write` that names the field, and nothing is written and nobody is
 * told. A write to another store, to a child, and a store constructed inside
 * a getter are allowed.
 */

const message = (field: string) =>
  `@codebelt/classy-store [getter-write]: ${field}`;

/** What reading `read` threw, or `returned` when it did not throw. */
function thrown(read: () => unknown): unknown {
  try {
    read();
  } catch (error) {
    return error;
  }
  return 'returned';
}

/** A synchronous subscriber, so a notification is seen at once. */
function watch(store: object) {
  const listener = mock(() => {});
  subscribe(store, listener, {sync: true});
  return listener;
}

describe('a getter that writes to its own object, on the live store', () => {
  it('throws a TypeError that names the field when it fills a cache field', () => {
    class Model {
      n = 2;
      cache?: number;

      get doubled(): number {
        this.cache ??= this.n * 2;
        return this.cache;
      }
    }
    const store = createClassyStore(new Model());
    const listener = watch(store);

    const error = thrown(() => store.doubled);

    expect(error).toBeInstanceOf(TypeError);
    expect((error as Error).message).toBe(message('cache'));
    expect(store.cache).toBeUndefined();
    expect(listener).not.toHaveBeenCalled();
  });

  it('throws again on the next read, and the other getters keep working', () => {
    class Model {
      n = 2;
      seen = 0;

      get noisy(): number {
        this.seen = this.n;
        return this.n;
      }

      get plain(): number {
        return this.n + 1;
      }
    }
    const store = createClassyStore(new Model());

    expect(() => store.noisy).toThrow(new TypeError(message('seen')));
    expect(() => store.noisy).toThrow(new TypeError(message('seen')));
    expect(store.plain).toBe(3);
    expect(store.seen).toBe(0);
  });

  it('throws for a write that would change nothing', () => {
    const store = createClassyStore({
      n: 1,
      get same(): number {
        this.n = 1;
        return this.n;
      },
    });

    expect(() => store.same).toThrow(new TypeError(message('n')));
  });

  it('throws for a delete through `this`, and the field stays', () => {
    const store = createClassyStore<{n?: number; readonly gone: boolean}>({
      n: 1,
      get gone() {
        delete this.n;
        return true;
      },
    });
    const listener = watch(store);

    expect(() => store.gone).toThrow(new TypeError(message('n')));
    expect(store.n).toBe(1);
    expect(listener).not.toHaveBeenCalled();
  });

  it('throws for a definition through `this`, and the field keeps its value', () => {
    const store = createClassyStore({
      n: 1,
      get defined(): number {
        Object.defineProperty(this, 'n', {value: 9});
        return this.n;
      },
    });
    const listener = watch(store);

    expect(() => store.defined).toThrow(new TypeError(message('n')));
    expect(store.n).toBe(1);
    expect(listener).not.toHaveBeenCalled();
  });

  it('throws in a getter compiled as code that is not strict', () => {
    const make = Function(
      'return {n: 1, get v() { this.n = 5; return this.n; }}',
    ) as () => {n: number; readonly v: number};
    const store = createClassyStore(make());

    expect(() => store.v).toThrow(new TypeError(message('n')));
    expect(store.n).toBe(1);
  });

  it('throws when a method the getter calls writes its own object', () => {
    class Model {
      count = 0;

      bump() {
        this.count++;
      }

      get bumped(): number {
        this.bump();
        return this.count;
      }
    }
    const store = createClassyStore(new Model());
    const listener = watch(store);

    expect(() => store.bumped).toThrow(new TypeError(message('count')));
    expect(store.count).toBe(0);
    expect(listener).not.toHaveBeenCalled();
  });

  it('throws when a getter read by another getter writes its own object', () => {
    class Model {
      n = 1;
      log = '';

      get inner(): number {
        this.log = 'inner ran';
        return this.n;
      }

      get outer(): number {
        return this.inner + 1;
      }
    }
    const store = createClassyStore(new Model());

    expect(() => store.outer).toThrow(new TypeError(message('log')));
    expect(store.log).toBe('');
  });

  it('names a symbol-keyed field by its description', () => {
    const key = Symbol('hidden');
    const store = createClassyStore<{[key]?: number; readonly v: number}>({
      get v() {
        this[key] = 1;
        return 1;
      },
    });

    expect(() => store.v).toThrow(new TypeError(message('Symbol(hidden)')));
  });

  it('lets the store be written once the getter has returned or thrown', () => {
    class Model {
      n = 1;

      get broken(): number {
        this.n = 2;
        return this.n;
      }
    }
    const store = createClassyStore(new Model());
    expect(() => store.broken).toThrow(TypeError);

    store.n = 3;

    expect(store.n).toBe(3);
  });
});

describe('a getter that writes elsewhere, on the live store', () => {
  it('writes another store and notifies its subscribers', () => {
    const other = createClassyStore({n: 0});
    const listener = watch(other);
    const store = createClassyStore({
      get v(): number {
        other.n = 1;
        return other.n;
      },
    });

    expect(store.v).toBe(1);
    expect(other.n).toBe(1);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('calls a method of another store that writes it', () => {
    class Counter {
      count = 0;

      bump() {
        this.count++;
      }
    }
    const counter = createClassyStore(new Counter());
    const store = createClassyStore({
      get v(): number {
        counter.bump();
        return counter.count;
      },
    });

    expect(store.v).toBe(1);
    expect(counter.count).toBe(1);
  });

  it('writes a child object of its own object', () => {
    const store = createClassyStore({
      child: {x: 0},
      get v(): number {
        this.child.x = 1;
        return this.child.x;
      },
    });

    expect(store.v).toBe(1);
    expect(store.child.x).toBe(1);
  });

  it('pushes to a child array of its own object', () => {
    const store = createClassyStore({
      list: [] as number[],
      get v(): number {
        this.list.push(1);
        return this.list.length;
      },
    });

    expect(store.v).toBe(1);
    expect(store.list).toEqual([1]);
  });

  it('builds a store inside the getter and writes it through a method', () => {
    class Inner {
      n = 0;

      set(value: number) {
        this.n = value;
      }
    }
    const store = createClassyStore({
      get v(): number {
        const inner = createClassyStore(new Inner());
        inner.set(7);
        inner.n++;
        return inner.n;
      },
    });

    expect(store.v).toBe(8);
  });
});
