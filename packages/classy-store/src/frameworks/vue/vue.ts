import {
  customRef,
  getCurrentInstance,
  getCurrentScope,
  inject,
  onScopeDispose,
  type Ref,
  ssrContextKey,
} from 'vue';
import {
  codedMessage,
  getInternal,
  snapshot,
  subscribe,
} from '../../storeRuntime';
import type {Snapshot} from '../../types';

/**
 * Read immutable snapshots from a read-only ref inside setup() or an active
 * effect scope. A store write marks the ref as changed at once, and the
 * snapshot is taken at the next read; Vue batches rendering normally. The
 * scope owns subscription cleanup. In a server render the ref subscribes to
 * nothing and reads the store at every read.
 */
export function useClassyStore<T extends object>(
  proxyStore: T,
): Readonly<Ref<Snapshot<T>>> {
  getInternal(proxyStore);
  if (!getCurrentScope()?.active) {
    throw new Error(codedMessage('vue-no-scope', 'useClassyStore()'));
  }

  // Inside renderToString a component sees the server context.
  const server = getCurrentInstance() && inject(ssrContextKey, null);
  let value = snapshot(proxyStore);
  // On the server every read is stale, as nothing marks a write.
  let stale: unknown = server;
  const read = () => {
    if (stale) {
      value = snapshot(proxyStore);
      stale = server;
    }
    return value;
  };

  return customRef((track, trigger) => {
    if (!server) {
      let active = true;
      const unsubscribe = subscribe(
        proxyStore,
        () => {
          // A prior subscriber may stop this scope during the same notification.
          if (active) {
            stale = true;
            trigger();
          }
        },
        {sync: true},
      );
      onScopeDispose(() => {
        // Keep the last delivered value for a read after the scope stopped.
        read();
        active = false;
        unsubscribe();
      });
    }
    return {
      get() {
        track();
        return read();
      },
      set() {
        throw new TypeError(codedMessage('vue-readonly'));
      },
    };
  });
}
