import {
  computed,
  DestroyRef,
  type Injector,
  inject,
  type Signal,
  signal,
  untracked,
} from '@angular/core';
import {
  codedMessage,
  getInternal,
  snapshot,
  subscribe,
} from '../../storeRuntime';
import type {Snapshot} from '../../types';

/**
 * The `DestroyRef` of `injector`, or of the current injection context; none
 * when there is no context or it is destroyed. Angular's own error names the
 * caller only in its development mode, so the adapter throws its own.
 */
function findDestroyRef(injector?: Injector): DestroyRef | undefined {
  try {
    return injector ? injector.get(DestroyRef) : inject(DestroyRef);
  } catch {
    return undefined;
  }
}

/**
 * Read immutable snapshots as a readonly signal inside an Angular injection
 * context, such as a component field initializer or constructor, or anywhere
 * with `{injector}`. A store write marks the signal as changed at once, and the
 * snapshot is taken at the next read; Angular schedules rendering as usual. The
 * `DestroyRef` of the context or the injector owns subscription cleanup.
 */
export function injectClassyStore<T extends object>(
  proxyStore: T,
  options?: {injector?: Injector},
): Signal<Snapshot<T>> {
  getInternal(proxyStore);
  const destroyRef = findDestroyRef(options?.injector);
  if (!destroyRef || destroyRef.destroyed) {
    throw new Error(codedMessage('angular-no-context', 'injectClassyStore()'));
  }

  let value = snapshot(proxyStore);
  let stale = false;
  const read = () => {
    if (stale) {
      stale = false;
      value = snapshot(proxyStore);
    }
    return value;
  };
  const version = signal(0);
  const unsubscribe = subscribe(
    proxyStore,
    () => {
      // An earlier destroy callback may write while this listener is still
      // subscribed; the core calls no listener removed during a notification.
      if (!destroyRef.destroyed) {
        stale = true;
        // A store write made while a computed runs must not throw here.
        untracked(() => version.update((count) => count + 1));
      }
    },
    {sync: true},
  );

  destroyRef.onDestroy(() => {
    // Keep the last delivered value for a read after destroy.
    read();
    unsubscribe();
  });

  return computed(() => {
    version();
    return read();
  });
}
