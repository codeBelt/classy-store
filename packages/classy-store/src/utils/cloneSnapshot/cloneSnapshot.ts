import {
  originalSnapshotAccessor,
  originalSnapshotPrototype,
} from '../../storeRuntime';
import {canProxy} from '../internal/internal';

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
