import {markToTrack} from 'proxy-compare';
import {
  codedMessage,
  enterSnapshotGetter,
  getInternal,
  getterCycleError,
  identityOf,
  leaveSnapshotGetter,
  registerSnapshot,
  snapshotNode,
  unwrap,
} from '../core/core';
import type {StoreInternal} from '../core/ownership';
import type {Snapshot} from '../types';
import {isPlainObject, mapOwnArrayElements} from '../utils/internal/internal';

// The one global of Node read here, typed locally: a program without Node's
// types compiles this file too.
declare const process: {env: {NODE_ENV?: string}};

// ── Caches ────────────────────────────────────────────────────────────────────

/**
 * Version-stamped snapshot cache for tracked (proxied) sub-trees.
 * Key: raw target object → [version, frozen snapshot].
 */
const snapshotCache = new WeakMap<object, [version: number, snap: object]>();

/**
 * Per-snapshot, per-getter cache. Ensures repeated access to the same getter
 * on the same frozen snapshot returns the identical reference.
 */
const snapshotGetterCache = new WeakMap<
  object,
  Map<string | symbol, unknown>
>();

// A mutable restore needs the user's own descriptor back.
const originalAccessors = new WeakMap<() => unknown, PropertyDescriptor>();

export function originalSnapshotAccessor(getter: (() => unknown) | undefined) {
  return originalAccessors.get(getter as () => unknown);
}

// ── Class getters, on one derived prototype per class ─────────────────────────

/**
 * Class prototype → the object its snapshots are created from: one that
 * inherits from the class prototype and carries a memoizing accessor for each
 * getter of the class and its parents (decision 43), or the class prototype
 * itself when the class has no getter.
 */
const snapshotPrototypes = new WeakMap<object, object>();

/** Derived object → the class prototype it was made for. */
const classPrototypes = new WeakMap<object, object>();

/** The class prototype behind a snapshot's prototype, for a mutable restore. */
export function originalSnapshotPrototype(proto: object | null): object | null {
  return classPrototypes.get(proto as object) ?? proto;
}

/** The prototype a snapshot of an object with the prototype `proto` gets. */
function snapshotPrototype(proto: object | null): object | null {
  if (!proto || proto === Object.prototype) return proto;
  return snapshotPrototypes.get(proto) ?? deriveSnapshotPrototype(proto);
}

/**
 * Make, once per class, the object its snapshots inherit from. The walk stops
 * before the root of the chain, `Object.prototype` of any realm, whose only
 * accessor is `__proto__`. The nearest definition of a key wins, as it does in
 * a property lookup; a setter with no getter is left to the class.
 */
function deriveSnapshotPrototype(proto: object): object {
  const derived = Object.create(proto) as object;
  const seen = new Set<string | symbol>();
  let result = proto;
  for (
    let owner = proto;
    Object.getPrototypeOf(owner) !== null;
    owner = Object.getPrototypeOf(owner)
  ) {
    for (const key of Reflect.ownKeys(owner)) {
      if (seen.has(key)) continue;
      seen.add(key);
      const descriptor = Object.getOwnPropertyDescriptor(
        owner,
        key,
      ) as PropertyDescriptor;
      if (!descriptor.get) continue;
      // Ask the class at each run, so a getter redefined on the class later
      // is the one that runs.
      function run(this: object): unknown {
        return Reflect.get(proto, key, this);
      }
      Object.defineProperty(derived, key, {
        get(this: object): unknown {
          return readSnapshotGetter(this, key, run);
        },
        enumerable: descriptor.enumerable,
      });
      result = derived;
    }
  }
  classPrototypes.set(derived, proto);
  snapshotPrototypes.set(proto, result);
  return result;
}

/**
 * Read a memoized getter of a snapshot. The accessor is shared, so the
 * snapshot and its live node are found from `this` at each run. A tracked read
 * in a React component runs it on proxy-compare's copy of the snapshot, which
 * is registered as standing for it, so the two reads share one result. On an
 * object that is not a snapshot the getter runs as written.
 */
function readSnapshotGetter(
  self: object,
  key: string | symbol,
  getterFn: () => unknown,
): unknown {
  const cache = snapshotGetterCache.get(self);
  if (cache?.has(key)) return cache.get(key);
  const snap = unwrap(self);
  const internal = snapshotNode(snap);
  return internal
    ? evaluateSnapshotGetter(snap, internal, key, getterFn)
    : getterFn.call(self);
}

// ── Cross-snapshot getter memoization ─────────────────────────────────────────

/**
 * A dependency recorded during getter execution.
 * prop: the property name read on `this`.
 * value: the value returned (reference).
 */
type GetterDep = {prop: string | symbol; value: unknown};

/**
 * Cached result of a snapshot getter with the dependencies it read,
 * used for cross-snapshot memoization. When a new snapshot is created,
 * we check if the deps are still reference-equal (via structural sharing)
 * and return the cached result if so -- avoiding re-execution of the getter.
 * The entry holds the getter function that ran: an own getter redefined
 * through the store is another function, whose result this is not.
 */
type GetterMemoEntry = {
  getter: () => unknown;
  deps: GetterDep[];
  result: unknown;
};

/**
 * Cross-snapshot getter memoization cache.
 * Keyed by raw class instance (target), maps each getter name to its last
 * deps + result. This enables getter result stability across snapshot
 * boundaries: if `this.items` hasn't changed between snapshots (same
 * reference via structural sharing), the getter returns the same result.
 */
const crossSnapshotMemo = new WeakMap<
  object,
  Map<string | symbol, GetterMemoEntry>
>();

/**
 * A snapshot is frozen, and a getter must not write to the object it is
 * computed on (decision 10). The tracker's traps throw themselves, because a
 * trap that returns `false` is ignored by code that is not strict.
 */
function refuseWrite(_target: object, prop: string | symbol): never {
  throw new TypeError(codedMessage('getter-write', String(prop)));
}

/** Recorded for a getter that threw: no read gives it. */
const THREW = Symbol();

/** Recorded for a property the snapshot does not have. */
const MISSING = Symbol();

/** The key a getter that lists the keys of `this` records, with the keys. */
const KEYS = Symbol();

/** What a read of `prop` gives, or `MISSING` when the snapshot has no such key. */
function readSnapshotValue(snap: object, prop: string | symbol): unknown {
  return prop in snap ? Reflect.get(snap, prop, snap) : MISSING;
}

/** The own keys of `snap`, as the array `before` when they are the same. */
function keysSince(snap: object, before: unknown): unknown {
  const keys = Reflect.ownKeys(snap);
  const old = before as (string | symbol)[];
  return keys.length === old.length &&
    keys.every((key, index) => key === old[index])
    ? before
    : keys;
}

/** The snapshot getters being evaluated, innermost last, to report a cycle. */
const runningGetters: {snap: object; prop: string | symbol}[] = [];

/**
 * Run a getter against the snapshot with dependency tracking.
 *
 * `this` is a Proxy over the frozen snapshot that records what the getter
 * read: each property's value, `MISSING` for one the snapshot lacks, and the
 * key list for a getter that lists the keys. An operation without a trap
 * (`instanceof`, a descriptor read) answers for the snapshot itself. Reads go
 * to the snapshot with itself as the receiver, so getters that read other
 * getters trigger the memoized getter chain correctly.
 */
function computeWithTracking(
  snap: object,
  internal: StoreInternal,
  getterFn: () => unknown,
): {deps: GetterDep[]; result: unknown} {
  const deps: GetterDep[] = [];
  const readProps = new Set<string | symbol>();
  const record = (prop: string | symbol, value: unknown) => {
    if (!readProps.has(prop)) {
      readProps.add(prop);
      deps.push({prop, value});
    }
  };

  const handler: ProxyHandler<object> = {
    get(_snap, prop) {
      // A getter that throws is recorded too, as a value no read gives, so a
      // getter that caught the error runs again on the next snapshot.
      let value: unknown = THREW;
      try {
        value = readSnapshotValue(snap, prop);
      } finally {
        record(prop, value);
      }
      return value === MISSING ? undefined : value;
    },
    has(_snap, prop) {
      // `key in this` is recorded as a read of a data key, which also says
      // whether it is there. A key with a getter stays one.
      const own = Object.getOwnPropertyDescriptor(snap, prop);
      const present = prop in snap;
      if (own ? 'value' in own : !present) {
        record(prop, own ? own.value : MISSING);
      }
      return present;
    },
    ownKeys() {
      const keys = Reflect.ownKeys(snap);
      record(KEYS, keys);
      return keys;
    },
    set: refuseWrite,
    defineProperty: refuseWrite,
    deleteProperty: refuseWrite,
  };

  const tracked = new Proxy(snap, handler);
  // The live node counts as having a getter running while the body runs.
  enterSnapshotGetter(internal);
  let result: unknown;
  try {
    result = getterFn.call(tracked);
  } finally {
    // A read through a live store, such as one by an arrow function of a
    // `ClassyStore` subclass, gave state this snapshot cannot check: the
    // result holds for this snapshot only, as that of a run that read
    // nothing does.
    if (leaveSnapshotGetter()) deps.length = 0;
  }
  // So does a result that can read `this` after the getter returned.
  if (readsLater(result, tracked)) deps.length = 0;
  // A getter that returns `this` returns the snapshot, not the tracker.
  return {deps, result: result === tracked ? snap : result};
}

/**
 * Whether a getter's result can read `this` after the getter has returned: it
 * is a function or `this`, or an object or array that holds one, or an
 * accessor, at any depth. What it will read is not known, so no later snapshot
 * can check it. A part of a snapshot holds data of its own.
 */
function readsLater(
  result: unknown,
  tracked: object,
  seen = new Set<unknown>(),
): boolean {
  if (typeof result === 'function' || result === tracked) return true;
  const isList = Array.isArray(result);
  if (
    !(isList || isPlainObject(result)) ||
    snapshotNode(result) ||
    seen.has(result)
  )
    return false;
  seen.add(result);
  return isList
    ? result.some((value) => readsLater(value, tracked, seen))
    : Object.values(Object.getOwnPropertyDescriptors(result)).some(
        ({get, value}) => get || readsLater(value, tracked, seen),
      );
}

/**
 * Check if all previously recorded deps still hold on the current snapshot.
 * For data properties this is a reference comparison (structural sharing
 * guarantees stable refs for unchanged sub-trees). For getter properties
 * this invokes the getter (which is itself memoized), then compares; one
 * that throws counts as changed.
 */
function areMemoizedDepsValid(currentSnap: object, deps: GetterDep[]): boolean {
  for (const dep of deps) {
    let currentValue: unknown;
    try {
      currentValue =
        dep.prop === KEYS
          ? keysSince(currentSnap, dep.value)
          : readSnapshotValue(currentSnap, dep.prop);
    } catch {
      // A getter that throws now counts as changed.
      return false;
    }
    if (!Object.is(currentValue, dep.value)) return false;
  }
  return true;
}

/**
 * Evaluate a snapshot getter with two layers of caching:
 *
 * 1. **Per-snapshot cache** — same getter on the same frozen snapshot always
 *    returns the same reference.
 * 2. **Cross-snapshot memo** — if the properties the getter read last time are
 *    structurally the same (reference equality via structural sharing), the
 *    previous result is returned without re-running the getter body.
 */
function evaluateSnapshotGetter(
  currentSnap: object,
  internal: StoreInternal,
  key: string | symbol,
  getterFn: () => unknown,
): unknown {
  // ── Per-snapshot fast path ──
  const perSnapCache = snapshotGetterCache.get(currentSnap);
  if (perSnapCache?.has(key)) return perSnapCache.get(key);

  // ── Cycle check ──
  // The frame covers the check of the previous dependencies as well as the
  // run, since either can read this getter again.
  for (let index = 0; index < runningGetters.length; index++) {
    const frame = runningGetters[index];
    if (frame.snap === currentSnap && frame.prop === key) {
      throw getterCycleError(index, runningGetters, key);
    }
  }

  // ── Cross-snapshot memo ──
  // Made before any getter runs, so that the getters this one reads fill the
  // same map instead of one this getter would then replace.
  let memoMap = crossSnapshotMemo.get(internal.target);
  if (!memoMap) {
    memoMap = new Map();
    crossSnapshotMemo.set(internal.target, memoMap);
  }
  const prev = memoMap.get(key);

  let result: unknown;
  runningGetters.push({snap: currentSnap, prop: key});
  try {
    if (
      prev?.getter === getterFn &&
      areMemoizedDepsValid(currentSnap, prev.deps)
    ) {
      // The same getter, and its dependencies unchanged → reuse its result.
      result = prev.result;
    } else {
      // Compute fresh with dep tracking.
      const computation = computeWithTracking(currentSnap, internal, getterFn);
      result = computation.result;
      // A run that read nothing, such as one that returns `this` or a
      // function closing over it, has nothing to check its result by on a
      // later snapshot: it runs once per snapshot.
      if (computation.deps.length) {
        memoMap.set(key, {getter: getterFn, deps: computation.deps, result});
      }
    }
  } finally {
    runningGetters.pop();
  }

  // Save per-snapshot cache.
  let cache = snapshotGetterCache.get(currentSnap);
  if (!cache) {
    cache = new Map();
    snapshotGetterCache.set(currentSnap, cache);
  }
  cache.set(key, result);

  return result;
}

// ── Internal helpers ──────────────────────────────────────────────────────────

function markSnapshotForTracking(value: object): void {
  // proxy-compare 3 copies frozen string descriptors, but leaves symbol
  // descriptors frozen. Wrapping an object-valued symbol then violates Proxy
  // invariants. Compare those nodes as a whole until that dependency is fixed.
  const hasObjectSymbol = Object.getOwnPropertySymbols(value).some((key) => {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    return typeof descriptor?.value === 'object' && descriptor.value !== null;
  });
  markToTrack(value, !hasObjectSymbol);
}

/** Return the versioned snapshot for a data edge, or its opaque/primitive value. */
function snapshotValue(
  value: unknown,
  parent: StoreInternal,
  key: string | symbol,
  inProgress: Map<object, object>,
): unknown {
  const child = parent.childInternals.get(key);
  return child
    ? (cachedSnapshot(child) ??
        createSnapshotRecursive(child.target, child, inProgress))
    : value;
}

/** The cached snapshot of a node, while its version is unchanged. */
function cachedSnapshot(internal: StoreInternal): object | undefined {
  const cached = snapshotCache.get(internal.target);
  return cached && cached[0] === internal.version ? cached[1] : undefined;
}

/**
 * Install an own accessor of the object, from an object literal, as a
 * memoizing own accessor of the snapshot, without invoking user code.
 */
function installOwnGetter(
  snap: object,
  key: string | symbol,
  descriptor: PropertyDescriptor,
): void {
  const getter = descriptor.get;
  function memoizedGetter(this: object) {
    return getter ? readSnapshotGetter(this, key, getter) : undefined;
  }
  originalAccessors.set(memoizedGetter, descriptor);
  Object.defineProperty(snap, key, {
    get: memoizedGetter,
    enumerable: descriptor.enumerable,
  });
}

/**
 * Recursively creates a frozen snapshot from a tracked (proxied) sub-tree.
 *
 * Called on a miss of the version-stamped cache, which the caller checks
 * (O(1) hit). It builds a new frozen object by recursing into child internals
 * (tracked sub-trees). Unchanged children return the same cached reference,
 * achieving structural sharing -- the key to efficient `Object.is` equality in
 * selectors.
 *
 * A class instance's snapshot is created from the derived prototype of its
 * class, which carries the class getters; an own accessor of the object is
 * installed in the place the object lists it.
 */
function createSnapshotRecursive<T extends object>(
  target: T,
  internal: StoreInternal,
  inProgress: Map<object, object>,
): T {
  // A cycle (decision 44): this object is being built further up the stack.
  // Hand out its unfinished snapshot, which is filled and frozen before
  // snapshot() returns.
  const unfinished = inProgress.get(target);
  if (unfinished) return unfinished as T;

  let snap: Record<string | symbol, unknown> | unknown[];

  if (Array.isArray(target)) {
    // Entered before its elements are visited, so one can hold it.
    snap = new Array(target.length);
    inProgress.set(target, snap);
    // Only objects can be child nodes; primitives need no key lookup.
    mapOwnArrayElements(
      target,
      (value, index) =>
        typeof value === 'object' && value !== null
          ? snapshotValue(value, internal, String(index), inProgress)
          : value,
      snap,
    );
  } else {
    snap = Object.create(snapshotPrototype(Object.getPrototypeOf(target)));
    inProgress.set(target, snap);
    for (const key of Reflect.ownKeys(target)) {
      const desc = Object.getOwnPropertyDescriptor(target, key);
      if (!desc) continue;
      if ('value' in desc) {
        // Assignment can call an inherited setter (including Object.prototype.__proto__).
        Object.defineProperty(snap, key, {
          value: snapshotValue(desc.value, internal, key, inProgress),
          enumerable: desc.enumerable,
        });
      } else {
        installOwnGetter(snap, key, desc);
      }
    }
  }

  markSnapshotForTracking(snap);
  Object.freeze(snap);
  registerSnapshot(snap, target);
  // Cache AFTER populating + freezing. The reference is stable.
  snapshotCache.set(target, [internal.version, snap]);
  return snap as T;
}

// ── Public API ────────────────────────────────────────────────────────────────

/**
 * Creates an immutable, deeply-frozen snapshot of the store proxy's current state.
 *
 * **Structural sharing:** unchanged sub-trees reuse the previous snapshot's
 * object reference, so `===` comparison can cheaply detect changes.
 *
 * **Version-cached:** calling `snapshot()` multiple times without intervening
 * mutations returns the identical snapshot object (O(1) cache hit).
 *
 * **Getters:** class getters are automatically memoized — they compute once
 * per snapshot and their results are stable across snapshots when dependencies
 * haven't changed (cross-snapshot memoization).
 *
 * @param proxyStore - A reactive proxy created by `createClassyStore()`.
 * @returns A deeply frozen plain-JS object (Snapshot<T>).
 */
export function snapshot<T extends object>(proxyStore: T): Snapshot<T> {
  const internal = getInternal(proxyStore);
  // Cache hit: version unchanged → return the same frozen snapshot reference.
  const cached = cachedSnapshot(internal);
  if (!cached) return buildSnapshot(internal) as Snapshot<T>;
  // Once per task for a store (decision 36). The mark is made in every
  // build, so production reads the environment once per store per task, not
  // on every cached snapshot; the comparison runs in development only.
  if (!checkedStores.has(internal)) {
    if (!checkedStores.size) queueMicrotask(forgetCheckedStores);
    checkedStores.add(internal);
    // The read is inline and inside `try`, so that a bundler replaces it and
    // drops the check from production, and a page without `process`, where
    // nothing replaced it, counts as production (finding C6.1).
    try {
      if (process.env.NODE_ENV !== 'production') {
        reportLostWrite(internal, cached);
      }
    } catch {
      // No `process`, and nothing replaced the read: production.
    }
  }
  return cached as Snapshot<T>;
}

// ── The development-only report of a lost write (decision 36) ─────────────────

/** The stores checked in this task, in every build; a microtask empties it. */
const checkedStores = new Set<StoreInternal>();

/** Raw objects already reported, so one mistake is one report. */
const reportedTargets = new WeakSet<object>();

function forgetCheckedStores(): void {
  checkedStores.clear();
}

/**
 * A cached snapshot stands while its node's version does. A field of the raw
 * object that no longer matches it was written around the store: by an arrow
 * function or a bound method that holds the raw instance, by a timer the
 * constructor started, or through a reference to the raw object. Nobody was
 * told. A child is compared by identity, and an array by its length too; a
 * write further down is not seen.
 */
function reportLostWrite(internal: StoreInternal, snap: object): void {
  const target = internal.target;
  if (Array.isArray(target) || reportedTargets.has(target)) return;
  for (const key of Reflect.ownKeys(target)) {
    // An own accessor has no value, here or on the snapshot, which installs
    // it too: it compares equal. A key of an ordinary object has a descriptor.
    const now = (
      Object.getOwnPropertyDescriptor(target, key) as PropertyDescriptor
    ).value;
    const then = Object.getOwnPropertyDescriptor(snap, key)?.value;
    if (
      Object.is(identityOf(now), identityOf(then)) &&
      !(Array.isArray(now) && now.length !== then.length)
    ) {
      continue;
    }
    reportedTargets.add(target);
    console.warn(codedMessage('lost-write', String(key)));
    return;
  }
}

/**
 * Build the snapshot of a node whose cache missed. A build that failed
 * part-way may have cached a node that holds an unfinished one: every node the
 * call built is forgotten; what earlier calls cached stays.
 */
function buildSnapshot(internal: StoreInternal): object {
  const inProgress = new Map<object, object>();
  try {
    return createSnapshotRecursive(internal.target, internal, inProgress);
  } catch (error) {
    for (const target of inProgress.keys()) snapshotCache.delete(target);
    throw error;
  }
}
