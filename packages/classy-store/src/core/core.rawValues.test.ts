import {describe, expect, it, mock} from 'bun:test';
import {createClassyStore, snapshot, subscribe} from '../index';

// A write stores the raw object behind a store proxy, and an object is found
// by its raw form as well as by its proxy (decision 5). A property that a
// freeze or a definition through the store makes read-only while it holds a
// tracked object gets that object's proxy first, so the object stays a child.
// Two cases stay raw: an object frozen before it reached the store, and a
// read-only property defined with an object as its value.

const rawValueOf = (owner: object, key: PropertyKey): unknown =>
  Object.getOwnPropertyDescriptor(owner, key)?.value;

function watch(store: object) {
  const listener = mock(() => {});
  subscribe(store, listener, {sync: true});
  return listener;
}

describe('a write stores the raw object', () => {
  it('keeps no store proxy in the raw object after an assignment or a push', () => {
    const rawChild = {n: 1};
    const child = createClassyStore(rawChild);
    const store = createClassyStore<{child?: {n: number}; list: {n: number}[]}>(
      {list: []},
    );

    store.child = child;
    store.list.push(child);

    expect(rawValueOf(store, 'child')).toBe(rawChild);
    expect(rawValueOf(store.list, 0)).toBe(rawChild);
    expect(store.child).toBe(child);
    expect(store.list[0]).toBe(child);
  });

  it('keeps a class instance that is a store connected when it is placed by its raw object', () => {
    class Counter {
      count = 0;
      increment() {
        this.count++;
      }
    }
    const raw = new Counter();
    const counter = createClassyStore(raw);
    const outer = createClassyStore<{counter?: Counter}>({});
    const listener = watch(outer);

    outer.counter = raw;
    counter.increment();

    expect(listener).toHaveBeenCalledTimes(2);
    expect(outer.counter).toBe(counter);
    expect(snapshot(outer).counter?.count).toBe(1);
  });

  it('leaves a list built from proxies and then assigned holding those proxies', () => {
    const store = createClassyStore({items: [{n: 1}, {n: 2}]});
    const first = store.items[0];

    store.items = store.items.filter(() => true);

    expect(rawValueOf(store.items, 0)).toBe(first);
    expect(store.items[0]).toBe(first);
  });
});

describe('a child through a freeze or a read-only definition', () => {
  const origins = ['store', 'plain', 'create'] as const;

  function containerWith(origin: (typeof origins)[number]) {
    if (origin === 'create') {
      const store = createClassyStore({outer: {inner: {n: 1}}});
      return {store, outer: store.outer};
    }
    const store = createClassyStore<{outer: {inner?: {n: number}}}>({
      outer: {},
    });
    store.outer.inner = origin === 'store' ? createClassyStore({n: 1}) : {n: 1};
    return {store, outer: store.outer};
  }

  for (const origin of origins) {
    it(`stays a child, heard and frozen in snapshots, after Object.freeze of its container (${origin})`, () => {
      const {store, outer} = containerWith(origin);
      const listener = watch(store);

      Object.freeze(outer);
      expect(listener).not.toHaveBeenCalled();

      const got = outer.inner as {n: number};
      got.n++;

      expect(listener).toHaveBeenCalledTimes(1);
      expect(snapshot(store).outer.inner?.n).toBe(2);
      expect(Object.isFrozen(snapshot(store).outer.inner)).toBe(true);
    });
  }

  it('stays a child after its list is frozen through the store', () => {
    const store = createClassyStore({rows: [{n: 1}]});
    const listener = watch(store);

    Object.freeze(store.rows);
    store.rows[0].n = 2;

    expect(listener).toHaveBeenCalledTimes(1);
    expect(snapshot(store).rows[0].n).toBe(2);
  });

  it('stays a child after defineProperty makes its property read-only without a value', () => {
    const store = createClassyStore({outer: {inner: {n: 1}}});
    const listener = watch(store);

    Object.defineProperty(store.outer, 'inner', {
      writable: false,
      configurable: false,
    });
    expect(listener).not.toHaveBeenCalled();
    store.outer.inner.n = 2;

    expect(listener).toHaveBeenCalledTimes(1);
    expect(snapshot(store).outer.inner.n).toBe(2);
  });
});

describe('the two cases that stay raw', () => {
  it('hands out an object frozen before it reached the store as it is', () => {
    const inner = Object.freeze({n: 1});
    const store = createClassyStore({inner});

    expect(store.inner).toBe(inner);
    expect(snapshot(store).inner).toBe(inner);
  });

  it('hands out the object of a read-only definition made with that object as its value', () => {
    const value = {n: 1};
    const store = createClassyStore<{fixed?: {n: number}}>({});
    const listener = watch(store);

    Object.defineProperty(store, 'fixed', {
      value,
      writable: false,
      configurable: false,
      enumerable: true,
    });
    value.n = 2;

    expect(store.fixed).toBe(value);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(snapshot(store).fixed).toBe(value);
  });
});

describe('what a definition through the store stores', () => {
  const writable = {writable: true, enumerable: true, configurable: true};

  function setup() {
    const rawChild = {n: 1};
    const child = createClassyStore(rawChild);
    const store = createClassyStore<Record<string, unknown>>({existing: null});
    return {rawChild, child, store};
  }

  it.each([
    ['a new key with every attribute true', writable],
    [
      'a key that is writable but not configurable',
      {writable: true, configurable: false},
    ],
    [
      'a key that is configurable but not writable',
      {writable: false, configurable: true},
    ],
  ])('stores the raw object behind a proxy for %s', (_name, attributes) => {
    const {rawChild, child, store} = setup();
    const listener = watch(store);

    Object.defineProperty(store, 'key', {value: child, ...attributes});
    child.n = 2;

    expect(rawValueOf(store, 'key')).toBe(rawChild);
    expect(store.key).toBe(child);
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it('stores the raw object when a definition gives only a value and the key keeps its attributes', () => {
    const {rawChild, child, store} = setup();

    Object.defineProperty(store, 'existing', {value: child});

    expect(rawValueOf(store, 'existing')).toBe(rawChild);
    expect(store.existing).toBe(child);
  });

  it.each([
    ['a new key given only a value', {enumerable: true}],
    [
      'a key made read-only and not configurable',
      {writable: false, configurable: false},
    ],
  ])(
    'keeps the proxy it is given for %s, and the object stays a child',
    (_name, attributes) => {
      const {child, store} = setup();
      const listener = watch(store);

      Object.defineProperty(store, 'locked', {value: child, ...attributes});
      child.n = 2;

      expect(rawValueOf(store, 'locked')).toBe(child);
      expect(store.locked).toBe(child);
      expect(listener).toHaveBeenCalledTimes(2);
    },
  );

  it('leaves the raw object in place when a definition does not lock the property', () => {
    const store = createClassyStore({inner: {n: 1}});
    const rawInner = rawValueOf(store, 'inner');

    Object.defineProperty(store, 'inner', {enumerable: false});

    expect(rawValueOf(store, 'inner')).toBe(rawInner);
  });

  it('freezes a store whose locked property holds the raw object of another store', () => {
    const rawNode = {n: 1};
    createClassyStore(rawNode);
    const store = createClassyStore<{fixed?: {n: number}}>({});
    Object.defineProperty(store, 'fixed', {
      value: rawNode,
      writable: false,
      configurable: false,
      enumerable: true,
    });

    expect(() => Object.freeze(store)).not.toThrow();
    expect(store.fixed).toBe(rawNode);
  });

  it.each([
    ['a getter', {get: () => 'computed'}],
    ['a setter', {set: () => {}}],
  ])(
    'defines %s over a non-writable field that holds a tracked object',
    (_name, accessor) => {
      const store = createClassyStore({inner: {n: 1}});
      Object.defineProperty(store, 'inner', {writable: false});

      expect(() =>
        Object.defineProperty(store, 'inner', {
          ...accessor,
          configurable: false,
        }),
      ).not.toThrow();
      expect(
        'value' in (Object.getOwnPropertyDescriptor(store, 'inner') as object),
      ).toBe(false);
    },
  );

  it('defines a new key given no value at all as undefined, and tells subscribers', () => {
    const store = createClassyStore<{blank?: unknown}>({});
    const listener = watch(store);

    Object.defineProperty(store, 'blank', {enumerable: true});

    expect('blank' in store).toBe(true);
    expect(store.blank).toBeUndefined();
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('keeps a store made from a function as that store when it is defined as a value', () => {
    const fnStore = createClassyStore(function counter() {});
    const store = createClassyStore<{fn?: unknown}>({});

    Object.defineProperty(store, 'fn', {
      value: fnStore,
      writable: true,
      configurable: true,
      enumerable: true,
    });

    expect(rawValueOf(store, 'fn')).toBe(fnStore);
  });
});
