import {createSignal, getOwner, isDisposed, onCleanup} from 'solid-js';
import {
  codedMessage,
  getInternal,
  snapshot,
  subscribe,
} from '../../storeRuntime';
import type {Snapshot} from '../../types';

/**
 * Read immutable snapshots inside a Solid 2 component or live reactive root.
 * Store notifications reach Solid synchronously, and the accessor takes the
 * snapshot at its next read; Solid schedules its own updates. The owner
 * disposes the subscription. Use Solid's flush() for imperative reads.
 */
export function useClassyStore<T extends object>(
  proxyStore: T,
): () => Snapshot<T> {
  getInternal(proxyStore);
  const owner = getOwner();
  if (!owner || isDisposed(owner)) {
    throw new Error(codedMessage('solid-no-owner', 'useClassyStore()'));
  }

  let value = snapshot(proxyStore);
  // The notifications delivered, and the one the value was taken for.
  let delivered = 0;
  let taken = 0;
  const take = (count: number) => {
    if (count !== taken) {
      taken = count;
      value = snapshot(proxyStore);
    }
  };
  const [version, setVersion] = createSignal(0, {ownedWrite: true});
  let active = true;

  const unsubscribe = subscribe(
    proxyStore,
    () => {
      // Another listener can dispose this owner during the same notification.
      if (active && !isDisposed(owner)) setVersion(++delivered);
    },
    {sync: true},
  );

  onCleanup(() => {
    // Keep the last delivered value for a read after disposal.
    take(delivered);
    active = false;
    unsubscribe();
  });

  return () => {
    // Solid shows the version as it shows any signal write: after flush().
    if (active) take(version());
    return value;
  };
}
