import type {SubscribeOptions} from '../types';
import {canProxy, getArrayIndex} from '../utils/internal/internal';
import type {DepEntry} from './core.types';
import {StoreInternal} from './ownership';

// ── Getters, decided per prototype ────────────────────────────────────────────

const hasOwn = Object.prototype.hasOwnProperty;

/**
 * Per prototype and key: the prototype object that holds an accessor for the
 * key, or `null` when the key is data there or absent everywhere. The table
 * holds no function, so a recompute asks the holder for the getter the class
 * has now. A prototype is assumed not to change after its first read through
 * a store; what happens when it does is unspecified.
 */
const accessorHolders = new WeakMap<
  object,
  Map<string | symbol, object | null>
>();

/**
 * A key absent from the whole chain is recorded only while the table is
 * smaller than this, so reads by keys an object does not have cannot grow
 * it without bound. Past it, such a key is looked up at each read.
 */
const absentKeyLimit = 256;

function inheritedAccessorHolder(
  proto: object | null,
  prop: string | symbol,
): object | null {
  if (!proto) return null;
  let table = accessorHolders.get(proto);
  if (!table) {
    table = new Map();
    accessorHolders.set(proto, table);
  }
  let holder = table.get(prop);
  if (holder !== undefined) return holder;
  holder = null;
  let found = false;
  for (let at: object | null = proto; at; at = Object.getPrototypeOf(at)) {
    const desc = Object.getOwnPropertyDescriptor(at, prop);
    if (desc) {
      if (!('value' in desc)) holder = at;
      found = true;
      break;
    }
  }
  if (found || table.size < absentKeyLimit) table.set(prop, holder);
  return holder;
}

/**
 * The object that holds an accessor for `prop` as seen from the node's raw
 * object; `undefined` for an own data property, and `null` for an inherited
 * or missing one. An own key is data unless the node has an own accessor, so
 * the common read allocates no descriptor.
 */
function accessorHolder(
  internal: StoreInternal,
  prop: string | symbol,
): object | null | undefined {
  const target = internal.target;
  if (!hasOwn.call(target, prop)) {
    return inheritedAccessorHolder(Object.getPrototypeOf(target), prop);
  }
  if (!internal.ownAccessors) return undefined;
  // `hasOwnProperty` found a descriptor for the key a line above.
  const desc = Object.getOwnPropertyDescriptor(
    target,
    prop,
  ) as PropertyDescriptor;
  return 'value' in desc ? undefined : target;
}

/** How many keys the table of one prototype holds. For tests. */
export function prototypeTableSize(proto: object): number {
  return accessorHolders.get(proto)?.size ?? 0;
}

// ── Global state ──────────────────────────────────────────────────────────────

/** Maps every store proxy → its internal bookkeeping. */
const internalsMap = new WeakMap<object, StoreInternal>();
const targetNodes = new WeakMap<object, StoreInternal>();

/** Maps every frozen snapshot → the raw object it was built from. */
const snapshotSources = new WeakMap<object, object>();

/** Maps a React tracking proxy → the frozen snapshot it wraps. */
const trackedSnapshots = new WeakMap<object, object>();

/** @internal Record a frozen snapshot so the store recognises it later. */
export function registerSnapshot(snap: object, target: object): void {
  snapshotSources.set(snap, target);
}

/** @internal The live node a frozen snapshot was taken from, if it is one. */
export function snapshotNode(snap: object): StoreInternal | undefined {
  // `WeakMap.get` answers `undefined` for a key that is not an object.
  return targetNodes.get(snapshotSources.get(snap) as object);
}

/** @internal Record a render-tracking proxy created over a snapshot. */
export function registerTrackingProxy(proxy: object, snap: object): void {
  trackedSnapshots.set(proxy, snap);
}

/** @internal Whether a value is a render-tracking proxy over a snapshot. */
export function isTrackingProxy(value: object): boolean {
  return trackedSnapshots.has(value);
}

/**
 * @internal Strip a store proxy or a tracking proxy, leaving the object it
 * wraps: the raw target for live state, the frozen snapshot for tracked reads.
 */
export function unwrap<T>(value: T): T {
  if (typeof value !== 'object' || value === null) return value;
  const internal = internalsMap.get(value);
  if (internal) return internal.target as T;
  return (trackedSnapshots.get(value) ?? value) as T;
}

/**
 * @internal One identity for a raw object, its store proxy, every snapshot of
 * it, and tracked reads of those snapshots. Primitives are their own identity.
 */
export function identityOf(value: unknown): unknown {
  const raw = unwrap(value);
  if (typeof raw !== 'object' || raw === null) return raw;
  return snapshotSources.get(raw) ?? raw;
}

// ── Dependency tracking for computed getters ──────────────────────────────────

/**
 * Getters being evaluated, outermost first. A frame covers the check of the
 * cached entry as well as the run of the body, so a getter asked for again
 * before it answered is a cycle either way. `seen` is set only while the body
 * runs: nothing is recorded while the entry is checked. `live` marks a read
 * that the frame did not record; only a snapshot getter's frame is asked.
 */
type Frame = {
  internal: StoreInternal;
  prop: string | symbol;
  deps: DepEntry[];
  seen?: Set<string | symbol>;
  live?: true;
};
const trackerStack: Frame[] = [];

/** Recorded for a property that did not exist: a value like any other. */
const MISSING = Symbol();

/**
 * The key a getter that lists the keys of its node records, with the node's
 * `keysVersion` as the value (decision 7). No object has it as a property.
 */
const KEYS = Symbol();

/** The version of the store node a value is, or -1 when it is not one. */
function versionOf(value: unknown): number {
  // `WeakMap.get` answers `undefined` for a primitive.
  return internalsMap.get(value as object)?.version ?? -1;
}

/**
 * Record what a property of the running getter's own node gave, the first
 * time the run reads it: the value, and the version of the store node the
 * value is, or -1. A read on another node is not recorded: a child's subtree
 * is covered by the child's version. Called only while a getter runs.
 *
 * A snapshot getter's frame records nothing, so any read through a live store
 * while it is the innermost marks it: an arrow function of a `ClassyStore`
 * subclass, or a reference to a store, reads state the snapshot cannot check.
 */
function recordDep(
  internal: StoreInternal,
  prop: string | symbol,
  value: unknown,
  version: number,
): void {
  const frame = trackerStack[trackerStack.length - 1];
  if (!frame.seen) {
    frame.live = true;
    return;
  }
  if (frame.internal !== internal || frame.seen.has(prop)) return;
  frame.seen.add(prop);
  frame.deps.push({prop, value, version});
}

/** Record a read of a data property, or of one the node does not have. */
function recordData(
  internal: StoreInternal,
  prop: string | symbol,
  value: unknown,
  child: StoreInternal | undefined,
): void {
  if (child) recordDep(internal, prop, child.proxy, child.version);
  else recordDep(internal, prop, readRaw(internal.target, prop, value), -1);
}

/**
 * Record `key in this` for the running getter as a read of the key, which
 * also tells whether it is there. A key with a getter stays one while the
 * entry lives: removing the getter clears the node's cache.
 */
function recordIn(internal: StoreInternal, prop: string | symbol): void {
  if (!accessorHolder(internal, prop)) {
    recordData(internal, prop, undefined, internal.childInternals.get(prop));
  }
}

/** A data property's value, or `MISSING` when the object does not have it. */
function readRaw(
  target: object,
  prop: string | symbol,
  value: unknown = Reflect.get(target, prop),
): unknown {
  return value === undefined && !(prop in target) ? MISSING : value;
}

/**
 * Read each dependency again, in the order the run first read it, as the
 * `get` trap would, and compare what it gives and the version of the node it
 * is. A getter is brought up to date through its own cache; one that throws
 * counts as changed. The first difference ends the check, so a getter the
 * last run reached only through it is not run.
 */
function areDepsValid(internal: StoreInternal, deps: DepEntry[]): boolean {
  for (const dep of deps) {
    const holder = accessorHolder(internal, dep.prop);
    let current: unknown;
    let version = -1;
    if (holder) {
      try {
        current = evaluateComputed(internal, dep.prop, holder, internal.proxy);
      } catch {
        return false;
      }
      version = versionOf(current);
    } else {
      const child = internal.childInternals.get(dep.prop);
      if (child) {
        current = child.proxy;
        version = child.version;
      } else {
        current =
          dep.prop === KEYS
            ? internal.keysVersion
            : readRaw(internal.target, dep.prop);
      }
    }
    if (!Object.is(current, dep.value) || version !== dep.version) return false;
  }
  return true;
}

/**
 * Evaluate a computed getter with memoization. An entry is returned at once
 * while its node's version is the one it was last found valid at; otherwise
 * its dependencies are checked, and the getter runs only if one changed.
 */
function evaluateComputed(
  internal: StoreInternal,
  prop: string | symbol,
  holder: object,
  receiver: object,
): unknown {
  const cached = internal.computedCache.get(prop);
  // Nothing under this node was written since the entry was last found valid.
  if (cached?.stamp === internal.version) return cached.value;

  // The same getter asked for again before it answered, while it is checked
  // or while it runs, would recurse for ever.
  for (let at = 0; at < trackerStack.length; at++) {
    const frame = trackerStack[at];
    if (frame.internal === internal && frame.prop === prop) {
      throw getterCycleError(at, trackerStack, prop);
    }
  }

  const frame: Frame = {internal, prop, deps: []};
  trackerStack.push(frame);
  try {
    if (cached && areDepsValid(internal, cached.deps)) {
      cached.stamp = internal.version;
      return cached.value;
    }
    // The getter is read from its holder only when it has to run. One that
    // was removed since, or replaced by a value, leaves the key to be read as
    // data.
    const getterFn = Object.getOwnPropertyDescriptor(holder, prop)?.get;
    if (!getterFn) {
      internal.computedCache.delete(prop);
      return Reflect.get(internal.target, prop, receiver);
    }
    frame.seen = new Set();
    // Taken before the body runs, so a getter that writes is checked again.
    const stamp = internal.version;
    const value = getterFn.call(receiver);
    internal.computedCache.set(prop, {value, deps: frame.deps, stamp});
    return value;
  } finally {
    trackerStack.pop();
  }
}

/**
 * Read a getter for the getter that is running, and record it for that getter
 * whether it returns or throws. One that threw is recorded with the version
 * `NaN`, which no check matches, so the reader runs again after the next
 * write: a getter that caught the error leaves its fallback once the cause is
 * gone.
 */
function readGetterInGetter(
  internal: StoreInternal,
  prop: string | symbol,
  holder: object,
  receiver: object,
): unknown {
  let value: unknown;
  let version = Number.NaN;
  try {
    value = evaluateComputed(internal, prop, holder, receiver);
    version = versionOf(value);
    return value;
  } finally {
    recordDep(internal, prop, value, version);
  }
}

/**
 * A getter must not write to the object it is computed on (decision 10): a
 * write to a node while a getter of that node is on the stack throws, before
 * anything is written. A write to any other node is allowed.
 */
function refuseGetterWrite(
  internal: StoreInternal,
  prop: string | symbol,
): void {
  for (const frame of trackerStack) {
    if (frame.internal === internal) {
      throw new TypeError(codedMessage('getter-write', String(prop)));
    }
  }
}

/** The key of a snapshot getter's frame: it records nothing and is no cycle. */
const SNAPSHOT_GETTER = Symbol();

/**
 * While a getter of a snapshot runs, count the live node the snapshot was
 * taken from as having a getter running (decision 10): a write that reaches
 * that node by a path other than `this`, such as a reference to the store or
 * a method called on it, throws as it does on the live store. Each call is
 * paired with `leaveSnapshotGetter()`.
 */
export function enterSnapshotGetter(internal: StoreInternal): void {
  trackerStack.push({internal, prop: SNAPSHOT_GETTER, deps: []});
}

/**
 * End the frame `enterSnapshotGetter()` began, and tell whether a read through
 * a live store was made while it was the innermost.
 */
export function leaveSnapshotGetter(): boolean | undefined {
  return (trackerStack.pop() as Frame).live;
}

// ── Public helpers ────────────────────────────────────────────────────────────

/**
 * The text of every error and logged report of the library:
 * `@codebelt/classy-store [code]: facts`. The code is stable from 1.0 and the
 * documentation's page of codes gives the advice for it; the facts are the
 * names the user wrote, when there are any.
 */
export function codedMessage(code: string, facts?: string): string {
  return `@codebelt/classy-store [${code}]${facts === undefined ? '' : `: ${facts}`}`;
}

/**
 * The error for a getter asked for again while it runs, on the store and on a
 * snapshot: the path from the frame at `from` of `frames` back to `prop`.
 */
export function getterCycleError(
  from: number,
  frames: readonly {prop: string | symbol}[],
  prop: string | symbol,
): Error {
  const path = frames.slice(from).map((frame) => String(frame.prop));
  path.push(String(prop));
  return new Error(codedMessage('getter-cycle', path.join(' → ')));
}

/**
 * Retrieve the internal bookkeeping for a store proxy.
 * Throws if the object was not created with `createClassyStore()`.
 */
export function getInternal(proxy: object): StoreInternal {
  const internal = internalsMap.get(proxy);
  if (!internal) throw new Error(codedMessage('not-a-store'));
  internal.resumeIfDetached();
  return internal;
}

// ── Mutation notification ─────────────────────────────────────────────────────

/**
 * Bump version from the mutated node up to the root, invalidate snapshot caches,
 * notify sync subscribers, and schedule a single batched microtask notification.
 *
 * Version propagation is what enables structural sharing in snapshots: unchanged
 * children keep their old version, so the snapshot cache returns the same frozen ref.
 */
function notifyMutation(internal: StoreInternal): void {
  const owners = internal.ancestors();
  // Synchronous subscribers wait while a store method, a setter, an array
  // operation or `batch()` is open, and while a round of delivery is running.
  const waits = transactionDepth || delivering;
  let heard = false;
  // Invalidate every path before any synchronous subscriber reads a snapshot.
  for (const node of owners) {
    node.version++;
    if (node.syncListeners.size) {
      if (waits) pendingSync.add(node);
      else heard = true;
    }
    if (node.batchedListeners.size) {
      if (!pendingBatched.size) queueMicrotask(flushBatched);
      pendingBatched.add(node);
    }
  }
  // Nothing waits, so the first round reads the owners of this write.
  if (heard) flushSync(owners);
}

// One queue for every store: the nodes whose subscribers wait for a round.
const pendingSync = new Set<StoreInternal>();
const pendingBatched = new Set<StoreInternal>();
let delivering = false;

// ── Transactions ──────────────────────────────────────────────────────────────

let transactionDepth = 0;

/** Close one transaction level; the outermost one notifies sync subscribers. */
function settleTransaction(): void {
  if (--transactionDepth === 0 && pendingSync.size) flushSync();
}

/**
 * Setters perform their own writes. The proxy is `this`, so each write
 * invalidates its actual owner, and the call is a transaction, as a method
 * is: synchronous subscribers hear of it once, when it returns or throws.
 */
function callSetter(
  target: object,
  prop: string | symbol,
  value: unknown,
  receiver: unknown,
): boolean {
  transactionDepth++;
  try {
    return Reflect.set(target, prop, value, receiver);
  } finally {
    settleTransaction();
  }
}

type Method = (...args: unknown[]) => unknown;

/** Every method a store handed out, and the function it wraps. */
const methodSources = new WeakMap<object, Method>();

/**
 * Bind a method to its proxy and run each call as a transaction. Versions
 * advance with every write, so reads inside the call are current, but
 * synchronous subscribers hear about it once, after the outermost call returns
 * or throws. A sort of n rows is then one notification rather than n. The
 * method is named after the key it was first read under.
 */
function transactional(
  method: Method,
  proxy: object,
  key: string | symbol,
): Method {
  const wrapper = function (...args: unknown[]) {
    // A constructor written as a `function` stays constructible, as a bound
    // function would.
    if (new.target) return Reflect.construct(method, args);
    // `devtools`, while connected, runs the call itself to name its entry.
    if (methodHook) return methodHook(method, proxy, args, key);
    transactionDepth++;
    try {
      return Reflect.apply(method, proxy, args);
    } finally {
      settleTransaction();
    }
  };
  Object.defineProperty(wrapper, 'name', {value: String(key)});
  return wrapper;
}

/**
 * Runs a store method's call in place of the core: given the function, the
 * proxy, the arguments and the key the method was first read under. It must
 * run the call as one transaction, as `batch()` does.
 */
type MethodHook = (
  method: Method,
  receiver: object,
  args: unknown[],
  key: string | symbol,
) => unknown;

/** Empty unless `devtools` is connected (decision 27). */
let methodHook: MethodHook | undefined;

/** @internal `devtools` fills the hook while connected, and empties it. */
export function setMethodHook(hook: MethodHook | undefined): void {
  methodHook = hook;
}

/** The method hook installed now. For tests. */
export function installedMethodHook(): MethodHook | undefined {
  return methodHook;
}

/**
 * `includes`, `indexOf` and `lastIndexOf` of a list in a store, run on its raw
 * list (decision 6). The raw list holds an object in a store by its raw form,
 * or in an older list by its proxy, and any other value by itself. So the
 * answer is the nearest hit of the engine's own search for the value given
 * and, when it is a form of an object in a store, for that object's raw form
 * and its proxy. A primitive goes to the native method, and `fromIndex` is
 * passed on unchanged.
 */
const listSearches = new Map<unknown, Method>();
for (const name of ['includes', 'indexOf', 'lastIndexOf'] as const) {
  const native = Array.prototype[name] as Method;
  const back = name === 'lastIndexOf';
  const search = back ? Array.prototype.lastIndexOf : Array.prototype.indexOf;
  listSearches.set(
    native,
    function (this: object, wanted: unknown, ...from: unknown[]) {
      const list = (internalsMap.get(this) as StoreInternal).target;
      // A primitive goes to the native method. `null` takes the path below,
      // where the engine's search finds it as the native one does.
      if (typeof wanted !== 'object') return native.call(list, wanted, ...from);
      // `WeakMap.get` answers `undefined` for `null`.
      const ref = unwrap(wanted) as object;
      const node = targetNodes.get(snapshotSources.get(ref) ?? ref);
      let at = -1;
      for (const form of node ? [ref, node.target, node.proxy] : [ref]) {
        const found = search.call(list, form, ...(from as [number]));
        // The nearest hit: the lowest index, or the highest for lastIndexOf.
        if (found >= 0 && (at < 0 || back === found > at)) at = found;
      }
      return name === 'includes' ? at >= 0 : at;
    },
  );
}

/**
 * The method of `fn` in a node's table, made on its first read and bound to
 * the node's proxy, whatever object that read came through. A search of a
 * list runs the store's own search.
 */
function methodOf(
  methods: WeakMap<object, Method>,
  fn: Method,
  proxy: object,
  key: string | symbol,
): Method {
  let method = methods.get(fn);
  if (!method) {
    method = transactional(listSearches.get(fn) ?? fn, proxy, key);
    methodSources.set(method, fn);
    methods.set(fn, method);
  }
  return method;
}

/** A method a node handed out is written to it as the function it wraps. */
function sourceOf(
  methods: WeakMap<object, Method> | undefined,
  value: unknown,
): unknown {
  // `WeakMap.get` answers `undefined` for a value that is not an object.
  const source = methodSources.get(value as object);
  return methods?.get(source as object) === value ? source : value;
}

/**
 * A function in an own field that is handed out as it is: a class or a
 * built-in constructor, whose own `prototype` is read-only, or a method a
 * store handed out. A `function` and a generator have a writable `prototype`;
 * an arrow function, a shorthand method, an `async` and a bound function have
 * none, and pay one `hasOwn` only.
 */
function isClassOrMethod(fn: object): boolean {
  return (
    hasOwn.call(fn, 'prototype') &&
    (!(Object.getOwnPropertyDescriptor(fn, 'prototype') as PropertyDescriptor)
      .writable ||
      methodSources.has(fn))
  );
}

/**
 * What the callback of `batch()` may return: anything but a promise, whose
 * writes after an `await` the transaction would not cover. Not exported.
 */
type Synchronous<T> =
  T extends PromiseLike<unknown>
    ? 'batch() groups only synchronous writes, so its callback must not return a promise'
    : T;

/**
 * Run several writes as one transaction. Use it for a loop or a group of direct
 * writes made outside a store method: synchronous subscribers, which includes
 * every framework binding, are notified once when `run` returns or throws,
 * instead of once per write. Store methods and array operations are
 * transactions already. Calls nest; the outermost one notifies.
 *
 * Only synchronous writes are grouped, so `run` must not return a promise: the
 * type refuses one, and a native `async` function throws `batch-async` before
 * it is called.
 *
 * @param run - Performs the writes. Its return value is passed through.
 * @returns Whatever `run` returns.
 *
 * @example
 * ```ts
 * batch(() => {
 *   for (const row of rows) store.items.push(row);
 * });
 * ```
 */
export function batch<T>(run: () => Synchronous<T>): T {
  // Refused before it runs: the writes after an `await` would notify one by
  // one, after `batch()` returned. A store method hides the function it wraps.
  const source: object = methodSources.get(run) ?? run;
  if (
    (source as {[Symbol.toStringTag]?: unknown})[Symbol.toStringTag] ===
    'AsyncFunction'
  ) {
    throw new TypeError(codedMessage('batch-async'));
  }
  transactionDepth++;
  try {
    return run() as T;
  } finally {
    settleTransaction();
  }
}

/**
 * Call the synchronous subscribers of `first`, the owners of a write made
 * while nothing waited, then of every node written meanwhile. A write made by
 * a subscriber is queued, and delivered when the round that is running ends;
 * inside a round this returns at once.
 */
function flushSync(first?: Set<StoreInternal>): void {
  if (delivering) return;
  delivering = true;
  try {
    if (first) firstRound(first);
    // The first round counts as round 0.
    drain(pendingSync, 'syncListeners', first ? 1 : 0);
  } finally {
    delivering = false;
  }
}

/** The first round of a direct write, on a loop of its own over its owners. */
function firstRound(owners: Set<StoreInternal>): void {
  const listeners: (() => void)[] = [];
  for (const node of owners) listeners.push(...node.syncListeners);
  callAll(listeners);
}

/**
 * One microtask serves every batched round, those that subscribers cause too.
 * A microtask queued by a write inside a round finds that write delivered.
 */
function flushBatched(): void {
  drain(pendingBatched, 'batchedListeners');
}

/** Deliver the rounds that `pending` holds, counting from round `from`. */
function drain(
  pending: Set<StoreInternal>,
  kind: 'syncListeners' | 'batchedListeners',
  from = 0,
): void {
  for (let round = from; pending.size; round++) {
    if (round === 100) {
      reportLoop(pending);
      return;
    }
    // Copy first: a listener may subscribe or unsubscribe during delivery.
    const listeners: (() => void)[] = [];
    for (const node of pending) listeners.push(...node[kind]);
    pending.clear();
    callAll(listeners);
  }
}

function callAll(listeners: (() => void)[]): void {
  for (const listener of listeners) {
    try {
      listener();
    } catch (error) {
      report(error);
    }
  }
}

/**
 * Log a subscriber's error, an `async` subscriber's rejection, or the bound.
 * A console that throws, as some test setups make it, neither ends the round
 * nor reaches the code that wrote.
 */
function report(error: unknown): void {
  try {
    console.error(error);
  } catch {
    // Nowhere is left to tell.
  }
}

/**
 * Delivery stops after 100 rounds, where a subscriber that writes on every
 * call would recurse for ever. The writes stay; the subscribers that were
 * waiting are called at the next write to their node.
 */
function reportLoop(pending: Set<StoreInternal>): void {
  pending.clear();
  report(new Error(codedMessage('delivery-loop')));
}

/**
 * Being frozen is permanent, so a positive answer is remembered: asking a large
 * frozen array again would scan every element on each read.
 */
const frozenValues = new WeakSet<object>();

/** A snapshot, or any object its owner froze: a value the store never proxies. */
function isImmutableValue(value: object): boolean {
  if (snapshotSources.has(value) || frozenValues.has(value)) return true;
  if (!Object.isFrozen(value)) return false;
  frozenValues.add(value);
  return true;
}

/** A Proxy must return such a property's own value, never a proxy of it. */
function isReadOnly(descriptor: PropertyDescriptor | undefined): boolean {
  return descriptor?.configurable === false && descriptor.writable === false;
}

/**
 * What a definition stores, as a write does: the snapshot behind a React
 * tracking proxy, the raw object behind a store proxy, and any other value as
 * it is. A store made from a function stays its proxy: a function is handed
 * out as it is.
 */
function rawOf(value: unknown): unknown {
  if (typeof value !== 'object') return value;
  // `WeakMap.get` answers `undefined` for `null`.
  const object = trackedSnapshots.get(value as object) ?? value;
  return internalsMap.get(object as object)?.target ?? object;
}

/**
 * Whether a data definition leaves the property read-only: an attribute it
 * leaves out keeps the property's own, or is false for a new property.
 */
function locks(
  descriptor: PropertyDescriptor,
  before: PropertyDescriptor | undefined,
): boolean {
  return (
    !(descriptor.writable ?? before?.writable) &&
    !(descriptor.configurable ?? before?.configurable)
  );
}

/**
 * Make `value` a child of `owner` at `key`, creating its proxy on first sight.
 * Returns nothing when the value stays as it is: a primitive, an opaque type,
 * an immutable value, or the value of a read-only property.
 */
function linkChild(
  owner: StoreInternal,
  key: string | symbol,
  value: unknown,
  pending?: StoreInternal[],
  descriptor?: PropertyDescriptor,
): StoreInternal | undefined {
  if (typeof value !== 'object' || value === null) return;
  // A store embedded by its proxy is already the value the property holds, so
  // it stays a child wherever it sits, including in a frozen object.
  let child = internalsMap.get(value);
  if (!child) {
    // The raw object of a node is that node, even where it would not be
    // proxied: a class instance that is already a store, placed by itself.
    // An immutable value is held by reference, like a `Date`. Opaque types are
    // ruled out first: they are read far more often than they are frozen.
    child = targetNodes.get(value);
    if (!child && (!canProxy(value) || isImmutableValue(value))) return;
    if (
      isReadOnly(
        descriptor ?? Object.getOwnPropertyDescriptor(owner.target, key),
      )
    )
      return;
    child ??= createNode(value, pending);
  }
  owner.attach(key, child);
  return child;
}

/** Native array length writes remove indices without invoking DELETE traps. */
function detachTruncatedChildren(
  internal: StoreInternal,
  length: number,
): void {
  for (const prop of internal.childInternals.keys()) {
    const index = getArrayIndex(prop);
    if (index !== undefined && index >= length) internal.detach(prop);
  }
}

// ── Create proxy (recursive) ──────────────────────────────────────────────────

/** Register one write proxy for the target and index its outgoing data edges. */
function createNode(target: object, pending?: StoreInternal[]): StoreInternal {
  const existing = targetNodes.get(target) ?? internalsMap.get(target);
  if (existing) return existing;

  /** One method per function, made on the first method read of this node. */
  let methods: WeakMap<object, Method> | undefined;

  const proxy = new Proxy(target, {
    set(_target, prop, incoming, receiver): boolean {
      internal.resumeIfDetached();
      if (trackerStack.length) refuseGetterWrite(internal, prop);
      // Store the snapshot itself, never the render-tracking proxy around it,
      // and the raw object behind a store proxy, never the proxy.
      let value: unknown = incoming;
      // `null` passes through: `WeakMap.get` answers `undefined` for it.
      if (typeof incoming === 'object') {
        const object = trackedSnapshots.get(incoming as object) ?? incoming;
        value = internalsMap.get(object as object)?.target ?? object;
      } else if (typeof incoming === 'function') {
        value = sourceOf(methods, incoming);
      }
      if (accessorHolder(internal, prop)) {
        return callSetter(_target, prop, value, receiver);
      }
      const oldValue = Reflect.get(_target, prop);
      const previousChild = internal.childInternals.get(prop);
      const had = Object.hasOwn(_target, prop);
      if (
        had &&
        (Object.is(oldValue, value) ||
          // An older raw graph can hold the proxy where the value is raw.
          (previousChild !== undefined && previousChild.target === value))
      )
        // Nothing changes, but a property the raw object would refuse to
        // write is refused here too (guarantees 8.3 and 8.4). Asked only of a
        // node that holds a read-only property.
        return (
          !internal.lockedKeys ||
          (Object.getOwnPropertyDescriptor(_target, prop) as PropertyDescriptor)
            .writable === true
        );
      const oldLength =
        Array.isArray(_target) && prop === 'length'
          ? _target.length
          : undefined;
      const written = Reflect.set(_target, prop, value);
      const truncated =
        oldLength !== undefined && (_target as unknown[]).length < oldLength;
      // A non-configurable array index can reject the requested length after
      // higher indices were already removed. Clean up the actual truncation.
      if (truncated) {
        detachTruncatedChildren(internal, (_target as unknown[]).length);
      }
      if (!written && !truncated) return false;
      // A key was added, or removed past a shorter length.
      if (!had || truncated) internal.keysVersion++;

      // Keep the old child connected when a property rejects the write.
      if (written) {
        const own = Object.getOwnPropertyDescriptor(_target, prop);
        if (
          !own ||
          !('value' in own) ||
          !linkChild(internal, prop, own.value, undefined, own)
        ) {
          internal.detach(prop);
        }
      }

      notifyMutation(internal);
      return written;
    },

    get(_target, prop, receiver) {
      internal.resumeIfDetached();
      // 1. A getter, own or inherited, is a computed value.
      const holder = accessorHolder(internal, prop);
      if (holder) {
        // Memoized: evaluate with dependency tracking, return cached if deps
        // unchanged. Read by a running getter, it is recorded for that getter.
        return trackerStack.length
          ? readGetterInGetter(internal, prop, holder, receiver)
          : evaluateComputed(internal, prop, holder, receiver);
      }

      const value = Reflect.get(_target, prop);

      // 2. Methods (decision 1): bound to the proxy so `this.prop = x` goes
      // through the SET trap, and each call run as one transaction. A method
      // is a function on the prototype chain, but not `constructor`; or a
      // function an object that is not an array holds itself, unless it is a
      // class or a built-in constructor, a method a store handed out, frozen,
      // a store, or the value of a read-only property. The object itself is
      // never changed.
      if (typeof value === 'function') {
        // A later replacement of the field, or an own field that shadows an
        // inherited function, must reach a getter that called it.
        if (trackerStack.length) recordDep(internal, prop, value, -1);
        if (holder === null) {
          if (prop !== 'constructor') {
            methods ??= new WeakMap();
            return methodOf(methods, value, proxy, prop);
          }
        } else if (!Array.isArray(_target)) {
          // The short path: a method already handed out, while no property can
          // have become read-only through the store or by a freeze since. A
          // freeze of the raw object is told by `isFrozen`, which V8 answers
          // in about half the time `isExtensible` takes.
          const known = methods?.get(value);
          if (
            known &&
            !internal.lockedKeys &&
            !Object.isFrozen(_target) &&
            !Object.isFrozen(value)
          )
            return known;
          if (
            isClassOrMethod(value) ||
            Object.isFrozen(value) ||
            internalsMap.has(value) ||
            isReadOnly(Object.getOwnPropertyDescriptor(_target, prop))
          )
            return value;
          methods ??= new WeakMap();
          return methodOf(methods, value, proxy, prop);
        }
      }

      // Own data edges are indexed before a retained alias can be mutated.
      // An inherited data property becomes an edge on its first proxy read.
      const child =
        internal.childInternals.get(prop) ?? linkChild(internal, prop, value);
      if (trackerStack.length) recordData(internal, prop, value, child);
      return child ? child.proxy : value;
    },

    // A definition is a write (decision 2): the value becomes the property's
    // child, and subscribers are told when the value, the getter, the kind of
    // property or its enumerability changed. `Object.freeze(proxy)` arrives
    // here once per property and changes none of those, so it stays silent.
    defineProperty(_target, prop, descriptor) {
      internal.resumeIfDetached();
      if (trackerStack.length) refuseGetterWrite(internal, prop);
      const before = Object.getOwnPropertyDescriptor(_target, prop);
      let definition = descriptor;
      if ('value' in descriptor) {
        // Store the raw object behind a store proxy, as a write does, unless
        // the definition locks the property: the engine then demands the
        // value it was given.
        if (!locks(descriptor, before)) {
          definition = {
            ...descriptor,
            value: sourceOf(methods, rawOf(descriptor.value)),
          };
        }
      } else if (
        before &&
        !isReadOnly(before) &&
        !('get' in descriptor || 'set' in descriptor) &&
        locks(descriptor, before)
      ) {
        // A freeze, or a definition without a value, is about to lock a
        // property that holds a tracked object. The locked property must hand
        // out what it holds, so it gets the proxy: the object stays a child.
        const node = targetNodes.get(before.value);
        if (node) definition = {...descriptor, value: node.proxy};
      }
      if (!Reflect.defineProperty(_target, prop, definition)) return false;
      // The definition succeeded, so the property exists.
      const own = Object.getOwnPropertyDescriptor(
        _target,
        prop,
      ) as PropertyDescriptor;
      const isData = 'value' in own;
      if (own.writable === false) internal.lockedKeys = true;
      if (isData) {
        // A read-only property holds its value as it is, as if frozen all
        // along; an embedded store's proxy is that value and remains a child.
        if (!linkChild(internal, prop, own.value, undefined, own)) {
          internal.detach(prop);
        }
      } else {
        internal.ownAccessors = true;
        internal.detach(prop);
      }
      // A length defined on an array removes the elements past it, as a write.
      if (prop === 'length' && Array.isArray(_target)) {
        detachTruncatedChildren(internal, _target.length);
        internal.keysVersion++;
      }
      if (!before || before.enumerable !== own.enumerable) {
        internal.keysVersion++;
      }
      // A getter that read the accessor this replaces would not see it change.
      if (before && !('value' in before)) internal.computedCache.clear();
      if (
        !before ||
        isData !== 'value' in before ||
        !Object.is(rawOf(before.value), rawOf(own.value)) ||
        before.get !== own.get ||
        before.enumerable !== own.enumerable
      ) {
        notifyMutation(internal);
      }
      return true;
    },

    // `key in this` and the keys of `this` are recorded for a getter of this
    // node; otherwise both answer what the raw object answers.
    has(_target, prop) {
      if (trackerStack.length) recordIn(internal, prop);
      return prop in _target;
    },

    ownKeys(_target) {
      if (trackerStack.length) {
        recordDep(internal, KEYS, internal.keysVersion, -1);
      }
      return Reflect.ownKeys(_target);
    },

    deleteProperty(_target, prop) {
      if (trackerStack.length) refuseGetterWrite(internal, prop);
      // Deleting a key that is not there removes nothing: no change.
      if (!hasOwn.call(_target, prop)) return true;
      internal.resumeIfDetached();
      const wasAccessor = !(
        'value' in (Object.getOwnPropertyDescriptor(_target, prop) as object)
      );
      const deleted = Reflect.deleteProperty(_target, prop);
      if (deleted) {
        // A getter that read the accessor would not see it go.
        if (wasAccessor) internal.computedCache.clear();
        internal.keysVersion++;
        internal.detach(prop);
        notifyMutation(internal);
      }
      return deleted;
    },
  });

  const internal = new StoreInternal(target, proxy);
  internalsMap.set(proxy, internal);
  targetNodes.set(target, internal);
  // Index each raw object once. A work list also permits deep input graphs
  // and cycles without invoking getters or recursing during construction.
  if (pending) {
    pending.push(internal);
  } else {
    const nodes = [internal];
    for (const owner of nodes) {
      for (const key of Reflect.ownKeys(owner.target)) {
        const desc = Object.getOwnPropertyDescriptor(owner.target, key);
        // A Proxy can list a key it does not describe.
        if (!desc) continue;
        if ('value' in desc) {
          if (!desc.writable) owner.lockedKeys = true;
          linkChild(owner, key, desc.value, nodes, desc);
        } else owner.ownAccessors = true;
      }
    }
  }
  return internal;
}

// ── Public API ────────────────────────────────────────────────────────────────

/**
 * Wraps a class instance in a reactive proxy.
 *
 * - Mutations (property writes, array push/splice, etc.) are intercepted and
 *   batched into a single notification per microtask.
 * - Class getters are automatically memoized — they only recompute when a
 *   dependency they read changes.
 * - Methods are automatically bound so `this` mutations go through the proxy.
 *
 * @param instance - A class instance (or plain object) to make reactive.
 * @returns The same object wrapped in a reactive Proxy.
 *
 * @example
 * ```ts
 * const myStore = createClassyStore(new MyClass());
 * ```
 */
export function createClassyStore<T extends object>(instance: T): T {
  const node = createNode(instance);
  node.isStoreRoot = true;
  return node.proxy as T;
}

/**
 * A base class whose constructor returns the store, so a class that extends it
 * is a store from its first line: field initialisers, the constructor body,
 * arrow-function fields, methods bound in the constructor and whatever the
 * constructor starts all see the store as `this`. An arrow-function field is a
 * function in a field, so it is a method when read through the store. Such a
 * class is reactive wherever it is placed, with no marker.
 *
 * @example
 * ```ts
 * class Todos extends ClassyStore {
 *   items: string[] = [];
 *   add = (text: string) => {
 *     this.items.push(text);
 *   };
 * }
 * const todos = new Todos(); // already a store
 * ```
 */
// A function, not a class: a class constructor that returns a value is what
// the lint rule `noConstructorReturn` forbids, and this one has to.
export const ClassyStore = function (this: object) {
  return createClassyStore(this);
} as unknown as new () => object;

/**
 * Subscribe to changes in a store, or in the subtree under one of its nested
 * proxies. By default, the callback fires once per batched mutation turn
 * (coalesced via `queueMicrotask`). Pass `{sync: true}` to be notified in the
 * same call stack: after each direct write, and once after each store method,
 * setter call or array operation. A write made inside a subscriber is delivered
 * in a round after the one that is running; delivery stops after 100 rounds and
 * reports `delivery-loop`. A subscriber's error, and the rejection of an
 * `async` one, is logged with `console.error`; the code that wrote is not told.
 *
 * @param proxy - A reactive proxy created by `createClassyStore()`, or a nested proxy read from one.
 * @param callback - Invoked when that proxy's subtree changes.
 * @param options - Controls subscriber notification timing.
 * @returns An unsubscribe function. Call it to stop receiving notifications.
 */
export function subscribe(
  proxy: object,
  callback: () => void,
  options?: SubscribeOptions,
): () => void {
  const internal = getInternal(proxy);
  const listeners = options?.sync
    ? internal.syncListeners
    : internal.batchedListeners;
  // The state this subscription was last called for, or was created in.
  let seen = internal.version;
  let removed = false;
  // One entry per call: registering a callback twice gives two subscriptions.
  const listener = () => {
    // Removed since the round began, or already called for this state.
    if (removed || seen === internal.version) return;
    seen = internal.version;
    const result: unknown = callback();
    // An `async` callback fails by rejecting: report it as a throw is.
    if (result instanceof Promise) result.catch(report);
  };
  listeners.add(listener);
  return () => {
    removed = true;
    listeners.delete(listener);
    internal.suspendIfDetached();
  };
}

/**
 * @internal Returns the current version number of a store proxy.
 *
 * Versions are monotonically increasing and bump on any mutation in the
 * store's subtree (child mutations propagate up to the root). Useful for
 * debugging, custom cache invalidation, or testing whether a store has changed.
 */
export function getVersion(proxy: object): number {
  return getInternal(proxy).version;
}
