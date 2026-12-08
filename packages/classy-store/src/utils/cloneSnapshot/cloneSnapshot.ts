import {
  batch,
  originalSnapshotAccessor,
  originalSnapshotPrototype,
  snapshot,
} from '../../storeRuntime';
import {canProxy, findPropertyDescriptor} from '../internal/internal';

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
  if (typeof value !== 'object' || value === null) return value;
  // Before the leaf check: a caller may map a value it does not copy, such as
  // the root of a class store that holds itself, to the object to put back.
  const cached = clones.get(value);
  if (cached) return cached;
  // Match snapshot leaf semantics: opaque values and functions pass through.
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
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor) continue;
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
 * one the store does not have. An accessor and a function are behaviour, not
 * state, so a restore never calls a setter and never touches a method.
 */
function isDataKey(store: object, key: string): boolean {
  const descriptor = findPropertyDescriptor(store, key);
  return (
    !descriptor ||
    ('value' in descriptor && typeof descriptor.value !== 'function')
  );
}

/**
 * Make the data fields of `store` match `state`, in one transaction, without
 * calling an accessor or touching a method. Undo, redo and a DevTools jump
 * share it (decisions 27 and 30). A data field missing from `state` is
 * deleted, a field that still holds the same snapshot is left alone, and every
 * other field is written with a mutable copy of the recorded value.
 *
 * @param store - The store proxy to restore.
 * @param state - A snapshot the library recorded, or a state from outside it.
 * @param fromOutside - `state` came from outside the library, such as JSON
 *   the extension sent: it adds no field that the store does not have now.
 */
export function restoreState(
  store: object,
  state: object,
  fromOutside: boolean,
): void {
  const live = store as Record<string, unknown>;
  const recorded = state as Record<string, unknown>;
  const current = snapshot(store) as Record<string, unknown>;
  const clones = new WeakMap<object, object>();
  // A field that holds the store itself is restored as the store, not as a
  // copy of it (decision 44).
  clones.set(recorded, store);
  batch(() => {
    // A field added after this state was taken did not exist in it.
    for (const key of Object.keys(current)) {
      if (!Object.hasOwn(recorded, key) && isDataKey(store, key))
        delete live[key];
    }
    for (const key of Object.keys(recorded)) {
      const has = Object.hasOwn(current, key);
      if ((fromOutside && !has) || !isDataKey(store, key)) continue;
      // An untouched branch still has this exact snapshot. Leaving it alone
      // keeps its identity, so selectors reading it stay quiet.
      if (has && Object.is(current[key], recorded[key])) continue;
      live[key] = cloneSnapshotValue(recorded[key], clones);
    }
  });
}
