import {
  batch,
  codedMessage,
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

/**
 * Restore proxyable snapshot data as mutable objects, preserving prototypes.
 * With `untrusted`, an own `__proto__` key is dropped at every depth: data
 * read from storage must not carry one back into the store.
 */
export function cloneSnapshotValue(
  value: unknown,
  clones: WeakMap<object, object>,
  untrusted?: boolean,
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
    if (untrusted && key === '__proto__') continue;
    // An own key of a snapshot, or of data parsed from storage, always has a
    // descriptor.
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
      value: cloneSnapshotValue(descriptor.value, clones, untrusted),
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
 * The live object that a value of `state` is restored into in place, or
 * `undefined` when the value is to be copied. `current` is what the store
 * holds at the same key or index. A recorded value puts back the object its
 * snapshot was taken from, wherever that now sits (decision 30). A value from
 * outside goes into `current` while both are containers of the same kind: a
 * plain object into a live object, an array into a live array (R2). Either is
 * checked first, and one that would refuse the restore is copied instead. An
 * object entered already in this restore, through a cycle or a second
 * reference, comes back as it is.
 */
function restoreInPlace(
  state: unknown,
  current: unknown,
  clones: WeakMap<object, object>,
  fromOutside: boolean,
): object | undefined {
  // A store proxy is the one value `unwrap` changes. `snapshotNode` answers
  // `undefined` for a value that is not an object.
  const live = fromOutside
    ? ((current !== unwrap(current) &&
        (Array.isArray(state)
          ? Array.isArray(current)
          : isPlainObject(state) && !Array.isArray(current)) &&
        current) as object | false)
    : snapshotNode(state as object)?.proxy;
  // A state met before in this restore: the copy path finds it in the map.
  if (!live || clones.has(state as object)) return undefined;
  // Entered already, or unchanged since it was recorded: nothing to write.
  if (clones.has(live) || snapshot(live) === state) return live;
  if (!canRestoreInPlace(live, state as object, fromOutside, false)) return;
  restoreInto(live, state as object, clones, fromOutside, false);
  return live;
}

/**
 * A value of `state` as it goes back into the store: restored in place, or
 * else a mutable copy. A copy of a state from outside has no own `__proto__`
 * key at any depth.
 */
function restoreValue(
  state: unknown,
  current: unknown,
  clones: WeakMap<object, object>,
  fromOutside: boolean,
): unknown {
  return (
    restoreInPlace(state, current, clones, fromOutside) ??
    cloneSnapshotValue(state, clones, fromOutside)
  );
}

/** Write into `live` what differs from `state`, entering `live` once. */
function restoreInto(
  live: object,
  state: object,
  clones: WeakMap<object, object>,
  fromOutside: boolean,
  addsNone: boolean,
): void {
  // A second visit of this state, or of `live`, in the same restore returns
  // `live`.
  clones.set(state, live).set(live, live);
  if (Array.isArray(state)) {
    const list = live as unknown[];
    for (let i = 0; i < state.length; i++) {
      const value = restoreValue(state[i], list[i], clones, fromOutside);
      if (!Object.is(list[i], value)) list[i] = value;
    }
    if (list.length !== state.length) list.length = state.length;
    return;
  }
  const target = live as Record<string, unknown>;
  const recorded = state as Record<string, unknown>;
  const current = snapshot(live) as Record<string, unknown>;
  // A field added after this state was taken did not exist in it.
  for (const key of Object.keys(current)) {
    if (!holds(recorded, key, fromOutside) && isDataKey(live, key, fromOutside))
      delete target[key];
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
    const value = restoreValue(recorded[key], target[key], clones, fromOutside);
    if (!has || !Object.is(target[key], value)) target[key] = value;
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
