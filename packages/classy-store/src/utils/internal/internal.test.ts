import {describe, expect, it, mock} from 'bun:test';
import {runInNewContext} from 'node:vm';
import {createClassyStore, snapshot, subscribe} from '../../index';
import {cloneSnapshotValue} from '../cloneSnapshot/cloneSnapshot';
import {withHistory} from '../history/history';
import {
  canProxy,
  findGetterDescriptor,
  isPlainObject,
  PROXYABLE,
} from './internal';

// ── isPlainObject ─────────────────────────────────────────────────────────────

describe('isPlainObject', () => {
  it('returns true for plain objects', () => {
    expect(isPlainObject({})).toBe(true);
    expect(isPlainObject({a: 1})).toBe(true);
    expect(isPlainObject(Object.create(null))).toBe(true);
  });

  it('returns false for arrays', () => {
    expect(isPlainObject([])).toBe(false);
    expect(isPlainObject([1, 2])).toBe(false);
  });

  it('returns false for class instances', () => {
    class Foo {}
    expect(isPlainObject(new Foo())).toBe(false);
  });

  it('returns false for built-in objects', () => {
    expect(isPlainObject(new Date())).toBe(false);
    expect(isPlainObject(new Map())).toBe(false);
    expect(isPlainObject(new Set())).toBe(false);
    expect(isPlainObject(/regex/)).toBe(false);
  });

  it('returns false for primitives and null', () => {
    expect(isPlainObject(null)).toBe(false);
    expect(isPlainObject(undefined)).toBe(false);
    expect(isPlainObject(42)).toBe(false);
    expect(isPlainObject('string')).toBe(false);
    expect(isPlainObject(true)).toBe(false);
  });
});

// ── canProxy ──────────────────────────────────────────────────────────────────

describe('canProxy', () => {
  it('returns true for plain objects', () => {
    expect(canProxy({})).toBe(true);
    expect(canProxy({a: 1})).toBe(true);
  });

  it('returns true for arrays', () => {
    expect(canProxy([])).toBe(true);
    expect(canProxy([1, 2, 3])).toBe(true);
  });

  it('returns true for PROXYABLE class instances', () => {
    class Reactive {
      static [PROXYABLE] = true;
      value = 0;
    }
    expect(canProxy(new Reactive())).toBe(true);
  });

  it('returns false for regular class instances', () => {
    class Plain {
      value = 0;
    }
    expect(canProxy(new Plain())).toBe(false);
  });

  it('returns false for built-in objects', () => {
    expect(canProxy(new Date())).toBe(false);
    expect(canProxy(new Map())).toBe(false);
    expect(canProxy(new Set())).toBe(false);
    expect(canProxy(/regex/)).toBe(false);
    expect(canProxy(new Error('test'))).toBe(false);
  });

  it('returns false for primitives and null', () => {
    expect(canProxy(null)).toBe(false);
    expect(canProxy(undefined)).toBe(false);
    expect(canProxy(42)).toBe(false);
    expect(canProxy('string')).toBe(false);
    expect(canProxy(true)).toBe(false);
    expect(canProxy(Symbol('test'))).toBe(false);
  });
});

// ── findGetterDescriptor ──────────────────────────────────────────────────────

describe('findGetterDescriptor', () => {
  it('finds a getter on the direct prototype', () => {
    class Foo {
      get bar() {
        return 42;
      }
    }
    const instance = new Foo();
    const desc = findGetterDescriptor(instance, 'bar');
    expect(desc).toBeDefined();
    expect(desc?.get).toBeFunction();
  });

  it('finds an inherited getter', () => {
    class Base {
      get value() {
        return 1;
      }
    }
    class Derived extends Base {}
    const instance = new Derived();
    const desc = findGetterDescriptor(instance, 'value');
    expect(desc).toBeDefined();
    expect(desc?.get).toBeFunction();
  });

  it('returns the most-derived getter when overridden', () => {
    class Base {
      get label(): string {
        return 'base';
      }
    }
    class Derived extends Base {
      override get label(): string {
        return 'derived';
      }
    }
    const instance = new Derived();
    const desc = findGetterDescriptor(instance, 'label');
    expect(desc).toBeDefined();
    // The getter should be the Derived version
    expect(desc?.get?.call(instance)).toBe('derived');
  });

  it('returns undefined for non-getter properties', () => {
    class Foo {
      value = 42;
    }
    const instance = new Foo();
    expect(findGetterDescriptor(instance, 'value')).toBeUndefined();
  });

  it('returns undefined for non-existent properties', () => {
    const obj = {a: 1};
    expect(findGetterDescriptor(obj, 'missing')).toBeUndefined();
  });

  it('returns undefined for plain objects (no getters)', () => {
    const obj = {x: 10, y: 20};
    expect(findGetterDescriptor(obj, 'x')).toBeUndefined();
  });

  it('finds getter defined via Object.defineProperty', () => {
    const obj = {};
    Object.defineProperty(obj, 'computed', {
      get() {
        return 42;
      },
      configurable: true,
    });
    const desc = findGetterDescriptor(obj, 'computed');
    expect(desc).toBeDefined();
    expect(desc?.get?.call(obj)).toBe(42);
  });

  it('finds getter through multiple levels of inheritance', () => {
    class A {
      get val() {
        return 'A';
      }
    }
    class B extends A {}
    class C extends B {}

    const instance = new C();
    const desc = findGetterDescriptor(instance, 'val');
    expect(desc).toBeDefined();
    expect(desc?.get?.call(instance)).toBe('A');
  });

  it('returns undefined for symbol properties without getters', () => {
    const sym = Symbol('test');
    const obj = {[sym]: 42};
    expect(findGetterDescriptor(obj, sym)).toBeUndefined();
  });
});

// ── isPlainObject — additional ────────────────────────────────────────────────

describe('isPlainObject — additional', () => {
  it('returns false for functions', () => {
    expect(isPlainObject(() => {})).toBe(false);
    expect(isPlainObject(() => {})).toBe(false);
  });

  it('returns true for Object.create(Object.prototype)', () => {
    expect(isPlainObject(Object.create(Object.prototype))).toBe(true);
  });

  it('returns false for Object.create with custom proto', () => {
    const proto = {custom: true};
    expect(isPlainObject(Object.create(proto))).toBe(false);
  });
});

// ── canProxy — additional ────────────────────────────────────────────────────

describe('canProxy — additional', () => {
  it('returns false for Promise', () => {
    expect(canProxy(Promise.resolve())).toBe(false);
  });

  it('returns false for WeakMap and WeakSet', () => {
    expect(canProxy(new WeakMap())).toBe(false);
    expect(canProxy(new WeakSet())).toBe(false);
  });

  it('returns true for nested arrays', () => {
    expect(
      canProxy([
        [1, 2],
        [3, 4],
      ]),
    ).toBe(true);
  });

  it('returns false for functions', () => {
    expect(canProxy(() => {})).toBe(false);
  });

  it('PROXYABLE on parent class allows child instances', () => {
    // biome-ignore lint/complexity/noStaticOnlyClass: test needs a minimal parent with only the static PROXYABLE symbol
    class Parent {
      static [PROXYABLE] = true;
    }
    class Child extends Parent {
      value = 0;
    }
    expect(canProxy(new Child())).toBe(true);
  });

  it('is not fooled by an own `constructor` data field on a plain object', () => {
    // User data with its own `constructor` field must not be checked against
    // PROXYABLE on that field — the check must read constructor from the prototype.
    const tricky = {constructor: {[PROXYABLE]: true}, value: 1};
    // Plain objects are still proxyable, so this should be true — but for the
    // RIGHT reason (isPlainObject), not because the fake constructor was honored.
    expect(canProxy(tricky)).toBe(true);

    // A non-plain object with an own `constructor` data field must not be proxied.
    class Opaque {
      value = 1;
    }
    const opaque = new Opaque();
    Object.defineProperty(opaque, 'constructor', {
      value: {[PROXYABLE]: true},
      enumerable: true,
      writable: true,
      configurable: true,
    });
    expect(canProxy(opaque)).toBe(false);
  });
});

// ── An object from another realm (decision 9) ─────────────────────────────────

/** Evaluate an expression in a fresh `vm` context: another realm. */
const foreign = <T>(source: string): T => runInNewContext(`(${source})`) as T;

/** Flush the queueMicrotask-based batching. */
const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe('a plain object from another realm', () => {
  it('is a plain object, and so is one inside it; a class instance, a Date and a Map from there are not', () => {
    const value = foreign<{inner: object}>('{inner: {n: 1}}');

    expect(Object.getPrototypeOf(value)).not.toBe(Object.prototype);
    expect(isPlainObject(value)).toBe(true);
    expect(isPlainObject(value.inner)).toBe(true);
    expect(canProxy(value)).toBe(true);
    expect(isPlainObject(foreign('new (class Model {})()'))).toBe(false);
    expect(canProxy(foreign('new (class Model {})()'))).toBe(false);
    expect(canProxy(foreign('new Date(0)'))).toBe(false);
    expect(canProxy(foreign('new Map()'))).toBe(false);
  });

  it('is not one unless its prototype both ends the chain and has Object as its constructor', () => {
    const proto = Object.create(null) as {constructor?: unknown};
    proto.constructor = function Other() {};
    const fake = Object.create(proto);
    const noConstructor = Object.create(Object.create(null));
    const notLast = Object.create(
      Object.create(Object.prototype, {constructor: {value: Object}}),
    );

    expect(isPlainObject(fake)).toBe(false);
    expect(isPlainObject(noConstructor)).toBe(false);
    expect(isPlainObject(notLast)).toBe(false);
  });

  it('notifies once for a write to it and once for a write to a row of a list inside it', () => {
    const store = createClassyStore({
      settings: foreign<{theme: string; rows: {n: number}[]}>(
        "{theme: 'light', rows: [{n: 1}]}",
      ),
    });
    const listener = mock(() => {});
    subscribe(store, listener, {sync: true});

    store.settings.theme = 'dark';
    expect(listener).toHaveBeenCalledTimes(1);
    store.settings.rows[0].n = 2;
    expect(listener).toHaveBeenCalledTimes(2);
    expect(snapshot(store).settings).toEqual({
      theme: 'dark',
      rows: [{n: 2}],
    });
  });

  it('is frozen in a snapshot, and so is an object inside it', () => {
    const store = createClassyStore({
      settings: foreign<{inner: {n: number}}>('{inner: {n: 1}}'),
    });
    const snap = snapshot(store);

    expect(Object.isFrozen(snap.settings)).toBe(true);
    expect(Object.isFrozen(snap.settings.inner)).toBe(true);
  });

  it('leaves a class instance, a Date and a Map from another realm as they are', () => {
    const model = foreign<object>('new (class Model { n = 1 })()');
    const date = foreign<Date>('new Date(0)');
    const map = foreign<Map<string, number>>('new Map([["a", 1]])');
    const store = createClassyStore({model, date, map});

    expect(store.model).toBe(model);
    expect(store.date).toBe(date);
    expect(store.map).toBe(map);
    expect(snapshot(store).model).toBe(model);
  });

  it('proxies an object with no prototype, as before', () => {
    const dictionary = Object.create(null) as Record<string, number>;
    dictionary.a = 1;
    const store = createClassyStore({dictionary});
    const listener = mock(() => {});
    subscribe(store, listener, {sync: true});

    store.dictionary.a = 2;

    expect(store.dictionary).not.toBe(dictionary);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(Object.isFrozen(snapshot(store).dictionary)).toBe(true);
  });

  it('is copied, with its prototype, by the copy that persist and withHistory restore', () => {
    const value = foreign<{inner: {n: number}}>('{inner: {n: 1}}');

    const copy = cloneSnapshotValue(value, new WeakMap()) as typeof value;

    expect(copy).not.toBe(value);
    expect(copy.inner).not.toBe(value.inner);
    expect(copy).toEqual({inner: {n: 1}});
    expect(Object.getPrototypeOf(copy)).toBe(Object.getPrototypeOf(value));
  });

  it('is restored by withHistory after a write inside it', async () => {
    const store = createClassyStore({
      settings: foreign<{inner: {n: number}}>('{inner: {n: 1}}'),
    });
    const history = withHistory(store);
    try {
      store.settings.inner.n = 2;
      await tick();
      history.undo();

      expect(store.settings.inner.n).toBe(1);
      store.settings.inner.n = 3;
      expect(snapshot(store).settings.inner.n).toBe(3);
    } finally {
      history.dispose();
    }
  });
});
