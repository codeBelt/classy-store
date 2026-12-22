import {
  batch,
  codedMessage,
  getInternal,
  originalSnapshotAccessor,
  originalSnapshotPrototype,
  snapshot,
  snapshotNode,
  unwrap,
} from '../../storeRuntime';
import {
  canProxy,
  findPropertyDescriptor,
  isPlainObject,
} from '../internal/internal';

/** Restore proxyable snapshot data as mutable objects, preserving prototypes. */
export function cloneSnapshotValue(
  value: unknown,
  clones: WeakMap<object, object>,
): unknown {
  // Before the leaf check: a caller may map a value it does not copy, such as
  // the root of a class store that holds itself, to the object to put back.
  // `WeakMap.get` answers `undefined` for a value that is not an object.
  const cached = clones.get(value as object);
  if (cached) return cached;
  // Match snapshot leaf semantics: primitives, opaque values and functions
  // pass through.
  if (!canProxy(value)) return value;

  const clone: object = Array.isArray(value)
    ? Object.setPrototypeOf(
        new Array(value.length),
        Object.getPrototypeOf(value),
      )
    : Object.create(originalSnapshotPrototype(Object.getPrototypeOf(value)));
  clones.set(value, clone);

  for (const key of Reflect.ownKeys(value)) {
    if (Array.isArray(value) && key === 'length') continue;
    // An own key of a snapshot always has a descriptor.
    const descriptor = Object.getOwnPropertyDescriptor(
      value,
      key,
    ) as PropertyDescriptor;
    if (!('value' in descriptor)) {
      Object.defineProperty(clone, key, {
        ...(originalSnapshotAccessor(descriptor.get) ?? descriptor),
        configurable: true,
      });
      continue;
    }
    Object.defineProperty(clone, key, {
      value: cloneSnapshotValue(descriptor.value, clones),
      enumerable: descriptor.enumerable,
      configurable: true,
      writable: true,
    });
  }

  return clone;
}

/**
 * Whether `key` of the store is state the restore writes: a data property, or
 * one the store does not have. An accessor is behaviour, so a restore never
 * calls a setter. A function is state only in a state the library recorded,
 * which holds each function as it was written (decision 29): a state from
 * outside carries none, so it never writes or deletes a function field. A
 * method of the prototype is never an own key of a snapshot, so it is not
 * touched either.
 */
function isDataKey(store: object, key: string, fromOutside: boolean): boolean {
  const descriptor = findPropertyDescriptor(store, key);
  return (
    !descriptor ||
    ('value' in descriptor &&
      !(fromOutside && typeof descriptor.value === 'function'))
  );
}

/**
 * Whether `state` holds `key`. A state from outside never holds an own
 * `__proto__` key: it is dropped at every depth, in place as in a copy.
 */
const holds = (state: object, key: string, fromOutside: boolean): boolean =>
  Object.hasOwn(state, key) && !(fromOutside && key === '__proto__');

/**
 * Whether `live` takes every write that restoring `state` into it makes: no
 * key to add when it is not extensible, no read-only key that differs, and no
 * key that cannot be deleted. It counts the writes the restore makes, so a
 * key the restore skips is not counted.
 */
function canRestoreInPlace(
  live: object,
  state: object,
  fromOutside: boolean,
  addsNone: boolean,
): boolean {
  const refuses = (key: string | number, write: boolean): boolean => {
    const descriptor = Object.getOwnPropertyDescriptor(live, key);
    // Only a key the object has is ever deleted, so a missing key is a write.
    if (!descriptor) return !Object.isExtensible(live);
    return write ? descriptor.writable === false : !descriptor.configurable;
  };
  if (Array.isArray(state)) {
    const now = snapshot(live) as unknown[];
    // By index, not `Object.keys`: a long list costs no string per row, and
    // a descriptor only where an element differs.
    for (let i = 0; i < state.length; i++) {
      if (!(i < now.length && Object.is(now[i], state[i])) && refuses(i, true))
        return false;
    }
    for (let i = state.length; i < now.length; i++) {
      if (refuses(i, false)) return false;
    }
    return now.length === state.length || !refuses('length', true);
  }
  const current = snapshot(live) as Record<string, unknown>;
  const recorded = state as Record<string, unknown>;
  for (const key of Object.keys(current)) {
    if (
      !holds(recorded, key, fromOutside) &&
      isDataKey(live, key, fromOutside) &&
      refuses(key, false)
    )
      return false;
  }
  for (const key of Object.keys(recorded)) {
    const has = Object.hasOwn(current, key);
    if (
      (addsNone && !has) ||
      !holds(recorded, key, fromOutside) ||
      !isDataKey(live, key, fromOutside)
    )
      continue;
    if (!(has && Object.is(current[key], recorded[key])) && refuses(key, true))
      return false;
  }
  return true;
}

/**
 * Whether a state from outside is restored into `live` itself. It is when
 * data cannot stand for the object: an instance of a class, an object with a
 * function or an accessor of its own, or one that something subscribes to,
 * such as a component or a history. Plain data is replaced, because the object
 * may be held elsewhere: by another field, or as a constant with the defaults
 * (decision 49). A place in a list does not say which row it is, so a
 * subscription to a row does not count.
 */
function isKept(live: object, inList: boolean): boolean {
  const {syncListeners, batchedListeners} = getInternal(live);
  return (
    (!inList && syncListeners.size + batchedListeners.size > 0) ||
    (!Array.isArray(live) &&
      (!isPlainObject(live) ||
        dataKeys(live).length < Object.keys(snapshot(live)).length))
  );
}

/** The keys of `live` that a state from outside writes. */
const dataKeys = (live: object): string[] =>
  Object.keys(snapshot(live)).filter((key) => isDataKey(live, key, true));

/**
 * A container from outside as a new one, or `live`, the object the store holds
 * in its place, when that has the same data already.
 */
function copyOutside(
  state: object,
  live: object | undefined,
  clones: WeakMap<object, object>,
  log?: unknown[],
): object {
  const inList = Array.isArray(state);
  const from = state as Record<string, unknown>;
  const now = live as Record<string, unknown> | undefined;
  const copy: Record<string, unknown> = inList
    ? new Array(state.length)
    : Object.create(Object.getPrototypeOf(state));
  clones.set(state, copy);
  const keys = Object.keys(state).filter((key) => holds(state, key, true));
  // `length` tells two lists with holes apart; most objects have none.
  let same =
    now && dataKeys(now).length === keys.length && now.length === from.length;
  for (const key of keys) {
    const has = now && Object.hasOwn(now, key) && isDataKey(now, key, true);
    const held = has ? now[key] : undefined;
    const value = restoreValue(from[key], held, clones, true, log, inList);
    same &&= has && Object.is(value, held);
    // The raw object behind a store is that store, wherever it is put.
    copy[key] = unwrap(value);
  }
  if (!same) return copy;
  clones.set(state, live as object);
  return live as object;
}

/**
 * A value of `state` as it goes back into the store. `current` is what the
 * store holds at the same key or index.
 *
 * A recorded value puts back the object its snapshot was taken from, wherever
 * that now sits, restored in place (decision 30). A value from outside, such
 * as the result of a `merge` function, that is a store or an up-to-date
 * snapshot stands for that live object. Any other plain object or array from
 * outside, an older snapshot of one included, is data: it goes into `current`
 * only if that is an object to keep, and is a new object otherwise. Either way
 * the object is checked first, and one that would refuse the restore is
 * replaced.
 *
 * An object is entered once per restore. When a state from outside has other
 * data for it at a second place, that place gets the data as a new object.
 * Each write is noted in `log`, if there is one, so that `undoWrites` can take
 * the restore back.
 */
export function restoreValue(
  state: unknown,
  current: unknown,
  clones: WeakMap<object, object>,
  fromOutside: boolean,
  log?: unknown[],
  inList = false,
): unknown {
  // `WeakMap.get` and `snapshotNode` answer `undefined` for a value that is
  // not an object.
  const met = clones.get(state as object);
  if (met) return met;
  const isData = Array.isArray(state) || isPlainObject(state);
  const source = snapshotNode(state as object)?.proxy;
  if (source) {
    // Entered already, or unchanged since it was recorded: nothing to write.
    if (clones.has(source) || snapshot(source) === state) return source;
    // An instance of a class has no other form than itself.
    if (
      (!fromOutside || !isData) &&
      canRestoreInPlace(source, state as object, fromOutside, false)
    ) {
      restoreInto(source, state as object, clones, fromOutside, false, log);
      return source;
    }
  }
  if (!fromOutside || (source && !isData))
    return cloneSnapshotValue(state, clones);
  // A store proxy is the one value `unwrap` changes.
  if (!isData || state !== unwrap(state)) return state;
  const live =
    current !== unwrap(current) &&
    Array.isArray(state) === Array.isArray(current)
      ? (current as object)
      : undefined;
  if (
    live &&
    !clones.has(live) &&
    isKept(live, inList) &&
    canRestoreInPlace(live, state, true, false)
  ) {
    restoreInto(live, state, clones, true, false, log);
    return live;
  }
  return copyOutside(state, live, clones, log);
}

/**
 * Write `value` at `key` of `target`, or delete the key when `remove` is set,
 * noting in `log`, if there is one, what the key held: the target, the key,
 * whether it was an own key, and its value. A write that throws is not noted:
 * it changed nothing, and taking it back would be refused the same way.
 */
export function put(
  target: object,
  key: PropertyKey,
  value: unknown,
  log?: unknown[],
  remove?: boolean,
): void {
  const object = target as Record<PropertyKey, unknown>;
  const had = Object.hasOwn(object, key);
  const old = object[key];
  if (remove) delete object[key];
  else object[key] = value;
  log?.push(object, key, had, old);
}

/**
 * Undo the writes noted in `log`, the last one first, so that every key holds
 * again what it held before. No snapshot is taken, so a store left too deep to
 * snapshot is taken back too.
 */
export function undoWrites(log: unknown[]): void {
  for (let at = log.length - 4; at >= 0; at -= 4)
    put(
      log[at] as object,
      log[at + 1] as PropertyKey,
      log[at + 3],
      undefined,
      !log[at + 2],
    );
}

/** Write into `live` what differs from `state`, entering `live` once. */
function restoreInto(
  live: object,
  state: object,
  clones: WeakMap<object, object>,
  fromOutside: boolean,
  addsNone: boolean,
  log?: unknown[],
): void {
  // A second visit of this state, or of `live`, in the same restore returns
  // `live`.
  clones.set(state, live).set(live, live);
  if (Array.isArray(state)) {
    const list = live as unknown[];
    // Undone last: the length the list had, after every element is back.
    log?.push(list, 'length', true, list.length);
    for (let i = 0; i < state.length; i++) {
      const value = restoreValue(
        state[i],
        list[i],
        clones,
        fromOutside,
        log,
        true,
      );
      if (!Object.is(list[i], value)) put(list, i, value, log);
    }
    // The elements a shorter length removes.
    if (log)
      for (let i = state.length; i < list.length; i++)
        log.push(list, i, Object.hasOwn(list, i), list[i]);
    if (list.length !== state.length) list.length = state.length;
    return;
  }
  const target = live as Record<string, unknown>;
  const recorded = state as Record<string, unknown>;
  const current = snapshot(live) as Record<string, unknown>;
  // A field added after this state was taken did not exist in it.
  for (const key of Object.keys(current)) {
    if (!holds(recorded, key, fromOutside) && isDataKey(live, key, fromOutside))
      put(target, key, undefined, log, true);
  }
  for (const key of Object.keys(recorded)) {
    const has = Object.hasOwn(current, key);
    if (
      (addsNone && !has) ||
      !holds(recorded, key, fromOutside) ||
      !isDataKey(live, key, fromOutside)
    )
      continue;
    // An untouched branch still has this exact snapshot. Leaving it alone
    // keeps its identity, so selectors reading it stay quiet.
    if (has && Object.is(current[key], recorded[key])) continue;
    const value = restoreValue(
      recorded[key],
      target[key],
      clones,
      fromOutside,
      log,
    );
    if (!has || !Object.is(target[key], value)) put(target, key, value, log);
  }
}

/**
 * Make the data fields of `store` match `state`, in one transaction, without
 * calling an accessor or touching a method of the prototype. Undo, redo and
 * a DevTools jump share it (decisions 27 and 30). It goes down while both
 * sides are containers and writes only what differs: a data field missing
 * from `state` is deleted, a branch that still holds the same snapshot is left
 * alone, and the snapshot of an object that is still live puts that object
 * back, restored in place. A field that holds the recorded root is restored as
 * the store (decision 44).
 *
 * @param store - The store proxy to restore.
 * @param state - A snapshot the library recorded, or a state from outside it.
 * @param fromOutside - `state` came from outside the library, such as JSON
 *   the extension sent: it goes into the live containers at the same keys and
 *   indexes, and adds no field to the root that the store does not have now.
 * @throws TypeError `restore-locked` when the store would refuse one of the
 *   writes, before anything is written.
 */
export function restoreState(
  store: object,
  state: object,
  fromOutside: boolean,
): void {
  // The root cannot be replaced by a copy, so it refuses as a whole.
  if (!canRestoreInPlace(store, state, fromOutside, fromOutside))
    throw new TypeError(codedMessage('restore-locked'));
  const clones = new WeakMap<object, object>();
  batch(() => restoreInto(store, state, clones, fromOutside, fromOutside));
}
