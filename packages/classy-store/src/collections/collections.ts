import {
  codedMessage,
  identityOf,
  isTrackingProxy,
  unwrap,
} from '../storeRuntime';
import type {Snapshot} from '../types';
import {PROXYABLE} from '../utils/internal/internal';

// ── Snapshot types ────────────────────────────────────────────────────────────

/**
 * What `snapshot()` gives for a `ReactiveMap`: its queries and iterators over
 * snapshots of its members, and no mutator. A lookup takes a key or a
 * snapshot of it.
 */
export type ReactiveMapSnapshot<K, V> = {
  /** Backing storage. Read it through the queries where you can. */
  readonly _entries: readonly (readonly [Snapshot<K>, Snapshot<V>])[];
  readonly size: number;
  get(key: K | Snapshot<K>): Snapshot<V> | undefined;
  has(key: K | Snapshot<K>): boolean;
  keys(): IterableIterator<Snapshot<K>>;
  values(): IterableIterator<Snapshot<V>>;
  entries(): IterableIterator<[Snapshot<K>, Snapshot<V>]>;
  forEach(
    callback: (
      value: Snapshot<V>,
      key: Snapshot<K>,
      map: ReactiveMapSnapshot<K, V>,
    ) => void,
  ): void;
  [Symbol.iterator](): IterableIterator<[Snapshot<K>, Snapshot<V>]>;
};

/**
 * What `snapshot()` gives for a `ReactiveSet`: its queries and iterators over
 * snapshots of its members, and no mutator. A lookup takes a value or a
 * snapshot of it.
 */
export type ReactiveSetSnapshot<T> = {
  /** Backing storage. Read it through the queries where you can. */
  readonly _items: readonly Snapshot<T>[];
  readonly size: number;
  has(value: T | Snapshot<T>): boolean;
  keys(): IterableIterator<Snapshot<T>>;
  values(): IterableIterator<Snapshot<T>>;
  entries(): IterableIterator<[Snapshot<T>, Snapshot<T>]>;
  forEach(
    callback: (
      value: Snapshot<T>,
      key: Snapshot<T>,
      set: ReactiveSetSnapshot<T>,
    ) => void,
  ): void;
  [Symbol.iterator](): IterableIterator<Snapshot<T>>;
};

/**
 * Refuse a write to a frozen collection: a snapshot, a tracked read of one, or
 * a collection its owner froze. The last is kept by reference in a store and
 * its backing array is not frozen, so without this a write would land in it
 * and no subscriber would hear. The check reads the object the method was
 * called on, so it holds whichever prototype supplies the method; `unwrap`
 * sees through a store proxy and the React hook's tracking proxy.
 */
function assertWritable(collection: object, method: string): void {
  if (Object.isFrozen(unwrap(collection))) {
    throw new TypeError(codedMessage('frozen-collection', method));
  }
}

// ── Lookup ────────────────────────────────────────────────────────────────────

/** A member as a collection keeps it: `-0` is `0`, as in a native `Map` and `Set`. */
function zeroed<T>(member: T): T {
  return (member === 0 ? 0 : member) as T;
}

/**
 * Find a key (map) or value (set) in a backing array.
 *
 * Members are compared by identity, so an object matches whether it is given
 * raw, as a store proxy, or as a snapshot of the same object; primitives use
 * `Object.is`, and the methods keep `-0` as `0`. Live state is scanned on the
 * raw array, with no proxy work per entry, and keeps no index. A tracked read
 * in a React component still goes entry by entry through its proxy, so that
 * the component records what it compared. Only an array that no proxy wraps
 * can be a snapshot's, which `indexedLookup` answers once it is indexed.
 */
function indexOfMember(
  backing: readonly unknown[],
  member: unknown,
  keyed: boolean,
): number {
  const wanted = zeroed(identityOf(member));
  let source = backing;
  if (!isTrackingProxy(backing)) {
    source = unwrap(backing);
    if (source === backing) {
      const found = indexedLookup(source, wanted, keyed);
      if (found !== undefined) return found;
    }
  }
  for (let index = 0; index < source.length; index++) {
    const entry = source[index];
    const candidate = keyed ? (entry as readonly unknown[])[0] : entry;
    const identity =
      typeof candidate === 'object' && candidate !== null
        ? identityOf(candidate)
        : candidate;
    if (Object.is(identity, wanted)) return index;
  }
  return -1;
}

/**
 * The position of each member of a snapshot's backing array, by identity.
 * The array is frozen, so an index never goes stale, and a newer snapshot
 * that shares the array shares its index. `null` marks an array looked up
 * once: the index is built on the second lookup, so a snapshot that is
 * looked up once, as after each write, costs one scan and no more.
 */
const snapshotIndexes = new WeakMap<
  readonly unknown[],
  Map<unknown, number> | null
>();

/**
 * Answer a lookup on an array that no proxy wraps from its index, when it is
 * a snapshot's and was looked up before; `undefined` leaves it to the scan.
 */
function indexedLookup(
  source: readonly unknown[],
  wanted: unknown,
  keyed: boolean,
): number | undefined {
  let index = snapshotIndexes.get(source);
  if (index === undefined) {
    // A snapshot is registered with its source. `Object.isFrozen` would read
    // every element.
    if (identityOf(source) !== source) snapshotIndexes.set(source, null);
    return undefined;
  }
  if (index === null) {
    index = new Map();
    // Backwards, so that the first of two equal members wins, as in a scan.
    for (let at = source.length; at--; ) {
      const entry = source[at];
      index.set(
        identityOf(keyed ? (entry as readonly unknown[])[0] : entry),
        at,
      );
    }
    snapshotIndexes.set(source, index);
  }
  return index.get(wanted) ?? -1;
}

// ── ReactiveMap ───────────────────────────────────────────────────────────────

/**
 * A Map-like class backed by a plain array so `createClassyStore()` can proxy mutations.
 *
 * Native `Map` uses internal slots that ES6 Proxy can't intercept, so mutations
 * like `.set()` would be invisible to the store. `ReactiveMap` solves this by
 * storing entries in a plain array (`_entries`) that the proxy can track.
 *
 * Usage:
 * ```ts
 * const myStore = createClassyStore({ users: reactiveMap<string, User>() });
 * myStore.users.set('id1', { name: 'Alice' }); // reactive
 * ```
 */
export class ReactiveMap<K, V> {
  static [PROXYABLE] = true;

  /** @internal Backing storage — proxied by store(). */
  _entries: [K, V][] = [];

  /**
   * Deduplicates initial entries by key as `set` does: the first key stays and
   * the last value wins, matching native `Map`.
   */
  constructor(initial?: Iterable<[K, V]>) {
    if (initial) {
      // Identity → index for O(1) dedupe; a native `Map` reads `-0` as `0`.
      const indexByKey = new Map<unknown, number>();
      for (const [k, v] of initial) {
        const existing = indexByKey.get(identityOf(k));
        if (existing !== undefined) {
          this._entries[existing][1] = v;
        } else {
          indexByKey.set(identityOf(k), this._entries.length);
          this._entries.push([zeroed(k), v]);
        }
      }
    }
  }

  /** Returns the number of entries. */
  get size(): number {
    return this._entries.length;
  }

  /** Returns the value for `key`, or `undefined`. O(n) linear scan. */
  get(key: K): V | undefined {
    const entries = this._entries;
    const index = indexOfMember(entries, key, true);
    // Read the hit through `entries`: a live value comes back reactive.
    return index === -1 ? undefined : entries[index][1];
  }

  /** Returns `true` if `key` exists. O(n) linear scan. */
  has(key: K): boolean {
    return indexOfMember(this._entries, key, true) !== -1;
  }

  /** Sets `key` to `value`. Keeps the existing key and position if present, appends otherwise. */
  set(key: K, value: V): this {
    assertWritable(this, 'set');
    const entries = this._entries;
    const index = indexOfMember(entries, key, true);
    if (index !== -1) {
      entries[index][1] = value;
    } else {
      entries.push([zeroed(key), value]);
    }
    return this;
  }

  /** Removes the entry for `key`. Returns `true` if found. */
  delete(key: K): boolean {
    assertWritable(this, 'delete');
    const entries = this._entries;
    const index = indexOfMember(entries, key, true);
    if (index === -1) return false;
    entries.splice(index, 1);
    return true;
  }

  /** Removes all entries. Uses splice to trigger proxy notification. */
  clear(): void {
    assertWritable(this, 'clear');
    this._entries.splice(0, this._entries.length);
  }

  /**
   * Returns an iterator over the keys.
   * Snapshot semantics: the iterator reflects the entries at call time and
   * is unaffected by subsequent mutations.
   */
  keys(): IterableIterator<K> {
    const snap = this._entries.slice();
    let i = 0;
    return {
      next: () =>
        i < snap.length
          ? {value: snap[i++][0], done: false}
          : {value: undefined as unknown as K, done: true},
      [Symbol.iterator]() {
        return this;
      },
    };
  }

  /**
   * Returns an iterator over the values.
   * Snapshot semantics: the iterator reflects the entries at call time and
   * is unaffected by subsequent mutations.
   */
  values(): IterableIterator<V> {
    const snap = this._entries.slice();
    let i = 0;
    return {
      next: () =>
        i < snap.length
          ? {value: snap[i++][1], done: false}
          : {value: undefined as unknown as V, done: true},
      [Symbol.iterator]() {
        return this;
      },
    };
  }

  /**
   * Returns an iterator over [key, value] pairs.
   * Snapshot semantics: the iterator reflects the entries at call time and
   * is unaffected by subsequent mutations.
   */
  entries(): IterableIterator<[K, V]> {
    const snap = this._entries.slice();
    let i = 0;
    return {
      next: () => {
        if (i >= snap.length) {
          return {value: undefined as unknown as [K, V], done: true};
        }
        const e = snap[i++];
        return {value: [e[0], e[1]] as [K, V], done: false};
      },
      [Symbol.iterator]() {
        return this;
      },
    };
  }

  /**
   * Calls `callback` for each entry, matching the native `Map.forEach`
   * signature. Snapshot semantics, as for the iterators: the callback may
   * remove entries.
   */
  forEach(callback: (value: V, key: K, map: ReactiveMap<K, V>) => void): void {
    for (const [k, v] of this._entries.slice()) {
      callback(v, k, this);
    }
  }

  /** Enables `for...of` iteration over [key, value] pairs. */
  [Symbol.iterator](): IterableIterator<[K, V]> {
    return this.entries();
  }
}

// ── ReactiveSet ───────────────────────────────────────────────────────────────

/**
 * A Set-like class backed by a plain array so `createClassyStore()` can proxy mutations.
 *
 * Native `Set` uses internal slots that ES6 Proxy can't intercept, so mutations
 * like `.add()` would be invisible to the store. `ReactiveSet` solves this by
 * storing items in a plain array (`_items`) that the proxy can track.
 *
 * Usage:
 * ```ts
 * const myStore = createClassyStore({ tags: reactiveSet<string>(['urgent']) });
 * myStore.tags.add('bug'); // reactive
 * ```
 */
export class ReactiveSet<T> {
  static [PROXYABLE] = true;

  /** @internal Backing storage — proxied by store(). */
  _items: T[] = [];

  /** Deduplicates initial values by identity, as `add` does. */
  constructor(initial?: Iterable<T>) {
    if (initial) {
      // A native Set for O(1) dedupe; it reads `-0` as `0`.
      const seen = new Set<unknown>();
      for (const v of initial) {
        if (!seen.has(identityOf(v))) {
          seen.add(identityOf(v));
          this._items.push(zeroed(v));
        }
      }
    }
  }

  /** Returns the number of unique items. */
  get size(): number {
    return this._items.length;
  }

  /** Returns `true` if `value` exists. O(n) linear scan. */
  has(value: T): boolean {
    return indexOfMember(this._items, value, false) !== -1;
  }

  /** Adds `value` if not already present (no-op for duplicates). */
  add(value: T): this {
    assertWritable(this, 'add');
    if (!this.has(value)) {
      this._items.push(zeroed(value));
    }
    return this;
  }

  /** Removes `value`. Returns `true` if found. */
  delete(value: T): boolean {
    assertWritable(this, 'delete');
    const items = this._items;
    const index = indexOfMember(items, value, false);
    if (index === -1) return false;
    items.splice(index, 1);
    return true;
  }

  /** Removes all items. Uses splice to trigger proxy notification. */
  clear(): void {
    assertWritable(this, 'clear');
    this._items.splice(0, this._items.length);
  }

  /**
   * Returns an iterator over the values (same as `values()`, matching Set API).
   * Snapshot semantics: the iterator reflects the items at call time and
   * is unaffected by subsequent mutations.
   */
  keys(): IterableIterator<T> {
    return this.values();
  }

  /**
   * Returns an iterator over the values.
   * Snapshot semantics: the iterator reflects the items at call time and
   * is unaffected by subsequent mutations.
   */
  values(): IterableIterator<T> {
    const snap = this._items.slice();
    let i = 0;
    return {
      next: () =>
        i < snap.length
          ? {value: snap[i++], done: false}
          : {value: undefined as unknown as T, done: true},
      [Symbol.iterator]() {
        return this;
      },
    };
  }

  /**
   * Returns an iterator over [value, value] pairs, matching the native Set API.
   * Snapshot semantics: the iterator reflects the items at call time and
   * is unaffected by subsequent mutations.
   */
  entries(): IterableIterator<[T, T]> {
    const snap = this._items.slice();
    let i = 0;
    return {
      next: () => {
        if (i >= snap.length) {
          return {value: undefined as unknown as [T, T], done: true};
        }
        const v = snap[i++];
        return {value: [v, v] as [T, T], done: false};
      },
      [Symbol.iterator]() {
        return this;
      },
    };
  }

  /**
   * Calls `callback` for each item, matching the native `Set.forEach`
   * signature. Snapshot semantics, as for the iterators: the callback may
   * remove items.
   */
  forEach(callback: (value: T, key: T, set: ReactiveSet<T>) => void): void {
    for (const v of this._items.slice()) {
      callback(v, v, this);
    }
  }

  /** Enables `for...of` iteration over values. */
  [Symbol.iterator](): IterableIterator<T> {
    return this.values();
  }
}

// ── Factory functions ─────────────────────────────────────────────────────────

/**
 * Creates a reactive Map-like collection backed by a plain array.
 * Wrap the parent object with `createClassyStore()` for full reactivity.
 *
 * @param initial - Optional iterable of `[key, value]` pairs.
 */
export function reactiveMap<K, V>(
  initial?: Iterable<[K, V]>,
): ReactiveMap<K, V> {
  return new ReactiveMap(initial);
}

/**
 * Creates a reactive Set-like collection backed by a plain array.
 * Wrap the parent object with `createClassyStore()` for full reactivity.
 *
 * @param initial - Optional iterable of values.
 */
export function reactiveSet<T>(initial?: Iterable<T>): ReactiveSet<T> {
  return new ReactiveSet(initial);
}
