import {getVersion, snapshot, subscribe} from '../../storeRuntime';
import type {Snapshot} from '../../types';
import {restoreState} from '../cloneSnapshot/cloneSnapshot';
import {
  createUtilityStatus,
  type UtilityStatusSource,
} from '../utilityStatus/utilityStatus';

// ── Types ────────────────────────────────────────────────────────────────────

export type HistoryOptions = {
  /** Maximum number of history entries. Default: 100. */
  limit?: number;
};

export type HistoryStatus = {
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly isPaused: boolean;
  readonly isDisposed: boolean;
};

export type HistoryHandle = UtilityStatusSource<HistoryStatus> & {
  /** Restore the previous state. */
  undo: () => void;
  /** Restore the next state (after an undo). */
  redo: () => void;
  /** Whether there is a previous state to undo to. */
  readonly canUndo: boolean;
  /** Whether there is a next state to redo to. */
  readonly canRedo: boolean;
  /** Temporarily stop recording history entries. */
  pause: () => void;
  /** Resume recording history entries after a pause. */
  resume: () => void;
  /** Unsubscribe and clean up. */
  dispose: () => void;
};

// ── Implementation ───────────────────────────────────────────────────────────

/**
 * Add undo/redo capability to a store proxy via a snapshot stack.
 *
 * Captures a snapshot on each mutation and maintains a history array with a
 * pointer. `undo()` and `redo()` apply previous/next snapshots back to the
 * store proxy, skipping getters and methods.
 *
 * @param proxyStore - A reactive proxy created by `createClassyStore()`.
 * @param options - Optional configuration (e.g., history limit).
 * @returns A `HistoryHandle` with undo/redo controls and a dispose function.
 */
export function withHistory<T extends object>(
  proxyStore: T,
  options?: HistoryOptions,
): HistoryHandle {
  const limit = options?.limit ?? 100;

  // Snapshot stack and pointer
  const history: Snapshot<T>[] = [snapshot(proxyStore)];
  let pointer = 0;
  let paused = false;
  let disposed = false;
  const status = createUtilityStatus<HistoryStatus>({
    canUndo: false,
    canRedo: false,
    isPaused: false,
    isDisposed: false,
  });
  const readStatus = (): HistoryStatus => ({
    canUndo: pointer > 0,
    canRedo: pointer < history.length - 1,
    isPaused: paused,
    isDisposed: disposed,
  });

  // The store revision that the entry under the pointer describes.
  let recordedVersion = getVersion(proxyStore);

  /** Append the store's current state as the newest history entry. */
  function record(): void {
    // Drop any redo entries after the current pointer.
    history.length = pointer + 1;

    history.push(snapshot(proxyStore));
    pointer = history.length - 1;

    // Enforce limit by shifting from front
    if (history.length > limit) {
      history.shift();
      pointer = history.length - 1;
    }
    recordedVersion = getVersion(proxyStore);
  }

  /** Move to another entry without recording the move itself. */
  function restore(target: number): void {
    const previous = pointer;
    pointer = target;
    try {
      restoreState(proxyStore, history[target], false);
    } catch (error) {
      // A restore the store refuses writes nothing: the history stays put.
      pointer = previous;
      throw error;
    }
    // The restore is one transaction: its notification finds this revision
    // recorded, and an edit made after it in the same tick is recorded.
    recordedVersion = getVersion(proxyStore);
    status.update(readStatus());
  }

  // Subscribe to store mutations
  const unsubscribeFromStore = subscribe(proxyStore, () => {
    // dispose() unsubscribes, so a disposed handle hears nothing.
    if (paused) return;
    // undo() may already have recorded this revision ahead of the notification.
    if (getVersion(proxyStore) === recordedVersion) return;
    record();
    status.update(readStatus());
  });

  const handle: HistoryHandle = {
    ...status.source,
    undo() {
      if (disposed) return;
      // An edit made in this same tick has not been recorded yet. Record it
      // first, so that undo steps back over it and redo can return to it.
      if (!paused && getVersion(proxyStore) !== recordedVersion) record();
      if (pointer <= 0) return;
      restore(pointer - 1);
    },

    redo() {
      // dispose() empties the history, so a disposed handle has nothing to redo.
      if (pointer >= history.length - 1) return;
      restore(pointer + 1);
    },

    get canUndo() {
      return pointer > 0;
    },

    get canRedo() {
      return pointer < history.length - 1;
    },

    pause() {
      if (disposed || paused) return;
      // An edit made in this same tick came before the pause: record it.
      if (getVersion(proxyStore) !== recordedVersion) record();
      paused = true;
      status.update(readStatus());
    },

    resume() {
      if (disposed || !paused) return;
      paused = false;
      // What was edited while paused is no entry, announced already or not.
      recordedVersion = getVersion(proxyStore);
      status.update(readStatus());
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      unsubscribeFromStore();
      history.length = 0;
      pointer = 0;
      status.dispose(readStatus());
    },
  };

  return handle;
}
