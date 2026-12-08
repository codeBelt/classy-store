import {
  subscribe as coreSubscribe,
  getInternal,
  snapshot,
} from '../../storeRuntime';
import type {Snapshot} from '../../types';

export interface ClassyReadable<T> {
  subscribe(run: (value: T) => void): () => void;
}

/**
 * Expose immutable snapshots as a Svelte readable store. Each subscription
 * receives the current snapshot immediately and subsequent mutations synchronously.
 * Svelte's `$store` syntax handles unsubscription on component destruction;
 * manual subscribers must call the returned unsubscribe function.
 */
export function toSvelteStore<T extends object>(
  proxyStore: T,
): ClassyReadable<Snapshot<T>> {
  // Validate up front so users get a clear error instead of an opaque trace.
  getInternal(proxyStore);

  return {
    subscribe(run: (value: Snapshot<T>) => void): () => void {
      // The core calls no subscriber removed during the same notification.
      const notify = () => run(snapshot(proxyStore));
      // Subscribe before the initial callback so its mutations are observed too.
      // Svelte requires synchronous delivery; ordinary core subscribers still batch.
      const unsubscribe = coreSubscribe(proxyStore, notify, {sync: true});

      try {
        notify();
      } catch (error) {
        unsubscribe();
        throw error;
      }

      return unsubscribe;
    },
  };
}
