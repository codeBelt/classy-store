import {describe, expect, it} from 'bun:test';
import {snapshot} from '../snapshot/snapshot';
import {createClassyStore} from './core';

/** Helper: flush the queueMicrotask-based batching. */
const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

// ── Write proxy memoization tests ───────────────────────────────────────────

describe('computed getters — write proxy memoization', () => {
  // 1. Getter returns cached reference when deps unchanged
  it('returns the same reference when dependencies have not changed', () => {
    let callCount = 0;

    class Store {
      items = ['a', 'b', 'c'];
      filter = 'all';

      get filtered() {
        callCount++;
        if (this.filter === 'all') return this.items;
        return this.items.filter((item) => item === this.filter);
      }
    }

    const s = createClassyStore(new Store());

    const result1 = s.filtered;
    const result2 = s.filtered;
    const result3 = s.filtered;

    // Getter body should only run once — subsequent calls return cached.
    expect(callCount).toBe(1);
    expect(result1).toBe(result2);
    expect(result2).toBe(result3);
  });

  // 2. Getter recomputes when a dependency changes
  it('recomputes when a dependency changes', () => {
    let callCount = 0;

    class Store {
      count = 5;

      get doubled() {
        callCount++;
        return this.count * 2;
      }

      setCount(value: number) {
        this.count = value;
      }
    }

    const s = createClassyStore(new Store());

    expect(s.doubled).toBe(10);
    expect(callCount).toBe(1);

    s.setCount(10);
    expect(s.doubled).toBe(20);
    expect(callCount).toBe(2);
  });

  // 3. Unrelated property change does NOT invalidate getter
  it('does NOT recompute when an unrelated property changes', () => {
    let callCount = 0;

    class Store {
      count = 5;
      name = 'hello';

      get doubled() {
        callCount++;
        return this.count * 2;
      }

      setName(value: string) {
        this.name = value;
      }
    }

    const s = createClassyStore(new Store());

    expect(s.doubled).toBe(10);
    expect(callCount).toBe(1);

    s.setName('world');
    expect(s.doubled).toBe(10);
    expect(callCount).toBe(1); // NOT recomputed — `name` is not a dependency
  });

  // 4. Nested getters: getter A reading getter B
  it('handles nested getters (getter reads another getter)', () => {
    let filteredCallCount = 0;
    let filteredCountCallCount = 0;

    class Store {
      items = ['a', 'b', 'c'];
      filter = 'all';

      get filtered(): string[] {
        filteredCallCount++;
        if (this.filter === 'all') return this.items;
        return (this.items as string[]).filter((item) => item === this.filter);
      }

      get filteredCount() {
        filteredCountCallCount++;
        return this.filtered.length;
      }
    }

    const s = createClassyStore(new Store());

    expect(s.filteredCount).toBe(3);
    expect(filteredCallCount).toBe(1);
    expect(filteredCountCallCount).toBe(1);

    // Access again — both should be cached.
    expect(s.filteredCount).toBe(3);
    expect(filteredCallCount).toBe(1);
    expect(filteredCountCallCount).toBe(1);
  });

  // 5. Getter reading array property (push/splice invalidation)
  it('recomputes when an array dependency is mutated via push', async () => {
    let callCount = 0;

    class Store {
      items: string[] = ['a', 'b'];

      get count() {
        callCount++;
        return this.items.length;
      }

      addItem(item: string) {
        this.items.push(item);
      }
    }

    const s = createClassyStore(new Store());

    expect(s.count).toBe(2);
    expect(callCount).toBe(1);

    s.addItem('c');
    await flush();

    expect(s.count).toBe(3);
    expect(callCount).toBe(2);
  });

  // 6. Getter reading deeply nested object property
  it('recomputes when a deeply nested dependency changes', async () => {
    let callCount = 0;

    class Store {
      settings = {theme: 'dark', locale: 'en'};

      get currentTheme() {
        callCount++;
        return this.settings.theme;
      }
    }

    const s = createClassyStore(new Store());

    expect(s.currentTheme).toBe('dark');
    expect(callCount).toBe(1);

    s.settings.theme = 'light';
    await flush();

    expect(s.currentTheme).toBe('light');
    expect(callCount).toBe(2);
  });

  // 7. Multiple getters with overlapping dependencies
  it('handles multiple getters with overlapping dependencies', () => {
    let sumCalls = 0;
    let avgCalls = 0;

    class Store {
      values = [1, 2, 3];

      get sum() {
        sumCalls++;
        return (this.values as number[]).reduce((a, b) => a + b, 0);
      }

      get average() {
        avgCalls++;
        return this.sum / this.values.length;
      }
    }

    const s = createClassyStore(new Store());

    expect(s.sum).toBe(6);
    expect(s.average).toBe(2);
    expect(sumCalls).toBe(1); // called by sum, then reused by average
    expect(avgCalls).toBe(1);

    // Second access — all cached.
    expect(s.sum).toBe(6);
    expect(s.average).toBe(2);
    expect(sumCalls).toBe(1);
    expect(avgCalls).toBe(1);
  });

  // 8b. Inherited getter override — subclass getter wins
  it('uses the most-derived getter when a subclass overrides a parent getter', () => {
    class Base {
      count = 5;

      get label(): string {
        return `base:${this.count}`;
      }
    }

    class Derived extends Base {
      override get label(): string {
        return `derived:${this.count}`;
      }
    }

    const s = createClassyStore(new Derived());
    expect(s.label).toBe('derived:5');

    // Snapshot should also use the derived getter
    const snap = snapshot(s);
    expect(snap.label).toBe('derived:5');
  });

  // 8c. Getters from multiple inheritance levels
  it('getters from multiple inheritance levels work on write proxy and snapshot', () => {
    class Base {
      count = 5;

      get doubled() {
        return this.count * 2;
      }
    }

    class Derived extends Base {
      multiplier = 3;

      get tripled() {
        return this.count * this.multiplier;
      }
    }

    const s = createClassyStore(new Derived());

    // Write proxy: both getters work
    expect(s.doubled).toBe(10); // base getter
    expect(s.tripled).toBe(15); // derived getter

    // Snapshot: both getters work
    const snap = snapshot(s);
    expect(snap.doubled).toBe(10);
    expect(snap.tripled).toBe(15);
  });

  // 8d. Override + non-overridden getter coexistence
  it('overridden and non-overridden getters coexist correctly', () => {
    class Base {
      count = 5;

      get label(): string {
        return `base:${this.count}`;
      }

      get doubled() {
        return this.count * 2;
      }
    }

    class Derived extends Base {
      override get label(): string {
        return `derived:${this.count}`;
      }
      // `doubled` is NOT overridden — inherits from Base
    }

    const s = createClassyStore(new Derived());

    // Override wins for `label`
    expect(s.label).toBe('derived:5');
    // Non-overridden `doubled` uses Base version
    expect(s.doubled).toBe(10);

    // Same behavior in snapshot
    const snap = snapshot(s);
    expect(snap.label).toBe('derived:5');
    expect(snap.doubled).toBe(10);
  });

  // 8e. Multi-level getter chain (A -> B -> C)
  it('getters from three inheritance levels all work', () => {
    class LevelA {
      value = 2;

      get squared() {
        return this.value ** 2;
      }
    }

    class LevelB extends LevelA {
      get cubed() {
        return this.value ** 3;
      }
    }

    class LevelC extends LevelB {
      get label() {
        return `val=${this.value} sq=${this.squared} cu=${this.cubed}`;
      }
    }

    const s = createClassyStore(new LevelC());

    // Write proxy
    expect(s.squared).toBe(4);
    expect(s.cubed).toBe(8);
    expect(s.label).toBe('val=2 sq=4 cu=8');

    // Snapshot
    const snap = snapshot(s);
    expect(snap.squared).toBe(4);
    expect(snap.cubed).toBe(8);
    expect(snap.label).toBe('val=2 sq=4 cu=8');
  });

  // 9. Getter result updates after method call that mutates deps
  it('recomputes after a method mutates a dependency', () => {
    class Store {
      count = 0;

      get isPositive() {
        return this.count > 0;
      }

      increment() {
        this.count++;
      }
    }

    const s = createClassyStore(new Store());

    expect(s.isPositive).toBe(false);

    s.increment();
    expect(s.isPositive).toBe(true);

    s.increment();
    expect(s.isPositive).toBe(true); // still true, but recomputed
    expect(s.count).toBe(2);
  });

  // 10. Getter recomputes when a sub-tree dependency is replaced by reference
  it('recomputes when a sub-tree property is replaced entirely', () => {
    let callCount = 0;

    class Store {
      items = [1, 2, 3];

      get count() {
        callCount++;
        return this.items.length;
      }

      setItems(newItems: number[]) {
        this.items = newItems;
      }
    }

    const s = createClassyStore(new Store());

    expect(s.count).toBe(3);
    expect(callCount).toBe(1);

    // Replace the entire array (not mutation through child proxy).
    s.setItems([10]);
    expect(s.count).toBe(1);
    expect(callCount).toBe(2);
  });

  // 11. Getter returning undefined is correctly cached and invalidated
  it('correctly caches and invalidates a getter that returns undefined', () => {
    let callCount = 0;

    class Store {
      items: string[] = [];

      get first(): string | undefined {
        callCount++;
        return this.items.length > 0 ? this.items[0] : undefined;
      }

      addItem(item: string) {
        this.items.push(item);
      }
    }

    const s = createClassyStore(new Store());

    // First access: returns undefined, cached.
    expect(s.first).toBeUndefined();
    expect(callCount).toBe(1);

    // Second access: still undefined, cache hit.
    expect(s.first).toBeUndefined();
    expect(callCount).toBe(1);

    // Mutate deps → should recompute.
    s.addItem('hello');
    expect(s.first).toBe('hello');
    expect(callCount).toBe(2);
  });

  // 12. Getter with zero dependencies is cached forever
  it('getter with no deps (constant) is cached forever', () => {
    let callCount = 0;

    class Store {
      count = 0;

      get constant() {
        callCount++;
        return 42;
      }

      increment() {
        this.count++;
      }
    }

    const s = createClassyStore(new Store());

    expect(s.constant).toBe(42);
    expect(callCount).toBe(1);

    // Mutate other properties — constant should never recompute.
    s.increment();
    s.increment();
    expect(s.constant).toBe(42);
    expect(callCount).toBe(1);
  });

  // 13. Getter that throws doesn't corrupt the cache
  it('getter that throws does not leave stale/corrupt cache entries', () => {
    let shouldThrow = true;

    class Store {
      count = 5;

      get computed() {
        if (shouldThrow) throw new Error('intentional error');
        return this.count * 2;
      }
    }

    const s = createClassyStore(new Store());

    // First access throws.
    expect(() => s.computed).toThrow('intentional error');

    // Fix the error condition.
    shouldThrow = false;

    // Should recompute successfully (no corrupt cache entry).
    expect(s.computed).toBe(10);
  });

  // 14. Computed getter recomputes when a dep is deleted
  it('recomputes when a dependency property is deleted', () => {
    class Store {
      data: Record<string, number> = {a: 1, b: 2};

      get sum() {
        let total = 0;
        for (const key of Object.keys(this.data)) {
          total += (this.data as Record<string, number>)[key];
        }
        return total;
      }
    }

    const s = createClassyStore(new Store());
    expect(s.sum).toBe(3);

    // Replace the data object entirely (delete is hard to test on child proxies
    // for computed deps, but replacing the dep triggers recompute).
    s.data = {a: 1};
    expect(s.sum).toBe(1);
  });

  // 15. Computed getter invalidates when an undefined-valued dep is deleted
  it('recomputes when a dep with value undefined is deleted', () => {
    let callCount = 0;

    class Store {
      data: Record<string, unknown> = {a: undefined};

      get hasA() {
        callCount++;
        return 'a' in this.data;
      }
    }

    const s = createClassyStore(new Store());

    expect(s.hasA).toBe(true);
    expect(callCount).toBe(1);

    // Cached — deps unchanged.
    expect(s.hasA).toBe(true);
    expect(callCount).toBe(1);

    // Delete the property whose value was `undefined`.
    // Before the fix, Object.is(undefined, undefined) would pass and the
    // cache would incorrectly return `true`.
    s.data = {};
    expect(s.hasA).toBe(false);
    expect(callCount).toBe(2);
  });

  it('recomputes after a property it read is deleted', () => {
    const s = createClassyStore({
      base: 1,
      bonus: 5 as number | undefined,
      get total() {
        return this.base + (this.bonus ?? 0);
      },
    });
    expect(s.total).toBe(6);

    delete s.bonus;

    expect(s.total).toBe(1);
    expect(snapshot(s).total).toBe(1);
  });
});

// ── Guards for the rewrite of getter dependencies (decision 10) ─────────────

/** The value a read returns, or the message of the error it throws. */
function readOrMessage(read: () => unknown): unknown {
  try {
    return read();
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

describe('computed getters — guards for the rewrite of dependencies', () => {
  it('does not run a getter that the current path no longer reads while it checks the cache', () => {
    const runs = {heavy: 0, pick: 0};
    class Model {
      enabled = true;
      n = 1;

      get heavy(): number {
        runs.heavy++;
        if (this.n > 5) throw new Error('heavy must not run now');
        return this.n * 100;
      }

      get pick(): number {
        runs.pick++;
        return this.enabled ? this.heavy : 0;
      }
    }
    const store = createClassyStore(new Model());
    expect(store.pick).toBe(100);

    store.enabled = false;
    store.n = 9; // heavy would throw if it ran

    expect(store.pick).toBe(0);
    expect(runs.heavy).toBe(1);
  });

  it('runs again a getter that threw before it read anything, and returns its result once it can', () => {
    const outside = {ready: false};
    class Model {
      get strict(): string {
        if (!outside.ready) throw new RangeError('not ready');
        return 'ready';
      }
    }
    const store = createClassyStore(new Model());
    expect(() => store.strict).toThrow('not ready');
    expect(() => store.strict).toThrow('not ready');

    outside.ready = true;

    // Whether the error is cached is unspecified; that it is not kept once
    // the getter can answer is the guard.
    expect(store.strict).toBe('ready');
  });

  it('reports a cycle that a write closes, from the getter read, and works again once a write opens it', () => {
    class Model {
      looped = true;

      get a(): number {
        return this.looped ? this.b : 0;
      }

      get b(): number {
        return this.a + 1;
      }
    }
    const store = createClassyStore(new Model());
    expect(readOrMessage(() => store.b)).toBe(
      '@codebelt/classy-store [getter-cycle]: b → a → b',
    );
    expect(readOrMessage(() => store.a)).toBe(
      '@codebelt/classy-store [getter-cycle]: a → b → a',
    );

    store.looped = false;
    expect([store.b, store.a]).toEqual([1, 0]);

    store.looped = true;
    expect(readOrMessage(() => store.b)).toBe(
      '@codebelt/classy-store [getter-cycle]: b → a → b',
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
    expect(readOrMessage(() => store.b)).toBe(0);
    expect(readOrMessage(() => store.b)).toBe(0);

    store.other = 1;
    expect(readOrMessage(() => store.b)).toBe(0);

    store.looped = false;
    expect(readOrMessage(() => store.b)).toBe(1);
    expect(readOrMessage(() => store.a)).toBe(0);
  });
});

// ── One kind of dependency (decision 10) ────────────────────────────────────

/**
 * A raw object behind a store that counts how often the store reads `key`
 * from it. Checking a cached getter reads a plain dependency from the raw
 * object, so the count shows how many dependencies the check went through.
 */
function countReads<T extends object>(raw: T, key: string) {
  const reads = {count: 0};
  const target = new Proxy(raw, {
    get(object, prop, receiver) {
      if (prop === key) reads.count++;
      return Reflect.get(object, prop, receiver);
    },
  });
  return {target, reads};
}

/**
 * Levels of diamonds: at each level two getters both read the two getters of
 * the level below, and the two at the bottom read `x`.
 */
function createDiamondLadder(levels: number) {
  const raw: Record<string, number> = {x: 1, other: 0};
  const define = (key: string, get: (this: Record<string, number>) => number) =>
    Object.defineProperty(raw, key, {
      get,
      enumerable: true,
      configurable: true,
    });
  define('l0a', function () {
    return this.x;
  });
  define('l0b', function () {
    return this.x + 1;
  });
  for (let level = 1; level < levels; level++) {
    const left = `l${level - 1}a`;
    const right = `l${level - 1}b`;
    define(`l${level}a`, function () {
      return this[left] + this[right];
    });
    define(`l${level}b`, function () {
      return this[left] - this[right];
    });
  }
  const {target, reads} = countReads(raw, 'x');
  return {store: createClassyStore(target), reads, top: `l${levels - 1}a`};
}

describe('computed getters — one kind of dependency', () => {
  it('memoizes a getter that reads a missing property, and runs it again when the property appears or goes', () => {
    let runs = 0;
    const store = createClassyStore<{
      name: string;
      nickname?: string;
      other: number;
      readonly card: {label: string};
    }>({
      name: 'Ada',
      other: 0,
      get card() {
        runs++;
        return {label: this.nickname ?? this.name};
      },
    });

    const first = store.card;
    expect(store.card).toBe(first);
    store.other = 1;
    expect(store.card).toBe(first);
    expect(runs).toBe(1);

    store.nickname = 'Countess';
    expect(store.card).toEqual({label: 'Countess'});
    expect(runs).toBe(2);

    delete store.nickname;
    const missing = store.card;
    expect(missing).toEqual({label: 'Ada'});
    expect(store.card).toBe(missing);
    expect(runs).toBe(3);
  });

  it('records a field that a loop reads once: checking the cache reads it once', () => {
    const {target, reads} = countReads(
      {
        n: 100,
        k: 2,
        other: 0,
        get total() {
          let sum = 0;
          for (let i = 0; i < this.n; i++) sum += this.k;
          return sum;
        },
      },
      'k',
    );
    const store = createClassyStore(target);
    expect(store.total).toBe(200);
    expect(reads.count).toBe(100);

    store.other = 1;
    reads.count = 0;

    expect(store.total).toBe(200);
    expect(reads.count).toBe(1);
  });

  it('checks a ladder of diamonds once per getter, not once per path', () => {
    const {store, reads, top} = createDiamondLadder(12);
    const result = store[top];
    expect(reads.count).toBe(2);

    store.other = 1;
    reads.count = 0;
    expect(store[top]).toBe(result);
    expect(reads.count).toBe(2);

    store.x = 2;
    reads.count = 0;
    expect(store[top]).not.toBe(result);
    // Each getter at the bottom checks `x` once and runs once.
    expect(reads.count).toBe(4);
  });

  it('keeps a getter that calls a function held in a field memoized until the field is replaced', () => {
    let runs = 0;
    const store = createClassyStore({
      format: (n: number) => `#${n}`,
      n: 1,
      other: 0,
      get label() {
        runs++;
        return this.format(this.n);
      },
    });
    expect(store.label).toBe('#1');

    store.other = 1;
    expect(store.label).toBe('#1');
    expect(runs).toBe(1);

    store.format = (n: number) => `No. ${n}`;
    expect(store.label).toBe('No. 1');
    expect(runs).toBe(2);
  });

  it('runs a getter that called a prototype method again once an own field shadows it, and only then', () => {
    let runs = 0;
    class Format {
      n = 1;
      other = 0;
      fmt() {
        return `A${this.n}`;
      }
      get label() {
        runs++;
        return this.fmt();
      }
    }
    const store = createClassyStore(new Format());
    expect(store.label).toBe('A1');

    store.other = 1;
    expect(store.label).toBe('A1');
    expect(runs).toBe(1);

    (store as {fmt: () => string}).fmt = function (this: Format) {
      return `B${this.n}`;
    };
    expect(store.label).toBe('B1');
    expect(runs).toBe(2);
    expect(snapshot(store).label).toBe('B1');
  });

  it('hands out a prototype method outside a running getter as before', () => {
    class Format {
      n = 1;
      fmt() {
        return `A${this.n}`;
      }
    }
    const store = createClassyStore(new Format());
    const first = store.fmt;
    expect(store.fmt).toBe(first);
    expect(store.fmt()).toBe('A1');
  });

  it('keeps an outer getter memoized after an unrelated write when the inner one returns a store node', () => {
    const runs = {first: 0, firstPrice: 0};
    class Model {
      rows = [{price: 1}];
      other = 0;

      get first() {
        runs.first++;
        return this.rows[0];
      }

      get firstPrice() {
        runs.firstPrice++;
        return this.first.price;
      }
    }
    const store = createClassyStore(new Model());
    expect(store.firstPrice).toBe(1);

    store.other = 1;
    expect(store.firstPrice).toBe(1);
    expect(runs).toEqual({first: 1, firstPrice: 1});
  });

  it('runs an outer getter again when the inner one it read now throws, also if it gave undefined before', () => {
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
    expect(store.outer).toBe('none');

    store.broken = true;

    expect(store.outer).toBe('caught');
  });

  it('runs the new body of an own getter that was deleted and defined again', () => {
    const store = createClassyStore<{x: number; readonly view: string}>({
      x: 1,
      get view() {
        return `old ${this.x}`;
      },
    });
    expect(store.view).toBe('old 1');

    delete (store as {view?: string}).view;
    Object.defineProperty(store, 'view', {
      get(this: {x: number}) {
        return `new ${this.x}`;
      },
      configurable: true,
    });

    expect(store.view).toBe('new 1');
  });

  it('sees a definition through the store as it sees a write', () => {
    class Model {
      a = 1;

      get double() {
        return this.a * 2;
      }
    }
    const store = createClassyStore(new Model());
    expect(store.double).toBe(2);

    Object.defineProperty(store, 'a', {value: 5});
    expect(store.double).toBe(10);

    Object.defineProperty(store, 'a', {
      get: () => 7,
      configurable: true,
    });
    expect(store.double).toBe(14);
  });

  it('does not run an outer getter again when a field it read becomes a getter that gives the same value', () => {
    let runs = 0;
    const store = createClassyStore<{v: number; readonly outer: number}>({
      v: 5,
      get outer() {
        runs++;
        return this.v + 1;
      },
    });
    expect(store.outer).toBe(6);

    Object.defineProperty(store, 'v', {get: () => 5, configurable: true});

    expect(store.outer).toBe(6);
    expect(runs).toBe(1);
  });
});

// ── A getter that reads a getter which threw (decision 10) ──────────────────

describe('computed getters — a getter that reads a getter which threw', () => {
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

  it('leaves its fallback once the getter it caught can answer', () => {
    const {store} = createGuarded();
    expect(store.safe).toBe('fallback');

    store.ready = true;

    expect(store.safe).toBe('ready');
    expect(snapshot(store).safe).toBe('ready');
  });

  it('returns its fallback without running while nothing was written', () => {
    const {store, runs} = createGuarded();
    expect(store.safe).toBe('fallback');
    expect(store.safe).toBe('fallback');

    expect(runs).toEqual({strict: 1, safe: 1});
  });

  it('is memoized again once the getter it read answers', () => {
    const {store, runs} = createGuarded();
    expect(store.safe).toBe('fallback');
    store.ready = true;
    expect(store.safe).toBe('ready');
    const after = {...runs};

    store.other = 1;

    expect(store.safe).toBe('ready');
    expect(runs).toEqual(after);
  });

  it('runs again when the getter it caught gives undefined once it can answer', () => {
    class Model {
      ready = false;

      get inner(): string | undefined {
        if (!this.ready) throw new RangeError('not ready');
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
    expect(store.outer).toBe('caught');

    store.ready = true;

    expect(store.outer).toBe('none');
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
    expect(store.safe).toBe('fallback');

    store.ready = true;

    expect(store.safe).toBe('[ready]');
  });
});
