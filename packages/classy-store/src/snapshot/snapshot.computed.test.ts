import {describe, expect, it, mock} from 'bun:test';
import {ClassyStore, createClassyStore, subscribe} from '../core/core';
import {snapshot} from './snapshot';

/** Helper: flush the queueMicrotask-based batching. */
const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

// ── Snapshot memoization tests ──────────────────────────────────────────────

describe('computed getters — snapshot memoization', () => {
  // 9. Snapshot getter computes only once
  it('snapshot getter computes only once (verified by call counter)', () => {
    let callCount = 0;

    class Store {
      items = ['a', 'b', 'c'];

      get count() {
        callCount++;
        return this.items.length;
      }
    }

    const s = createClassyStore(new Store());
    const snap = snapshot(s);

    expect(snap.count).toBe(3);
    expect(snap.count).toBe(3);
    expect(snap.count).toBe(3);

    expect(callCount).toBe(1); // computed only once on the snapshot
  });

  // 10. Snapshot getter returns same reference on repeated access
  it('snapshot getter returns the same reference on repeated access', () => {
    class Store {
      items = ['a', 'b', 'c'];

      get filtered() {
        return this.items.filter((item) => item !== 'b');
      }
    }

    const s = createClassyStore(new Store());
    const snap = snapshot(s);

    const result1 = snap.filtered;
    const result2 = snap.filtered;

    expect(result1).toBe(result2); // same reference — memoized
    expect(result1).toEqual(['a', 'c']);
  });

  // 10b. Cross-snapshot reference stability when deps unchanged
  it('returns same reference across snapshots when getter deps have not changed', async () => {
    class TodoStore {
      todos = [{text: 'Buy milk', done: false}];
      theme = 'dark';

      get activeTodos() {
        return this.todos.filter((todo) => !todo.done);
      }

      setTheme(value: string) {
        this.theme = value;
      }
    }

    const s = createClassyStore(new TodoStore());

    const snap1 = snapshot(s);
    const result1 = snap1.activeTodos;

    s.setTheme('light');
    await flush();

    const snap2 = snapshot(s);
    expect(snap2).not.toBe(snap1); // different snapshot

    const result2 = snap2.activeTodos;
    expect(result1).toBe(result2); // SAME reference — cross-snapshot memo
  });

  // 11. Different snapshots compute independently
  it('different snapshots compute independently', async () => {
    class Store {
      count = 5;

      get doubled() {
        return this.count * 2;
      }

      setCount(value: number) {
        this.count = value;
      }
    }

    const s = createClassyStore(new Store());

    const snap1 = snapshot(s);
    expect(snap1.doubled).toBe(10);

    s.setCount(10);
    await flush();

    const snap2 = snapshot(s);
    expect(snap2.doubled).toBe(20);

    // snap1 still returns the old value
    expect(snap1.doubled).toBe(10);
  });

  // 11c. Snapshot getter recomputes when a sub-tree dep is replaced
  it('snapshot getter returns new value when dep sub-tree is replaced', async () => {
    class Store {
      items = [1, 2, 3];

      get count() {
        return this.items.length;
      }

      setItems(newItems: number[]) {
        this.items = newItems;
      }
    }

    const s = createClassyStore(new Store());

    const snap1 = snapshot(s);
    expect(snap1.count).toBe(3);

    s.setItems([10]);
    await flush();

    const snap2 = snapshot(s);
    expect(snap2.count).toBe(1); // must reflect the new items, not stale cache
  });

  // 12. Snapshot getter reads frozen snapshot data correctly
  it('snapshot getter reads frozen data correctly', () => {
    class Store {
      firstName = 'John';
      lastName = 'Doe';

      get fullName() {
        return `${this.firstName} ${this.lastName}`;
      }
    }

    const s = createClassyStore(new Store());
    const snap = snapshot(s);

    expect(snap.fullName).toBe('John Doe');
    expect(Object.isFrozen(snap)).toBe(true);
  });
});

describe('computed getters — a getter that returns a node, on snapshots', () => {
  it('gives a getter that reads a node returned by another getter the new result on the next snapshot', () => {
    class Model {
      rows = [{p: 1}];

      get first(): {p: number} {
        return this.rows[0];
      }

      get firstP(): number {
        return this.first.p;
      }
    }
    const store = createClassyStore(new Model());
    expect(snapshot(store).firstP).toBe(1);

    store.rows[0].p = 2;

    expect(snapshot(store).firstP).toBe(2);
  });
});

describe('computed getters — nested getters and cycles, on snapshots', () => {
  it('runs each nested getter once, and none again on the next snapshot after an unrelated write', () => {
    const runs = {a: 0, b: 0, c: 0};
    class Chain {
      n = 1;
      unrelated = 0;

      get a(): number {
        runs.a++;
        return this.n + 1;
      }

      get b(): number {
        runs.b++;
        return this.a + 1;
      }

      get c(): number {
        runs.c++;
        return this.b + 1;
      }
    }
    const store = createClassyStore(new Chain());
    expect(snapshot(store).c).toBe(4);
    expect(runs).toEqual({a: 1, b: 1, c: 1});

    store.unrelated = 1;
    const next = snapshot(store);

    expect([next.c, next.b, next.a]).toEqual([4, 3, 2]);
    expect(runs).toEqual({a: 1, b: 1, c: 1});

    store.n = 2;

    expect(snapshot(store).c).toBe(5);
    expect(runs).toEqual({a: 2, b: 2, c: 2});
  });

  it('reports a cycle of getters with the code and the path, and leaves the other getters working', () => {
    class Model {
      looped = true;

      get a(): number {
        return this.looped ? this.b : 0;
      }

      get b(): number {
        return this.a + 1;
      }

      get fine(): string {
        return 'fine';
      }
    }
    const store = createClassyStore(new Model());
    const snap = snapshot(store);

    expect(() => snap.b).toThrow(
      new Error('@codebelt/classy-store [getter-cycle]: b → a → b'),
    );
    expect(() => snap.a).toThrow(
      new Error('@codebelt/classy-store [getter-cycle]: a → b → a'),
    );
    expect(snap.fine).toBe('fine');

    store.looped = false;
    const open = snapshot(store);
    expect([open.b, open.a]).toEqual([1, 0]);

    store.looped = true;
    expect(() => snapshot(store).b).toThrow(
      new Error('@codebelt/classy-store [getter-cycle]: b → a → b'),
    );
  });

  it('gives a getter that catches a cycle error its fallback, also after an unrelated write, and the right result once the cycle opens', () => {
    class Model {
      looped = true;
      other = 0;

      get a(): number {
        try {
          return this.looped ? this.b : 0;
        } catch {
          return -1;
        }
      }

      get b(): number {
        return this.a + 1;
      }
    }
    const store = createClassyStore(new Model());
    expect(snapshot(store).b).toBe(0);

    store.other = 1;
    expect(snapshot(store).b).toBe(0);

    store.looped = false;
    expect(snapshot(store).b).toBe(1);
    expect(snapshot(store).a).toBe(0);
  });
});

describe('computed getters — snapshots of nested objects and older snapshots', () => {
  it('does not take a getter that reads a getter of the same name on a nested object for a cycle', () => {
    const store = createClassyStore({
      lines: {
        prices: [2, 3],
        get total(): number {
          return this.prices.reduce((sum, price) => sum + price, 0);
        },
      },
      shipping: 4,
      get total(): number {
        return this.lines.total + this.shipping;
      },
    });

    expect(snapshot(store).total).toBe(9);
  });

  it('keeps every getter result of an older snapshot after a newer snapshot recomputed them', () => {
    class Model {
      values = [1, 2, 3];

      get large(): number[] {
        return this.values.filter((value) => value > 1);
      }

      get small(): number[] {
        return this.values.filter((value) => value <= 1);
      }
    }
    const store = createClassyStore(new Model());
    const older = snapshot(store);
    const large = older.large;
    const small = older.small;

    store.values.push(0);
    const newer = snapshot(store);
    expect([newer.large, newer.small]).toEqual([
      [2, 3],
      [1, 0],
    ]);

    expect(older.large).toBe(large);
    expect(older.small).toBe(small);
  });
});

describe('computed getters — a getter that reads a getter which threw, on snapshots', () => {
  function createGuarded() {
    const runs = {strict: 0, safe: 0};
    class Guarded {
      ready = false;
      other = 0;

      get strict(): string {
        runs.strict++;
        if (!this.ready) throw new RangeError('not ready');
        return 'ready';
      }

      get safe(): string {
        runs.safe++;
        try {
          return this.strict;
        } catch {
          return 'fallback';
        }
      }
    }
    return {store: createClassyStore(new Guarded()), runs};
  }

  it('leaves its fallback on the next snapshot once the getter it caught can answer', () => {
    const {store} = createGuarded();
    const before = snapshot(store);
    expect(before.safe).toBe('fallback');

    store.ready = true;

    expect(snapshot(store).safe).toBe('ready');
    expect(before.safe).toBe('fallback');
  });

  it('is memoized across snapshots again once the getter it read answers', () => {
    const {store, runs} = createGuarded();
    expect(snapshot(store).safe).toBe('fallback');
    store.ready = true;
    expect(snapshot(store).safe).toBe('ready');
    const after = {...runs};

    store.other = 1;

    expect(snapshot(store).safe).toBe('ready');
    expect(runs).toEqual(after);
  });

  it('runs again on the next snapshot when the getter it read now throws, also if it gave undefined before', () => {
    class Model {
      broken = false;

      get inner(): string | undefined {
        if (this.broken) throw new Error('inner is broken');
        return undefined;
      }

      get outer(): string {
        try {
          return this.inner ?? 'none';
        } catch {
          return 'caught';
        }
      }
    }
    const store = createClassyStore(new Model());
    expect(snapshot(store).outer).toBe('none');

    store.broken = true;

    expect(snapshot(store).outer).toBe('caught');
  });

  it('runs again when the getter it read throws through a getter between them', () => {
    class Model {
      ready = false;

      get strict(): string {
        if (!this.ready) throw new RangeError('not ready');
        return 'ready';
      }

      get middle(): string {
        return `[${this.strict}]`;
      }

      get safe(): string {
        try {
          return this.middle;
        } catch {
          return 'fallback';
        }
      }
    }
    const store = createClassyStore(new Model());
    expect(snapshot(store).safe).toBe('fallback');

    store.ready = true;

    expect(snapshot(store).safe).toBe('[ready]');
  });
});

describe('computed getters — a getter that writes, on snapshots', () => {
  const message = (field: string) =>
    `@codebelt/classy-store [getter-write]: ${field}`;

  /** A synchronous subscriber, so a notification is seen at once. */
  function watch(store: object) {
    const listener = mock(() => {});
    subscribe(store, listener, {sync: true});
    return listener;
  }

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
    const snap = snapshot(store);

    expect(() => snap.doubled).toThrow(new TypeError(message('cache')));
    expect(snap.cache).toBeUndefined();
    expect(store.cache).toBeUndefined();
    expect(listener).not.toHaveBeenCalled();
  });

  it('throws when a method the getter calls writes `this`', () => {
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

    expect(() => snapshot(store).bumped).toThrow(
      new TypeError(message('count')),
    );
    expect(store.count).toBe(0);
    expect(listener).not.toHaveBeenCalled();
  });

  it('throws for a definition through `this`', () => {
    const store = createClassyStore({
      n: 1,
      get defined(): number {
        Object.defineProperty(this, 'n', {value: 9});
        return this.n;
      },
    });

    expect(() => snapshot(store).defined).toThrow(new TypeError(message('n')));
    expect(store.n).toBe(1);
  });

  it.each([
    ['an assignment', 'this.n = 5; return this.n;'],
    ['a delete', 'delete this.n; return this.n;'],
    [
      'a definition',
      'Object.defineProperty(this, "n", {value: 9}); return this.n;',
    ],
  ])(
    'throws for %s in a getter compiled as code that is not strict',
    (_name, body) => {
      const make = Function(`return {n: 1, get v() { ${body} }}`) as () => {
        n: number;
        readonly v: number;
      };
      const store = createClassyStore(make());
      const snap = snapshot(store);

      expect(() => snap.v).toThrow(new TypeError(message('n')));
      expect(snap.n).toBe(1);
      expect(store.n).toBe(1);
    },
  );

  it('throws in strict code for a write to a child, which is frozen', () => {
    const store = createClassyStore({
      child: {x: 0},
      list: [] as number[],
      get written(): number {
        this.child.x = 1;
        return this.child.x;
      },
      get pushed(): number {
        this.list.push(1);
        return this.list.length;
      },
    });
    const snap = snapshot(store);

    expect(() => snap.written).toThrow(TypeError);
    expect(() => snap.pushed).toThrow(TypeError);
    expect([store.child.x, store.list.length]).toEqual([0, 0]);
  });

  it('ignores a write to a frozen child in code that is not strict', () => {
    const make = Function(
      'return {child: {x: 0}, get v() { this.child.x = 1; return this.child.x; }}',
    ) as () => {child: {x: number}; readonly v: number};
    const store = createClassyStore(make());

    expect(snapshot(store).v).toBe(0);
    expect(store.child.x).toBe(0);
  });

  it('writes another store, and builds and writes a store inside the getter', () => {
    const other = createClassyStore({n: 0});
    const listener = watch(other);
    class Inner {
      n = 0;

      set(value: number) {
        this.n = value;
      }
    }
    const store = createClassyStore({
      get v(): number {
        other.n = 1;
        const inner = createClassyStore(new Inner());
        inner.set(7);
        return other.n + inner.n;
      },
    });

    expect(snapshot(store).v).toBe(8);
    expect(other.n).toBe(1);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('builds a ClassyStore subclass inside a getter, on the live store and on a snapshot', () => {
    class Item extends ClassyStore {
      count: number;
      constructor(readonly name: string) {
        super();
        this.count = this.name.length;
      }
      bump = () => {
        this.count++;
      };
    }
    class Shop extends ClassyStore {
      name = 'shoe';
      get item(): Item {
        const item = new Item(this.name);
        item.bump();
        return item;
      }
    }
    const shop = new Shop();
    const listener = watch(shop);

    const live = shop.item;
    expect(live).toBeInstanceOf(Item);
    expect(live.count).toBe(5);
    expect(Object.isFrozen(live)).toBe(false);
    expect(shop.item).toBe(live);
    const fromSnapshot = snapshot(shop).item;
    expect(fromSnapshot).toBeInstanceOf(Item);
    expect(fromSnapshot.count).toBe(5);
    expect(Object.isFrozen(fromSnapshot)).toBe(false);
    expect(listener).not.toHaveBeenCalled();

    // The store the getter built is a store of its own.
    const itemListener = watch(live);
    live.bump();
    expect(itemListener).toHaveBeenCalledTimes(1);
    expect(listener).not.toHaveBeenCalled();

    shop.name = 'boots';
    expect(shop.item.name).toBe('boots');
    expect(snapshot(shop).item.count).toBe(6);
  });
});

describe('computed getters — a snapshot getter that reaches the live store', () => {
  const message = (field: string) =>
    `@codebelt/classy-store [getter-write]: ${field}`;

  /**
   * Read `v` on a fresh store's snapshot and report what it gave or threw,
   * the field the row is about, and the synchronous notifications the store
   * and `other` sent while it ran.
   */
  function readOnSnapshot<T extends {readonly v: number}>(
    make: () => {store: T; field: () => unknown; other?: object},
  ) {
    const {store, field, other} = make();
    const listener = mock(() => {});
    subscribe(store, listener, {sync: true});
    if (other) subscribe(other, listener, {sync: true});
    let result: unknown;
    try {
      result = snapshot(store).v;
    } catch (error) {
      result = error;
    }
    return {result, field: field(), calls: listener.mock.calls.length};
  }

  it('throws for a write through a reference to the store, with nothing written and nobody told', () => {
    const outcome = readOnSnapshot(() => {
      const ref: {store?: {hits: number}} = {};
      const store = createClassyStore({
        count: 0,
        hits: 0,
        get v(): number {
          (ref.store as {hits: number}).hits++;
          return this.count;
        },
      });
      ref.store = store;
      return {store, field: () => store.hits};
    });

    expect(outcome.result).toEqual(new TypeError(message('hits')));
    expect(outcome.result).toBeInstanceOf(TypeError);
    expect(outcome.field).toBe(0);
    expect(outcome.calls).toBe(0);
  });

  it('throws for a method of the class called on the store', () => {
    const outcome = readOnSnapshot(() => {
      const ref: {store?: Model} = {};
      class Model {
        count = 0;
        hits = 0;

        touch() {
          this.hits++;
        }

        get v(): number {
          (ref.store as Model).touch();
          return this.count;
        }
      }
      const store = createClassyStore(new Model());
      ref.store = store;
      return {store, field: () => store.hits};
    });

    expect(outcome.result).toEqual(new TypeError(message('hits')));
    expect(outcome.field).toBe(0);
    expect(outcome.calls).toBe(0);
  });

  it('throws for a function held in a field, called as a method of the store', () => {
    const outcome = readOnSnapshot(() => {
      type Model = {
        count: number;
        hits: number;
        touch(): void;
        readonly v: number;
      };
      const ref: {store?: Model} = {};
      const store = createClassyStore<Model>({
        count: 0,
        hits: 0,
        touch() {
          this.hits++;
        },
        get v() {
          (ref.store as Model).touch();
          return this.count;
        },
      });
      ref.store = store;
      return {store, field: () => store.hits};
    });

    expect(outcome.result).toEqual(new TypeError(message('hits')));
    expect(outcome.field).toBe(0);
    expect(outcome.calls).toBe(0);
  });

  it('throws for an arrow function held in a field that writes the store through a reference', () => {
    const outcome = readOnSnapshot(() => {
      const ref: {store?: {hits: number}} = {};
      const store = createClassyStore({
        count: 0,
        hits: 0,
        touch: () => {
          (ref.store as {hits: number}).hits++;
        },
        get v(): number {
          this.touch();
          return this.count;
        },
      });
      ref.store = store;
      return {store, field: () => store.hits};
    });

    expect(outcome.result).toEqual(new TypeError(message('hits')));
    expect(outcome.field).toBe(0);
    expect(outcome.calls).toBe(0);
  });

  it('throws for an arrow method of its own ClassyStore subclass', () => {
    const outcome = readOnSnapshot(() => {
      class Model extends ClassyStore {
        count = 0;
        hits = 0;
        touch = () => {
          this.hits++;
        };
        get v(): number {
          this.touch();
          return this.count;
        }
      }
      const store = new Model();
      return {store, field: () => store.hits};
    });

    expect(outcome.result).toEqual(new TypeError(message('hits')));
    expect(outcome.result).toBeInstanceOf(TypeError);
    expect(outcome.field).toBe(0);
    expect(outcome.calls).toBe(0);
  });

  it('still throws from `this` for a shorthand method the getter calls', () => {
    const outcome = readOnSnapshot(() => {
      const store = createClassyStore({
        count: 0,
        hits: 0,
        touch() {
          this.hits++;
        },
        get v(): number {
          this.touch();
          return this.count;
        },
      });
      return {store, field: () => store.hits};
    });

    expect(outcome.result).toEqual(new TypeError(message('hits')));
    expect(outcome.field).toBe(0);
    expect(outcome.calls).toBe(0);
  });

  it('lets a child be written through a reference to the store', () => {
    const outcome = readOnSnapshot(() => {
      const ref: {store?: {child: {x: number}}} = {};
      const store = createClassyStore({
        child: {x: 0},
        get v(): number {
          (ref.store as {child: {x: number}}).child.x++;
          return 1;
        },
      });
      ref.store = store;
      return {store, field: () => store.child.x};
    });

    expect(outcome).toEqual({result: 1, field: 1, calls: 1});
  });

  it('lets another store be written', () => {
    const outcome = readOnSnapshot(() => {
      const other = createClassyStore({n: 0});
      const store = createClassyStore({
        get v(): number {
          other.n++;
          return 1;
        },
      });
      return {store, field: () => other.n, other};
    });

    expect(outcome).toEqual({result: 1, field: 1, calls: 1});
  });

  it('lets the store be written once the snapshot getter has thrown', () => {
    const ref: {store?: {hits: number}} = {};
    const store = createClassyStore({
      hits: 0,
      get v(): number {
        (ref.store as {hits: number}).hits++;
        return 1;
      },
    });
    ref.store = store;
    expect(() => snapshot(store).v).toThrow(TypeError);

    store.hits = 5;

    expect(store.hits).toBe(5);
  });

  it('counts the live object of an older snapshot as running too', () => {
    const ref: {store?: {hits: number; n: number}} = {};
    const store = createClassyStore({
      n: 0,
      hits: 0,
      get v(): number {
        (ref.store as {hits: number}).hits++;
        return this.n;
      },
    });
    ref.store = store;
    const older = snapshot(store);
    store.n = 1;

    expect(() => older.v).toThrow(new TypeError(message('hits')));
    expect(store.hits).toBe(0);
  });

  it('throws for a nested object whose snapshot getter writes that object, and lets it write the root', () => {
    type Root = {total: number; lines: {count: number; readonly v: number}};
    const ref: {store?: Root} = {};
    const store = createClassyStore<Root>({
      total: 0,
      lines: {
        count: 0,
        get v() {
          const root = ref.store as Root;
          root.total++;
          root.lines.count++;
          return 1;
        },
      },
    });
    ref.store = store;

    expect(() => snapshot(store).lines.v).toThrow(
      new TypeError(message('count')),
    );
    // The write to the root went through: a getter on a nested object that
    // writes its parent or the root is unspecified.
    expect(store.total).toBe(1);
    expect(store.lines.count).toBe(0);
  });
});

describe('computed getters — an own getter redefined through the store, on snapshots', () => {
  const define = (store: object, get: () => unknown) =>
    Object.defineProperty(store, 'value', {
      get,
      enumerable: true,
      configurable: true,
    });

  it('runs the new getter on the next snapshot when it reads the same field', () => {
    const store = createClassyStore({
      n: 1,
      get value(): unknown {
        return `old${this.n}`;
      },
    });
    expect(snapshot(store).value).toBe('old1');

    define(store, function (this: {n: number}) {
      return `new${this.n}`;
    });

    expect(store.value).toBe('new1');
    expect(snapshot(store).value).toBe('new1');
  });

  it('runs the new getter on the next snapshot when neither reads anything', () => {
    const store = createClassyStore({
      get value(): unknown {
        return 1;
      },
    });
    expect(snapshot(store).value).toBe(1);

    define(store, () => 2);

    expect(store.value).toBe(2);
    expect(snapshot(store).value).toBe(2);
  });

  it('runs a getter deleted and added again, not the result of the old one', () => {
    const store = createClassyStore<{n: number; value?: unknown}>({
      n: 1,
      get value(): unknown {
        return this.n;
      },
    });
    expect(snapshot(store).value).toBe(1);

    delete store.value;
    expect(snapshot(store).value).toBeUndefined();
    define(store, function (this: {n: number}) {
      return this.n * 100;
    });

    expect(store.value).toBe(100);
    expect(snapshot(store).value).toBe(100);
  });

  it('keeps the result of an own getter across snapshots while it is the same getter', () => {
    const store = createClassyStore({
      list: [1],
      other: 0,
      get copy(): number[] {
        return [...this.list];
      },
    });
    const first = snapshot(store).copy;
    store.other = 1;
    expect(snapshot(store).copy).toBe(first);
  });
});

describe('computed getters — a getter that reads nothing while it runs, on snapshots', () => {
  class Box {
    n = 1;
    list = [1];

    get self() {
      return this;
    }

    get reader() {
      return () => this.n;
    }

    get copy() {
      return [...this.list];
    }
  }

  it('gives a getter that returns `this` the snapshot it is read on', () => {
    const store = createClassyStore(new Box());
    const first = snapshot(store);
    expect(first.self).toBe(first);

    store.n = 2;

    const second = snapshot(store);
    expect(second.self).toBe(second);
    expect(second.self.n).toBe(2);
    expect(first.self).toBe(first);
  });

  it('gives a getter that returns a function closing over `this` a function of the snapshot it is read on', () => {
    const store = createClassyStore(new Box());
    const first = snapshot(store).reader;

    store.n = 2;

    const second = snapshot(store).reader;
    expect(second).not.toBe(first);
    expect(second()).toBe(2);
    expect(first()).toBe(1);
  });

  it('gives that function the new state also when it was called before the write', () => {
    const store = createClassyStore(new Box());
    expect(snapshot(store).reader()).toBe(1);

    store.n = 2;

    expect(snapshot(store).reader()).toBe(2);
  });

  it('runs once per snapshot, and keeps the result of a getter that reads a field while the field is unchanged', () => {
    const store = createClassyStore(new Box());
    const first = snapshot(store);
    expect(first.reader).toBe(first.reader);
    const copy = first.copy;

    store.n = 2;

    const second = snapshot(store);
    expect(second.reader).toBe(second.reader);
    expect(second.reader).not.toBe(first.reader);
    expect(second.copy).toBe(copy);
  });
});

describe('computed getters — a getter that reads something, and whose result reads `this` later', () => {
  type Row = {id: string};
  class Table {
    rows: Row[] = [];
    multi = false;
    selectedId = 'a';
    other = 0;

    get isSelected() {
      const {multi} = this;
      return (row: Row) => !multi && this.selectedId === row.id;
    }
    get selected() {
      return this.rows.filter(this.isSelected).map((row) => row.id);
    }
    get tools() {
      return {multi: this.multi, list: [{selected: () => this.selectedId}]};
    }
    get view() {
      return {multi: this.multi, table: this};
    }
    get me(): Table | null {
      return this.multi ? null : this;
    }
    get lazy() {
      const {multi} = this;
      const table = this;
      return {
        multi,
        get id() {
          return table.selectedId;
        },
      };
    }
    get byId() {
      return {rows: this.rows, first: this.rows[0], ids: ['x'], at: null};
    }
    get loop() {
      const result: {multi: boolean; self?: unknown} = {multi: this.multi};
      result.self = result;
      return result;
    }
  }

  it('a function that was not called before the write reads the snapshot it is taken of', () => {
    const store = createClassyStore(new Table());
    expect(snapshot(store).selected).toEqual([]);

    store.selectedId = 'b';
    store.rows = [{id: 'a'}, {id: 'b'}];

    const snap = snapshot(store);
    expect(snap.selected).toEqual(['b']);
    expect(snap.selected).toEqual([...store.selected]);
  });

  it('so does an object that holds a function, an accessor or `this`, at any depth', () => {
    const store = createClassyStore(new Table());
    const first = snapshot(store);
    first.tools;
    first.view;
    first.lazy;
    expect(first.me).toBe(first);

    store.selectedId = 'b';

    const second = snapshot(store);
    expect(second.tools.list[0].selected()).toBe('b');
    expect(second.view.table.selectedId).toBe('b');
    expect(second.lazy.id).toBe('b');
    expect(second.me).toBe(second);
    expect(first.tools.list[0].selected()).toBe('a');
  });

  it('a part of the state is data, also when it holds a function', () => {
    let runs = 0;
    const store = createClassyStore({
      other: 0,
      doc: {n: 1, run: () => 1},
      get picked() {
        runs++;
        return {doc: this.doc, at: null, day: new Date(0)};
      },
    });
    const {picked} = snapshot(store);
    store.other = 1;
    expect(snapshot(store).picked).toBe(picked);
    expect(runs).toBe(1);
  });

  it('a result that holds data only is kept while what it read is unchanged, a cyclic one too', () => {
    const store = createClassyStore(new Table());
    store.rows = [{id: 'a'}];
    const first = snapshot(store);
    const {byId, loop} = first;

    store.other = 1;

    const second = snapshot(store);
    expect(second).not.toBe(first);
    expect(second.byId).toBe(byId);
    expect(second.loop).toBe(loop);
  });
});

describe('computed getters — a snapshot getter that reads the live store', () => {
  const runs = {count: 0};
  class Cart extends ClassyStore {
    items: number[] = [1, 2];
    other = 0;
    sum = () => this.items.reduce((a, b) => a + b, 0);
    get total() {
      runs.count++;
      return this.sum();
    }
    add = (n: number) => {
      this.items.push(n);
    };
  }

  it('gives a ClassyStore getter that calls an arrow field the state of each later snapshot', () => {
    const cart = new Cart();
    expect(snapshot(cart).total).toBe(3);

    cart.add(10);
    expect(snapshot(cart).total).toBe(13);

    cart.other = 1;
    expect(snapshot(cart).total).toBe(13);
    cart.add(5);
    expect(snapshot(cart).total).toBe(18);
  });

  it('computes it once per snapshot, and not again on the same snapshot', () => {
    const cart = new Cart();
    runs.count = 0;
    const first = snapshot(cart);
    expect(first.total).toBe(3);
    expect(first.total).toBe(3);
    expect(runs.count).toBe(1);

    cart.other = 1;
    const second = snapshot(cart);
    expect(second.total).toBe(3);
    expect(second.total).toBe(3);
    expect(runs.count).toBe(2);
  });

  it('gives an older snapshot read first after a write what the live store holds then', () => {
    const cart = new Cart();
    const old = snapshot(cart);
    cart.add(5);
    // The arrow's `this` is the live store: an old snapshot cannot rebind it.
    expect(old.total).toBe(8);
    expect(old.total).toBe(8);
    expect(snapshot(cart).total).toBe(8);
  });

  it('marks a getter that reads another live store, and keeps the result of one that reads only `this`', () => {
    const other = createClassyStore({factor: 2});
    const store = createClassyStore({
      n: 1,
      m: 0,
      get scaled() {
        return this.n * other.factor;
      },
      get plain() {
        return [this.n];
      },
    });
    const plain = snapshot(store).plain;
    expect(snapshot(store).scaled).toBe(2);

    other.factor = 3;
    store.m = 1;
    expect(snapshot(store).scaled).toBe(3);
    expect(snapshot(store).plain).toBe(plain);
  });

  it('lets a getter that reads a marked getter keep its result while that value is unchanged', () => {
    class Report extends Cart {
      label = 'x';
      get summary() {
        return [this.label, this.total];
      }
    }
    const report = new Report();
    const first = snapshot(report).summary;
    report.other = 1;
    expect(snapshot(report).summary).toBe(first);
    report.add(1);
    expect(snapshot(report).summary).toEqual(['x', 4]);
  });
});
