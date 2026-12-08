import {describe, expect, mock, test} from 'bun:test';
import {createProxy} from 'proxy-compare';
import {createClassyStore, subscribe} from '../core/core';
import {TrackedProxyCache} from '../frameworks/react/utils/trackedProxyCache/trackedProxyCache';
import {snapshot} from '../snapshot/snapshot';
import {
  ReactiveMap,
  ReactiveSet,
  reactiveMap,
  reactiveSet,
} from './collections';

// ── helpers ───────────────────────────────────────────────────────────────────

/** Flush the microtask queue so batched notifications fire. */
const flush = () => new Promise<void>((r) => queueMicrotask(r));

// ── ReactiveMap ───────────────────────────────────────────────────────────────

describe('reactiveMap()', () => {
  test('initialises empty', () => {
    const m = reactiveMap<string, number>();
    expect(m.size).toBe(0);
    expect(m.has('x')).toBe(false);
    expect(m.get('x')).toBeUndefined();
  });

  test('initialises from iterable', () => {
    const m = reactiveMap([
      ['a', 1],
      ['b', 2],
    ] as [string, number][]);
    expect(m.size).toBe(2);
    expect(m.get('a')).toBe(1);
    expect(m.get('b')).toBe(2);
  });

  test('deduplicates initial entries (last value wins, like native Map)', () => {
    const m = reactiveMap([
      ['a', 1],
      ['b', 2],
      ['a', 3],
    ] as [string, number][]);
    expect(m.size).toBe(2);
    expect(m.get('a')).toBe(3); // last value wins
    expect(m.get('b')).toBe(2);
  });

  test('set / get / has / delete / clear', () => {
    const m = reactiveMap<string, number>();
    m.set('x', 10);
    expect(m.has('x')).toBe(true);
    expect(m.get('x')).toBe(10);
    expect(m.size).toBe(1);

    m.set('x', 20); // overwrite
    expect(m.get('x')).toBe(20);
    expect(m.size).toBe(1);

    expect(m.delete('x')).toBe(true);
    expect(m.has('x')).toBe(false);
    expect(m.delete('x')).toBe(false); // already gone

    m.set('a', 1);
    m.set('b', 2);
    m.clear();
    expect(m.size).toBe(0);
  });

  test('iteration helpers', () => {
    const m = reactiveMap([
      ['a', 1],
      ['b', 2],
    ] as [string, number][]);
    expect([...m.keys()]).toEqual(['a', 'b']);
    expect([...m.values()]).toEqual([1, 2]);
    expect([...m.entries()]).toEqual([
      ['a', 1],
      ['b', 2],
    ]);
    expect([...m]).toEqual([
      ['a', 1],
      ['b', 2],
    ]);

    const collected: [string, number][] = [];
    m.forEach((v, k) => {
      collected.push([k, v]);
    });
    expect(collected).toEqual([
      ['a', 1],
      ['b', 2],
    ]);
  });

  test('triggers store subscription on set', async () => {
    const s = createClassyStore({users: reactiveMap<string, string>()});
    let count = 0;
    subscribe(s, () => count++);

    s.users.set('id1', 'Alice');
    await flush();
    expect(count).toBe(1);
    expect(s.users.get('id1')).toBe('Alice');
  });

  test('triggers store subscription on delete', async () => {
    const s = createClassyStore({
      users: reactiveMap([['id1', 'Alice']] as [string, string][]),
    });
    let count = 0;
    subscribe(s, () => count++);

    s.users.delete('id1');
    await flush();
    expect(count).toBe(1);
    expect(s.users.has('id1')).toBe(false);
  });

  test('triggers store subscription on clear', async () => {
    const s = createClassyStore({
      users: reactiveMap([
        ['a', 1],
        ['b', 2],
      ] as [string, number][]),
    });
    let count = 0;
    subscribe(s, () => count++);

    s.users.clear();
    await flush();
    expect(count).toBe(1);
    expect(s.users.size).toBe(0);
  });

  test('snapshot captures map data', async () => {
    const s = createClassyStore({
      m: reactiveMap([['k', 'v']] as [string, string][]),
    });
    const snap = snapshot(s);
    expect(snap.m._entries).toEqual([['k', 'v']]);
    // Snapshot is frozen
    expect(Object.isFrozen(snap.m)).toBe(true);
  });
});

// ── ReactiveSet ───────────────────────────────────────────────────────────────

describe('reactiveSet()', () => {
  test('initialises empty', () => {
    const s = reactiveSet<string>();
    expect(s.size).toBe(0);
    expect(s.has('x')).toBe(false);
  });

  test('initialises from iterable (deduplicates)', () => {
    const s = reactiveSet([1, 2, 2, 3]);
    expect(s.size).toBe(3);
    expect(s.has(2)).toBe(true);
  });

  test('add / has / delete / clear', () => {
    const s = reactiveSet<number>();
    s.add(1);
    expect(s.has(1)).toBe(true);
    expect(s.size).toBe(1);

    s.add(1); // no-op
    expect(s.size).toBe(1);

    expect(s.delete(1)).toBe(true);
    expect(s.has(1)).toBe(false);
    expect(s.delete(1)).toBe(false);

    s.add(10);
    s.add(20);
    s.clear();
    expect(s.size).toBe(0);
  });

  test('iteration helpers', () => {
    const s = reactiveSet([1, 2, 3]);
    expect([...s.keys()]).toEqual([1, 2, 3]);
    expect([...s.values()]).toEqual([1, 2, 3]);
    expect([...s.entries()]).toEqual([
      [1, 1],
      [2, 2],
      [3, 3],
    ]);
    expect([...s]).toEqual([1, 2, 3]);

    const collected: number[] = [];
    s.forEach((v) => {
      collected.push(v);
    });
    expect(collected).toEqual([1, 2, 3]);
  });

  test('triggers store subscription on add', async () => {
    const s = createClassyStore({tags: reactiveSet<string>()});
    let count = 0;
    subscribe(s, () => count++);

    s.tags.add('urgent');
    await flush();
    expect(count).toBe(1);
    expect(s.tags.has('urgent')).toBe(true);
  });

  test('triggers store subscription on delete', async () => {
    const s = createClassyStore({tags: reactiveSet(['a', 'b'])});
    let count = 0;
    subscribe(s, () => count++);

    s.tags.delete('a');
    await flush();
    expect(count).toBe(1);
    expect(s.tags.has('a')).toBe(false);
  });

  test('triggers store subscription on clear', async () => {
    const s = createClassyStore({tags: reactiveSet(['a', 'b'])});
    let count = 0;
    subscribe(s, () => count++);

    s.tags.clear();
    await flush();
    expect(count).toBe(1);
    expect(s.tags.size).toBe(0);
  });

  test('snapshot captures set data', async () => {
    const s = createClassyStore({t: reactiveSet([1, 2, 3])});
    const snap = snapshot(s);
    expect(snap.t._items).toEqual([1, 2, 3]);
    expect(Object.isFrozen(snap.t)).toBe(true);
  });
});

// ── Integration: used inside a class store ────────────────────────────────────

describe('collections inside class store', () => {
  class ProjectStore {
    members = reactiveMap<string, {name: string; role: string}>();
    labels = reactiveSet<string>();

    addMember(id: string, name: string, role: string) {
      this.members.set(id, {name, role});
    }

    addLabel(label: string) {
      this.labels.add(label);
    }
  }

  test('class methods mutate collections reactively', async () => {
    const s = createClassyStore(new ProjectStore());
    let count = 0;
    subscribe(s, () => count++);

    s.addMember('u1', 'Alice', 'admin');
    s.addLabel('bug');
    await flush();

    expect(count).toBe(1); // batched into one notification
    expect(s.members.get('u1')).toEqual({name: 'Alice', role: 'admin'});
    expect(s.labels.has('bug')).toBe(true);
  });
});

// ── ReactiveMap — additional edge cases ────────────────────────────────────

describe('reactiveMap() — edge cases', () => {
  test('supports numeric keys', () => {
    const m = reactiveMap<number, string>();
    m.set(1, 'one');
    m.set(2, 'two');
    expect(m.get(1)).toBe('one');
    expect(m.size).toBe(2);
    expect(m.delete(1)).toBe(true);
    expect(m.size).toBe(1);
  });

  test('supports object keys with Object.is comparison', () => {
    const key1 = {id: 1};
    const key2 = {id: 2};
    const m = reactiveMap<object, string>();
    m.set(key1, 'first');
    m.set(key2, 'second');

    expect(m.get(key1)).toBe('first');
    expect(m.get(key2)).toBe('second');

    // Different object with same shape is NOT the same key
    expect(m.get({id: 1})).toBeUndefined();
  });

  test('set() returns this for chaining', () => {
    const m = reactiveMap<string, number>();
    const result = m.set('a', 1);
    expect(result).toBe(m);

    // Chaining
    m.set('b', 2).set('c', 3);
    expect(m.size).toBe(3);
  });

  test('handles NaN as key (Object.is(NaN, NaN) is true)', () => {
    const m = reactiveMap<number, string>();
    m.set(Number.NaN, 'nan-value');

    expect(m.has(Number.NaN)).toBe(true);
    expect(m.get(Number.NaN)).toBe('nan-value');
    expect(m.size).toBe(1);

    // Overwriting NaN key
    m.set(Number.NaN, 'updated');
    expect(m.size).toBe(1);
    expect(m.get(Number.NaN)).toBe('updated');
  });

  test('delete returns false for non-existent key', () => {
    const m = reactiveMap<string, number>();
    expect(m.delete('missing')).toBe(false);
  });

  test('forEach receives the map as third argument', () => {
    const m = reactiveMap([['a', 1]] as [string, number][]);
    m.forEach((_v, _k, map) => {
      expect(map).toBe(m);
    });
  });

  test('snapshot of mutated ReactiveMap reflects latest state', async () => {
    const s = createClassyStore({m: reactiveMap<string, number>()});
    s.m.set('x', 10);
    s.m.set('y', 20);
    await flush();

    const snap = snapshot(s);
    expect(snap.m._entries).toEqual([
      ['x', 10],
      ['y', 20],
    ]);
  });

  test('keys() / values() / entries() return snapshot iterators, not live iterators', () => {
    const m = reactiveMap<string, number>([
      ['a', 1],
      ['b', 2],
      ['c', 3],
    ]);
    const keysIter = m.keys();
    const valuesIter = m.values();
    const entriesIter = m.entries();

    m.set('d', 4);
    m.delete('a');

    expect([...keysIter]).toEqual(['a', 'b', 'c']);
    expect([...valuesIter]).toEqual([1, 2, 3]);
    expect([...entriesIter]).toEqual([
      ['a', 1],
      ['b', 2],
      ['c', 3],
    ]);
  });

  test('large initial iterable with duplicates dedupes correctly (last value wins)', () => {
    const initial: [number, string][] = [];
    for (let i = 0; i < 1000; i++) {
      initial.push([i, `v${i}`]);
    }
    // Add duplicates that overwrite the first half with new values.
    for (let i = 0; i < 500; i++) {
      initial.push([i, `dup${i}`]);
    }

    const m = reactiveMap(initial);
    expect(m.size).toBe(1000);
    expect(m.get(0)).toBe('dup0');
    expect(m.get(499)).toBe('dup499');
    expect(m.get(500)).toBe('v500');
    expect(m.get(999)).toBe('v999');
  });
});

// ── ReactiveSet — additional edge cases ────────────────────────────────────

describe('reactiveSet() — edge cases', () => {
  test('add() returns this for chaining', () => {
    const s = reactiveSet<number>();
    const result = s.add(1);
    expect(result).toBe(s);

    s.add(2).add(3);
    expect(s.size).toBe(3);
  });

  test('handles NaN values (Object.is(NaN, NaN) is true)', () => {
    const s = reactiveSet<number>();
    s.add(Number.NaN);

    expect(s.has(Number.NaN)).toBe(true);
    expect(s.size).toBe(1);

    // Adding NaN again should be no-op
    s.add(Number.NaN);
    expect(s.size).toBe(1);

    expect(s.delete(Number.NaN)).toBe(true);
    expect(s.size).toBe(0);
  });

  test('delete returns false for non-existent value', () => {
    const s = reactiveSet<string>();
    expect(s.delete('missing')).toBe(false);
  });

  test('forEach receives the set as third argument', () => {
    const s = reactiveSet([1]);
    s.forEach((_v, _k, set) => {
      expect(set).toBe(s);
    });
  });

  test('entries returns [value, value] pairs matching Set spec', () => {
    const s = reactiveSet([10, 20]);
    expect([...s.entries()]).toEqual([
      [10, 10],
      [20, 20],
    ]);
  });

  test('keys and values return the same sequence', () => {
    const s = reactiveSet(['a', 'b', 'c']);
    expect([...s.keys()]).toEqual([...s.values()]);
  });

  test('clear on empty set does not throw', () => {
    const s = reactiveSet<number>();
    expect(() => s.clear()).not.toThrow();
  });

  test('snapshot of mutated ReactiveSet reflects latest state', async () => {
    const s = createClassyStore({tags: reactiveSet<string>()});
    s.tags.add('a');
    s.tags.add('b');
    s.tags.delete('a');
    await flush();

    const snap = snapshot(s);
    expect(snap.tags._items).toEqual(['b']);
  });

  test('add duplicate after delete re-adds the value', () => {
    const s = reactiveSet([1, 2, 3]);
    s.delete(2);
    expect(s.has(2)).toBe(false);
    s.add(2);
    expect(s.has(2)).toBe(true);
    expect(s.size).toBe(3);
  });

  test('keys() and values() return snapshot iterators, not live iterators', () => {
    const s = reactiveSet(['a', 'b', 'c']);
    const keysIter = s.keys();
    const valuesIter = s.values();

    // Mutate the set after obtaining iterators
    s.add('d');
    s.delete('a');

    // Iterators should reflect the state at call time, not the current state
    const keysResult = [...keysIter];
    const valuesResult = [...valuesIter];

    expect(keysResult).toEqual(['a', 'b', 'c']);
    expect(valuesResult).toEqual(['a', 'b', 'c']);
  });
});

// ── Mutators on a frozen collection (decision 45) ─────────────────────────────

describe('a mutator on a frozen collection', () => {
  const coded = /^@codebelt\/classy-store \[frozen-collection\]/;
  /** The whole message: the code, and the method as its fact. */
  const codedFor = (method: string) =>
    new RegExp(`^@codebelt/classy-store \\[frozen-collection\\]: ${method}$`);

  function frozenPair() {
    const store = createClassyStore({
      todos: reactiveMap<string, {done: boolean}>([['first', {done: false}]]),
      tags: reactiveSet<string>(['urgent']),
    });
    return {store, snap: snapshot(store)};
  }

  /** Call a mutator that the snapshot type leaves out, as plain JavaScript would. */
  function call(target: object, method: string, ...args: unknown[]): unknown {
    return (target as Record<string, (...rest: unknown[]) => unknown>)[method](
      ...args,
    );
  }

  test.each([
    ['todos', 'set', ['second', {done: true}]],
    ['todos', 'delete', ['first']],
    ['todos', 'delete', ['missing']],
    ['todos', 'clear', []],
    ['tags', 'add', ['later']],
    ['tags', 'add', ['urgent']],
    ['tags', 'delete', ['urgent']],
    ['tags', 'delete', ['missing']],
    ['tags', 'clear', []],
  ] as const)(
    '%s.%s(%j) on a snapshot throws the coded TypeError and changes nothing',
    (field, method, args) => {
      const {store, snap} = frozenPair();
      const collection = snap[field];
      const before = [...collection];

      expect(() => call(collection, method, ...args)).toThrow(TypeError);
      expect(() => call(collection, method, ...args)).toThrow(codedFor(method));
      expect([...collection]).toEqual(before);
      expect(snapshot(store)).toBe(snap);
    },
  );

  test.each([
    ['todos', 'set', ['second', {done: true}]],
    ['todos', 'delete', ['missing']],
    ['todos', 'clear', []],
    ['tags', 'add', ['urgent']],
    ['tags', 'delete', ['urgent']],
    ['tags', 'clear', []],
  ] as const)(
    '%s.%s(%j) through a tracking proxy of a snapshot throws the coded TypeError',
    (field, method, args) => {
      const {store, snap} = frozenPair();
      const tracked = createProxy(snap, new WeakMap(), new TrackedProxyCache());

      expect(() => call(tracked[field], method, ...args)).toThrow(
        codedFor(method),
      );
      expect(snapshot(store)).toBe(snap);
    },
  );

  test('throws whichever object of the prototype chain the mutator is read from', () => {
    const {snap} = frozenPair();
    const tags = Object.create(snap.tags) as ReactiveSet<string>;

    expect(() =>
      ReactiveMap.prototype.set.call(snap.todos as never, 'x', {done: true}),
    ).toThrow(coded);
    expect(() =>
      ReactiveSet.prototype.add.call(snap.tags as never, 'x'),
    ).toThrow(coded);
    expect(() => Object.freeze(tags).add('x')).toThrow(coded);
  });

  test('add() on a set its owner froze and placed in a store throws, and nothing is written or heard', async () => {
    const tags = Object.freeze(reactiveSet<string>(['urgent']));
    const store = createClassyStore({tags});
    const heard = mock(() => {});
    subscribe(store, heard);
    subscribe(store, heard, {sync: true});

    expect(() => store.tags.add('later')).toThrow(TypeError);
    expect(() => store.tags.add('later')).toThrow(coded);
    expect(() => store.tags.delete('urgent')).toThrow(coded);
    expect(() => store.tags.clear()).toThrow(coded);
    await flush();

    expect(tags._items).toEqual(['urgent']);
    expect(store.tags.has('later')).toBe(false);
    expect(heard).not.toHaveBeenCalled();
  });

  test('set() on a map its owner froze and placed in a store throws, and nothing is written', () => {
    const todos = Object.freeze(reactiveMap<string, number>([['a', 1]]));
    const store = createClassyStore({todos});

    expect(() => store.todos.set('a', 2)).toThrow(coded);
    expect(() => store.todos.set('b', 2)).toThrow(coded);
    expect(() => store.todos.delete('a')).toThrow(coded);
    expect(() => store.todos.clear()).toThrow(coded);
    expect(todos._entries).toEqual([['a', 1]]);
  });

  test('a frozen collection outside a store throws the same error', () => {
    expect(() => Object.freeze(reactiveSet<number>()).add(1)).toThrow(coded);
    expect(() =>
      Object.freeze(reactiveMap<string, number>()).set('a', 1),
    ).toThrow(coded);
  });

  test('a collection whose instance is sealed or not extensible still takes writes', () => {
    const sealed = Object.seal(reactiveSet<number>());
    const closed = Object.preventExtensions(reactiveMap<string, number>());

    sealed.add(1);
    closed.set('a', 1);
    expect([...sealed]).toEqual([1]);
    expect(closed.get('a')).toBe(1);
  });

  test('every mutator still works on the live store, and the store hears it', async () => {
    const {store} = frozenPair();
    const heard = mock(() => {});
    subscribe(store, heard);

    store.todos.set('second', {done: true});
    store.todos.delete('first');
    store.tags.add('later');
    store.tags.delete('urgent');
    await flush();

    expect([...store.todos.keys()]).toEqual(['second']);
    expect([...store.tags]).toEqual(['later']);
    expect(heard).toHaveBeenCalledTimes(1);

    store.todos.clear();
    store.tags.clear();
    expect(store.todos.size).toBe(0);
    expect(store.tags.size).toBe(0);
  });
});
