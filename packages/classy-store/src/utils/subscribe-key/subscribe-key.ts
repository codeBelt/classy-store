import {getInternal, snapshot, subscribe, unwrap} from '../../storeRuntime';
import type {Snapshot, SubscribeOptions} from '../../types';
import {findGetterDescriptor} from '../internal/internal';

/**
 * Subscribe to changes on a single property of a store proxy.
 *
 * Compares the value a snapshot of the store holds under `key` with the
 * previous one via `Object.is()`, without taking a snapshot of the whole
 * store: it reads the live value, and snapshots the object under the key
 * alone. The callback fires only when the watched property actually changes.
 *
 * @param proxyStore - A reactive proxy created by `createClassyStore()`.
 * @param key - The property key to watch.
 * @param callback - Called with `(value, previousValue)` when the property changes.
 * @param options - Controls subscriber notification timing.
 * @returns An unsubscribe function.
 */
export function subscribeKey<
  T extends object,
  K extends keyof T & keyof Snapshot<T>,
>(
  proxyStore: T,
  key: K,
  callback: (value: Snapshot<T>[K], previousValue: Snapshot<T>[K]) => void,
  options?: SubscribeOptions,
): () => void {
  const raw = getInternal(proxyStore).target as T;

  /** What a snapshot of the whole store holds under `key` (decision 31). */
  const read = (): Snapshot<T>[K] => {
    // A getter computes on a snapshot what it computes there.
    if (findGetterDescriptor(raw, key as string | symbol))
      return snapshot(proxyStore)[key];
    // A primitive, and a function as it was written, are held as they are.
    const value = raw[key];
    if (typeof value !== 'object') return value as Snapshot<T>[K];
    // An object of the store is snapshotted alone; the snapshot cache gives
    // the object the whole snapshot holds. A value the store does not proxy,
    // such as a `Date`, a frozen object or `null`, is held by reference.
    const live = proxyStore[key] as object;
    return (unwrap(live) === live ? live : snapshot(live)) as Snapshot<T>[K];
  };
  let previousValue = read();

  return subscribe(
    proxyStore,
    () => {
      const currentValue = read();

      if (!Object.is(currentValue, previousValue)) {
        const prev = previousValue;
        previousValue = currentValue;
        callback(currentValue, prev);
      }
    },
    options,
  );
}
