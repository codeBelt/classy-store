import {describe, expect, mock, spyOn, test} from 'bun:test';
import {createProxy} from 'proxy-compare';
import {act, createElement} from 'react';
import {createRoot} from 'react-dom/client';
import {batch, createClassyStore, subscribe} from '../core/core';
import {useClassyStore} from '../frameworks/react/react';
import {TrackedProxyCache} from '../frameworks/react/utils/trackedProxyCache/trackedProxyCache';
import {snapshot} from '../snapshot/snapshot';
import {withHistory} from '../utils/history/history';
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

  test('forEach calls back for every member it started with, also when the callback removes one', () => {
    const store = createClassyStore({
      map: reactiveMap([1, 2, 3, 4].map((n) => [n, n] as [number, number])),
      set: reactiveSet([1, 2, 3, 4]),
    });
    const seen: number[] = [];
    store.map.forEach((_value, key, map) => {
      seen.push(key);
      map.delete(key);
    });
    store.set.forEach((value, _key, set) => {
      seen.push(value);
      set.delete(value);
      // A member added meanwhile is not visited, as with the iterators.
      if (value === 4) set.add(5);
    });
    expect(seen).toEqual([1, 2, 3, 4, 1, 2, 3, 4]);
    expect(store.map.size).toBe(0);
    expect([...store.set]).toEqual([5]);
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

// ── Lookups on a snapshot (decision 42) ───────────────────────────────────────

/** Renders the value of one key, read through the hook without a selector. */
function MapValue(props: {
  store: {map: ReactiveMap<object, {label: string}>};
  entryKey: object;
  onRender: () => void;
}) {
  const state = useClassyStore(props.store);
  props.onRender();
  return createElement('span', null, state.map.get(props.entryKey)?.label);
}

describe('a lookup on a snapshot of a collection', () => {
  type Row = {id: number};
  const rows = (count: number): Row[] =>
    Array.from({length: count}, (_, id) => ({id}));

  /** Entries written to a native `Map` during `run`: the index being built. */
  function indexWrites(run: () => void): number {
    const mapSet = Map.prototype.set;
    let writes = 0;
    const spy = spyOn(Map.prototype, 'set').mockImplementation(function (
      this: Map<unknown, unknown>,
      key: unknown,
      value: unknown,
    ) {
      writes++;
      return mapSet.call(this, key, value);
    });
    try {
      run();
    } finally {
      spy.mockRestore();
    }
    return writes;
  }

  /** Identities looked up during `run`: a scan looks up each object it passes. */
  function identityReads(run: () => void): number {
    const weakGet = WeakMap.prototype.get;
    let reads = 0;
    const spy = spyOn(WeakMap.prototype, 'get').mockImplementation(function (
      this: WeakMap<object, unknown>,
      key: object,
    ) {
      reads++;
      return weakGet.call(this, key);
    });
    try {
      run();
    } finally {
      spy.mockRestore();
    }
    return reads;
  }

  test('scans on the first lookup, builds the index on the second, and reads it after', () => {
    const members = rows(500);
    const store = createClassyStore({
      set: reactiveSet(members),
      map: reactiveMap(members.map((row) => [row, row.id] as [Row, number])),
    });
    const snap = snapshot(store);
    const last = members[499];

    expect(indexWrites(() => expect(snap.set.has(last)).toBe(true))).toBe(0);
    expect(indexWrites(() => expect(snap.set.has(last)).toBe(true))).toBe(500);
    expect(indexWrites(() => expect(snap.set.has({id: 1})).toBe(false))).toBe(
      0,
    );
    expect(identityReads(() => expect(snap.set.has(last)).toBe(true))).toBe(
      identityReads(() => expect(snap.set.has(members[0])).toBe(true)),
    );

    expect(indexWrites(() => expect(snap.map.get(last)).toBe(499))).toBe(0);
    expect(indexWrites(() => expect(snap.map.get(last)).toBe(499))).toBe(500);
    expect(indexWrites(() => expect(snap.map.has(members[7])).toBe(true))).toBe(
      0,
    );
    expect(snap.map.get(snapshot(store).set._items[3] as Row)).toBe(3);
  });

  test('the index answers as the scan does, for every form of a member', () => {
    const ada = {id: 1};
    const store = createClassyStore({
      rows: [ada],
      set: reactiveSet<unknown>([1, 'one', Number.NaN, -0]),
      map: reactiveMap<unknown, string>([
        [ada, 'ada'],
        [2, 'two'],
      ]),
    });
    store.set.add(store.rows[0]);
    const snap = snapshot(store);
    const ask = () => [
      snap.set.has(1),
      snap.set.has('one'),
      snap.set.has(Number.NaN),
      snap.set.has(0),
      snap.set.has(-0),
      snap.set.has(ada),
      snap.set.has(store.rows[0]),
      snap.set.has(snap.rows[0]),
      snap.set.has('1'),
      snap.set.has({id: 1}),
      snap.map.get(ada),
      snap.map.get(store.rows[0]),
      snap.map.get(snap.rows[0]),
      snap.map.get(2),
      snap.map.get('2'),
    ];
    const expected = [
      ...[true, true, true, true, true, true, true, true, false, false],
      ...['ada', 'ada', 'ada', 'two', undefined],
    ];

    for (let round = 0; round < 3; round++) {
      expect(ask()).toEqual(expected);
    }
  });

  test('a key written twice to the backing array answers with its first entry, as live', () => {
    const key = {id: 1};
    const store = createClassyStore({map: reactiveMap<object, string>()});
    store.map.set(key, 'first');
    // Unspecified (decision 45): the index follows the scan.
    store.map._entries.push([key, 'second']);
    const snap = snapshot(store);

    for (let round = 0; round < 3; round++) {
      expect(snap.map.get(key)).toBe('first');
    }
    expect(store.map.get(key)).toBe('first');
  });

  test('an unchanged collection in a newer snapshot keeps its index', () => {
    const members = rows(200);
    const store = createClassyStore({count: 0, set: reactiveSet(members)});
    const first = snapshot(store);
    first.set.has(members[199]);
    expect(indexWrites(() => first.set.has(members[199]))).toBe(200);

    store.count++;
    const second = snapshot(store);

    expect(second).not.toBe(first);
    expect(second.set).toBe(first.set);
    expect(
      indexWrites(() => expect(second.set.has(members[5])).toBe(true)),
    ).toBe(0);

    store.set.delete(members[5]);
    const third = snapshot(store);
    expect(third.set).not.toBe(first.set);
    for (let round = 0; round < 3; round++) {
      expect(third.set.has(members[5])).toBe(false);
      expect(third.set.has(members[6])).toBe(true);
      expect(first.set.has(members[5])).toBe(true);
    }
  });

  test('a collection outside any store and a live one keep no index', () => {
    const members = rows(50);
    const loose = reactiveSet(members);
    const store = createClassyStore({set: reactiveSet(members)});

    const writes = indexWrites(() => {
      for (let round = 0; round < 3; round++) {
        expect(loose.has(members[49])).toBe(true);
        expect(store.set.has(members[49])).toBe(true);
      }
    });

    expect(writes).toBe(0);
    store.set.delete(members[49]);
    expect(store.set.has(members[49])).toBe(false);
  });

  test('undo and redo through withHistory answer lookups on the new snapshots', () => {
    const store = createClassyStore({
      tags: reactiveSet<string>(['a']),
      notes: reactiveMap<string, number>([['a', 1]]),
    });
    const history = withHistory(store);
    const lookups = () => {
      const snap = snapshot(store);
      return [snap.tags.has('a'), snap.tags.has('b'), snap.notes.get('b')];
    };
    expect(lookups()).toEqual(lookups());

    store.tags.add('b');
    store.notes.set('b', 2);
    expect(lookups()).toEqual([true, true, 2]);
    expect(lookups()).toEqual([true, true, 2]);

    history.undo();
    history.undo();
    expect(lookups()).toEqual([true, false, undefined]);
    expect(lookups()).toEqual([true, false, undefined]);
    expect(lookups()).toEqual([true, false, undefined]);

    history.redo();
    history.redo();
    expect(lookups()).toEqual([true, true, 2]);
    expect(lookups()).toEqual([true, true, 2]);
    history.dispose();
  });

  test('a tracked read in a component still records the entries it compared', async () => {
    const a = {id: 'a'};
    const b = {id: 'b'};
    const c = {id: 'c'};
    const shared = {label: 'shared'};
    const store = createClassyStore({
      map: reactiveMap<object, {label: string}>([
        [a, shared],
        [c, {label: 'c'}],
      ]),
    });
    // The snapshot the component reads has its index already.
    snapshot(store).map.get(c);
    snapshot(store).map.get(c);
    let renders = 0;
    const onRender = () => {
      renders++;
    };
    const host = document.createElement('div');
    const root = createRoot(host);
    await act(async () =>
      root.render(createElement(MapValue, {store, entryKey: a, onRender})),
    );
    expect(host.textContent).toBe('shared');
    expect(renders).toBe(1);

    // The lookup compared the first entry only: a change to the second is
    // not one the component read.
    await act(async () => {
      store.map.set(c, {label: 'c2'});
    });
    expect(renders).toBe(1);

    // Same length, same value object, another key in the first entry: only
    // the compared key tells the component that `a` is gone.
    await act(async () => {
      batch(() => {
        store.map.clear();
        store.map.set(b, shared);
        store.map.set(c, {label: 'c3'});
      });
    });
    expect(host.textContent).toBe('');
    expect(renders).toBe(2);
    await act(async () => root.unmount());
  });
});
