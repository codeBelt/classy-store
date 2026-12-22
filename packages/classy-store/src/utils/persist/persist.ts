import {
  batch,
  codedMessage,
  getVersion,
  snapshot,
  subscribe,
} from '../../storeRuntime';
import {put, restoreValue, undoWrites} from '../cloneSnapshot/cloneSnapshot';
import {
  findGetterDescriptor,
  findPropertyDescriptor,
  isPlainObject,
} from '../internal/internal';
import {createUtilityStatus} from '../utilityStatus/utilityStatus';

import type {
  PersistHandle,
  PersistOperation,
  PersistOptions,
  PersistStatus,
  PropertyTransform,
} from './persist.types';

// ── Storage envelope ─────────────────────────────────────────────────────────

/** Internal shape of the JSON stored in storage. */
type PersistEnvelope = {
  version: number;
  state: Record<string, unknown>;
  expiresAt?: number;
};

// ── Helpers ──────────────────────────────────────────────────────────────────

/** The error for an option `persist()` refuses: `facts` names it. */
const optionError = (facts: string) =>
  new TypeError(codedMessage('persist-option', facts));

/**
 * Build the normalized list of property keys and their optional transforms.
 * If `properties` is not provided, defaults to all own enumerable data properties
 * of the store (excluding getters and methods).
 */
function resolveProperties<T extends object>(
  proxyStore: T,
  properties?: Array<keyof T | PropertyTransform<T>>,
): Array<{key: string; transform?: PropertyTransform<T>}> {
  if (properties) {
    return properties.map((entry) => {
      const transform = typeof entry === 'object' ? entry : undefined;
      const key = transform ? transform.key : entry;
      // A transform needs both functions, and a key must name a data field.
      if (
        transform &&
        (typeof transform.serialize !== 'function' ||
          typeof transform.deserialize !== 'function')
      )
        throw optionError('properties');
      if (typeof key !== 'string') throw optionError('properties');
      const descriptor = findPropertyDescriptor(proxyStore, key);
      if (
        key === '__proto__' ||
        key === 'constructor' ||
        key === 'prototype' ||
        descriptor?.get ||
        descriptor?.set ||
        typeof (proxyStore as Record<string, unknown>)[key] === 'function'
      )
        throw optionError(key);
      return {key, transform};
    });
  }

  // Default: all own enumerable keys that are not getters or methods.
  const snap = snapshot(proxyStore) as Record<string, unknown>;
  const result: Array<{key: string}> = [];
  for (const key of Object.keys(snap)) {
    // Skip getters (they live on the prototype, but snapshot installs them).
    // We check the original store's target for getter descriptors.
    if (findGetterDescriptor(proxyStore, key)?.get) continue;
    // Skip functions (methods).
    const value = (proxyStore as Record<string, unknown>)[key];
    if (typeof value === 'function') continue;
    result.push({key});
  }
  return result;
}

/** A version, in the option and in a record, is a finite number of 0 or more. */
const isVersion = (value: unknown) =>
  Number.isFinite(value) && (value as number) >= 0;

// ── Main implementation ──────────────────────────────────────────────────────

/**
 * Persist store state to a storage adapter.
 *
 * Subscribes to store mutations and writes the selected properties to storage
 * (with optional per-property transforms, debouncing, and versioned envelopes).
 * On init (or manual rehydrate), reads from storage and applies the state back
 * to the store proxy.
 *
 * @param proxyStore - A reactive proxy created by `createClassyStore()`.
 * @param options - Persistence configuration.
 * @returns A handle with lifecycle controls (dispose, save, clear, rehydrate, hydrated).
 */
export function persist<T extends object>(
  proxyStore: T,
  options: PersistOptions<T>,
): PersistHandle {
  const {
    name,
    storage,
    properties: propertiesOption,
    debounce: debounceMs = 0,
    version = 0,
    migrate,
    merge = 'shallow',
    skipHydration = false,
    syncTabs = false,
    expireIn,
    clearOnExpire = false,
    onError,
  } = options;

  // Checked once, before anything is read or written. A native async migrate
  // is told by its tag, so a test runner's mock function is accepted.
  if (!isVersion(version)) throw optionError('version');
  if (
    (migrate as {[Symbol.toStringTag]?: unknown} | undefined)?.[
      Symbol.toStringTag
    ] === 'AsyncFunction'
  )
    throw optionError('migrate');

  /** Route a failure through `onError`, or to the console without one. */
  function reportError(error: unknown, operation: PersistOperation): void {
    if (disposed) return;
    lastError = Object.freeze({error, operation});
    status.update(readStatus());
    try {
      if (onError) onError(error, operation, handle);
      else
        console.error(
          codedMessage('persist-failed', `${operation} "${name}"`),
          error,
        );
    } catch (callbackError) {
      console.error(callbackError);
    }
  }

  // ── Mutable state shared by handle closures ─────────────────────────────

  let disposed = false;
  // With skipHydration, until the first rehydrate(): a storage event then
  // changes nothing, so nothing is restored or saved before it (R3).
  let waiting = skipHydration;
  let debounceTimer: ReturnType<typeof setTimeout> | undefined;
  let hydratedFlag = false;
  let expiredFlag = false;
  let hydrationRequest = 0;
  // Reads in flight, and whether a local edit asked to be saved meanwhile.
  let reading = 0;
  let saveAfterRead = false;
  let storageQueue: Promise<void> | undefined;
  let skipAutoSaveVersion: number | undefined;
  let clearedVersion: number | undefined;
  // The revision of the last store notification. A later one holds an edit
  // that has not been announced yet.
  let heardVersion = getVersion(proxyStore);
  // The report of a record this handle must not write over (newer, or not
  // migrated, merged or deserialized), boxed so that any thrown value counts.
  // While it is set, nothing is saved.
  let blocked: [unknown] | null = null;
  // Set by a read once the record holds data, so that a later throw blocks.
  let keepRecord: boolean | undefined;
  // Set by a read of a record of this version that has no expiresAt, when
  // expireIn is finite: the read saves it again, so that it can expire.
  let stamp: boolean | undefined;
  // Whether a read has settled: before that, a save could replace a record
  // nobody has looked at. A read that failed or was superseded does not count.
  let hasRead = false;
  // The state a read restores over. Until a read has settled it is the state
  // at the start of the first read, or at persist() with skipHydration, so an
  // edit made before then keeps its value.
  let baseline: Record<string, unknown> | undefined = skipHydration
    ? (snapshot(proxyStore) as Record<string, unknown>)
    : undefined;
  let lastError: PersistStatus['lastError'] = null;
  const readStatus = (): PersistStatus => ({
    isHydrated: hydratedFlag,
    isExpired: expiredFlag,
    isDisposed: disposed,
    lastError,
  });
  const status = createUtilityStatus<PersistStatus>(readStatus());

  function fail(error: unknown, operation: PersistOperation): never {
    reportError(error, operation);
    throw error;
  }

  function assertActive() {
    if (disposed) throw new Error(codedMessage('persist-disposed', name));
  }

  function succeeded() {
    if (disposed) return;
    lastError = null;
    status.update(readStatus());
  }

  // Hydration promise + resolver.
  let resolveHydrated!: () => void;
  const hydratedPromise = new Promise<void>((resolve) => {
    resolveHydrated = resolve;
  });

  const resolvedProps = resolveProperties(proxyStore, propertiesOption);
  // Build a map of key → transform for fast lookup during save/restore.
  const transformMap = new Map<string, PropertyTransform<T>>();
  for (const prop of resolvedProps) {
    if (prop.transform) {
      transformMap.set(prop.key, prop.transform);
    }
  }
  const propKeys = resolvedProps.map((p) => p.key);

  /** Keep this handle's writes/removals in order, even with an async adapter. */
  function enqueueStorageMutation(
    operation: () => void | Promise<void>,
    kind: 'write' | 'remove',
  ): Promise<void> {
    const execute = async () => {
      assertActive();
      try {
        await operation();
        succeeded();
      } catch (error) {
        fail(error, kind);
      }
    };
    // Start the first operation immediately for synchronous storage adapters.
    const pending = storageQueue ? storageQueue.then(execute) : execute();
    // A failed operation rejects its caller without blocking later queued work.
    const completion = pending
      .catch(() => {})
      .finally(() => {
        if (storageQueue === completion) storageQueue = undefined;
      });
    storageQueue = completion;
    return pending;
  }

  // ── Save logic ─────────────────────────────────────────────────────────

  /** Serialize the current store state into a JSON string (versioned envelope). */
  function serializeState(): string {
    const snap = snapshot(proxyStore) as Record<string, unknown>;
    const state: Record<string, unknown> = Object.create(null);

    for (const key of propKeys) {
      let value = snap[key];
      const transform = transformMap.get(key);
      if (transform) {
        // The transform and value are paired by the same resolved property key.
        value = transform.serialize(value as never);
      }
      state[key] = value;
    }

    const envelope: PersistEnvelope = {version, state};
    if (expireIn != null) {
      envelope.expiresAt = Date.now() + expireIn;
    }
    return JSON.stringify(envelope);
  }

  /** Write the current state to storage. */
  async function writeToStorage(): Promise<void> {
    hydrationRequest++;
    let json: string;
    try {
      // Capture now; a queued save must represent the state requested by its caller.
      json = serializeState();
    } catch (error) {
      fail(error, 'write');
    }
    await enqueueStorageMutation(() => storage.setItem(name, json), 'write');
  }

  /** Save in the background, unless a read has yet to deliver stored data. */
  function autoSave(): void {
    // Writing now would replace the stored record with defaults before the
    // read can restore it. Save the merged state once a read settles.
    if (reading || !hasRead) {
      saveAfterRead = true;
      return;
    }
    // The stored record is one this handle must not write over. The edit was
    // reported when the record was read, and is not reported again.
    if (blocked) return;
    // Background writes already report failures through status and onError.
    void writeToStorage().catch(() => {});
  }

  /** Cancel the debounced save that has not run yet, if there is one. */
  function cancelPendingSave(): void {
    clearTimeout(debounceTimer);
    debounceTimer = undefined;
  }

  /** Write a debounced save that is still waiting, as the page is hidden. */
  function flushPendingSave(): void {
    if (debounceTimer === undefined) return;
    cancelPendingSave();
    autoSave();
  }

  /** Write after the configured debounce (or immediately if it is 0). */
  function queueAutoSave(): void {
    if (debounceMs <= 0) {
      autoSave();
      return;
    }
    cancelPendingSave();
    debounceTimer = setTimeout(() => {
      debounceTimer = undefined;
      autoSave();
    }, debounceMs);
  }

  /** A revision the restore wrote, or that was current at clear(). */
  const isSkipped = (revision: number) =>
    revision === skipAutoSaveVersion || revision === clearedVersion;

  /** Schedule a save for a store notification. */
  function scheduleWrite(): void {
    // A disposed handle is no longer subscribed.
    heardVersion = getVersion(proxyStore);
    if (!isSkipped(heardVersion)) queueAutoSave();
  }

  // ── Restore logic ──────────────────────────────────────────────────────

  /**
   * Parse a raw JSON string from storage, apply migration and transforms,
   * and merge the result into the store proxy. Returns whether data expired.
   *
   * `baseline` is the state the stored data is restored over. A field that no
   * longer matches it was edited locally in the meantime and keeps that edit.
   */
  function applyPersistedState(
    raw: string,
    baseline = snapshot(proxyStore) as Record<string, unknown>,
  ): boolean {
    keepRecord = false;
    stamp = false;
    const envelope = JSON.parse(raw) as PersistEnvelope;
    // A record that is not a record holds nothing a release could use.
    const invalid = (): never => {
      keepRecord = false;
      throw new Error(codedMessage('persist-invalid', name));
    };
    if (!isPlainObject(envelope) || !isPlainObject(envelope.state)) invalid();

    // Expiry comes first, whatever the version. JSON stores an `expireIn` of
    // Infinity as null; a record from before `expireIn` has none.
    const {expiresAt} = envelope;
    if (expiresAt != null && typeof expiresAt !== 'number') invalid();
    if (typeof expiresAt === 'number' && Date.now() >= expiresAt) {
      expiredFlag = true;
      return true;
    }

    let {state} = envelope;

    // A record with no version counts as version 0.
    const storedVersion =
      envelope.version === undefined ? 0 : (envelope.version as unknown);
    if (!isVersion(storedVersion)) invalid();
    // From here on the record holds data: a failure keeps it, and blocks.
    keepRecord = true;
    // A newer build wrote it; this one cannot read it and must not replace it.
    if ((storedVersion as number) > version)
      throw new Error(codedMessage('persist-newer', name));
    if ((storedVersion as number) < version) {
      // A version raised with no migrate drops older records, in silence.
      if (!migrate) return false;
      state = plain(migrate(state, storedVersion as number));
      // A migrated record is not written back: the first save writes it.
    } else stamp = expiresAt == null && Number.isFinite(expireIn);

    const startVersion = getVersion(proxyStore);
    // An edit made earlier in this tick is still to be announced. The restore
    // must not pass for it, so the notification to come saves both.
    const isAnnounced =
      startVersion === heardVersion || isSkipped(startVersion);
    const current = snapshot(proxyStore) as Record<string, unknown>;

    // Per-property deserialize transforms.
    for (const key of Object.keys(state)) {
      const transform = transformMap.get(key);
      if (transform) {
        state[key] = transform.deserialize(state[key]);
      }
    }

    // A shallow restore writes only stored fields. Omitted defaults keep their
    // live identity, including edits made while other fields are restored.
    const merged =
      typeof merge === 'function'
        ? plain(
            merge(
              state,
              Object.fromEntries(propKeys.map((key) => [key, current[key]])),
            ),
          )
        : state;
    // A field edited since the baseline keeps its edit. Snapshot identity
    // catches nested edits as well as top-level replacements, and edits made
    // by `migrate`, a transform or `merge`.
    const live = snapshot(proxyStore) as Record<string, unknown>;
    const keys = propKeys.filter(
      (key) =>
        Object.hasOwn(merged, key) &&
        Object.hasOwn(live, key) === Object.hasOwn(baseline, key) &&
        Object.is(live[key], baseline[key]),
    );
    const target = proxyStore as Record<string, unknown>;
    const before = getVersion(proxyStore);
    // What each write replaced, so that a restore that fails is taken back.
    const log: unknown[] = [];
    // One transaction: a synchronous subscriber hears the restore once.
    batch(() => {
      try {
        // Data is written as a new object. A nested store, and an object
        // something subscribes to, is restored in place (decision 49).
        const clones = new WeakMap<object, object>();
        for (const key of keys)
          put(
            target,
            key,
            restoreValue(merged[key], target[key], clones, true, log),
            log,
          );
        // A record the store holds and cannot snapshot would break every
        // read and every save, so it is checked here, inside the restore.
        snapshot(proxyStore);
        // The restore's own writes are not saved again; an edit made by
        // `migrate`, a transform or `merge` is.
        if (isAnnounced)
          skipAutoSaveVersion = getVersion(proxyStore) - before + startVersion;
      } catch {
        // No release can restore this record: every key gets back what it
        // held, an object restored in place included.
        undoWrites(log);
        if (isAnnounced) skipAutoSaveVersion = getVersion(proxyStore);
        invalid();
      }
    });
    return false;
  }

  /**
   * The result of `migrate` or `merge`, refused unless it is a plain object.
   * A thenable gets a handler, so its rejection is not left unhandled.
   */
  function plain(value: Record<string, unknown>): Record<string, unknown> {
    const thenable = typeof value?.then === 'function';
    if (thenable)
      (value as unknown as PromiseLike<unknown>).then(undefined, () => {});
    if (thenable || !isPlainObject(value))
      throw new Error(codedMessage('persist-not-plain', name));
    return value;
  }

  /** Read from storage and apply to the store. */
  async function hydrateFromStorage(): Promise<void> {
    const request = ++hydrationRequest;
    const isCurrent = () => !disposed && request === hydrationRequest;
    reading++;
    try {
      let raw: string | null | PromiseLike<string | null>;
      let restoreOver: Record<string, unknown>;
      try {
        // Stored fields are restored over the state at the start of this
        // read, or of the first one until a read has settled. A field edited
        // after that point keeps its newer local value; every other field is
        // restored. A store that cannot be snapshotted here fails the read
        // (R5).
        if (hasRead || !baseline)
          baseline = snapshot(proxyStore) as Record<string, unknown>;
        restoreOver = baseline;
        // A read requested after save()/clear() observes those operations' results.
        if (storageQueue) await storageQueue;
        if (!isCurrent()) return;
        // Only a storage that returns a promise is awaited: a synchronous one
        // is restored before persist() returns, so the first render has it.
        raw = storage.getItem(name);
        if (typeof (raw as PromiseLike<unknown> | null)?.then === 'function')
          raw = await raw;
      } catch (error) {
        if (isCurrent()) fail(error, 'read');
        return;
      }
      // Cleanup or a newer request can supersede an in-flight read. Obsolete
      // data must not replace current state or clear newer stored data.
      if (!isCurrent()) return;
      hasRead = true;
      if (raw !== null) {
        // A debounced local write may be pending from a mutation issued
        // before the data arrived. Fold it into the save that follows the
        // read, which queueAutoSave() arms again, cancelling this timer.
        if (debounceTimer !== undefined) saveAfterRead = true;
        let expired: boolean;
        try {
          expired = applyPersistedState(raw as string, restoreOver);
        } catch (error) {
          // Set before the report, so that a clear() in onError unblocks.
          blocked = keepRecord ? [error] : null;
          fail(error, 'parse');
        }
        blocked = null;
        // The one write at load, through the ordinary save and its debounce.
        if (stamp) saveAfterRead = true;
        if (expired && clearOnExpire) {
          const removal = enqueueStorageMutation(
            () => storage.removeItem(name),
            'remove',
          );
          status.update(readStatus());
          await removal;
        } else {
          succeeded();
        }
      } else {
        blocked = null;
        succeeded();
      }
    } finally {
      // Settled whatever happened, a store that cannot be snapshotted included.
      hydratedFlag = true;
      resolveHydrated();
      status.update(readStatus());
      reading--;
      // Local edits made during the read are saved together with what it restored.
      if (!reading && saveAfterRead) {
        saveAfterRead = false;
        if (!disposed) queueAutoSave();
      }
    }
  }

  // ── Cross-tab sync ─────────────────────────────────────────────────────

  /** Handler for `window.storage` events. */
  function onStorageEvent(event: StorageEvent): void {
    if (disposed || waiting) return;
    // An event without a key is another tab's `clear()` of the whole area. It
    // is about this record only when this handle writes to that area itself.
    if (event.key === null ? event.storageArea !== storage : event.key !== name)
      return;
    // An event from another area is about another record, when the areas can
    // be compared. An event without an area can only come from a script.
    if (
      event.storageArea &&
      event.storageArea !== storage &&
      typeof Storage !== 'undefined' &&
      storage instanceof Storage
    )
      return;
    // The record was removed: there is nothing left to write over.
    if (event.newValue === null) {
      blocked = null;
      return;
    }
    // Delivery is asynchronous: another tab or a local save may have already
    // replaced this event's value. Do not roll the UI back to an obsolete value.
    if (event.storageArea && event.storageArea.getItem(name) !== event.newValue)
      return;
    hydrationRequest++;
    // A pending local debounced write would otherwise overwrite the remote
    // state once its timer fires.
    cancelPendingSave();
    // Suppress writes triggered by mutations from this apply, otherwise
    // tabs ping-pong storage events forever.
    hasRead = true;
    try {
      const expired = applyPersistedState(event.newValue);
      blocked = null;
      if (expired && clearOnExpire) {
        void enqueueStorageMutation(
          () => storage.removeItem(name),
          'remove',
        ).catch(() => {});
        status.update(readStatus());
      } else {
        succeeded();
      }
    } catch (error) {
      blocked = keepRecord ? [error] : null;
      reportError(error, 'parse');
    }
  }

  // ── Initialize ─────────────────────────────────────────────────────────

  if (syncTabs) {
    globalThis.addEventListener('storage', onStorageEvent);
  }
  // A page that is closing gets no later turn for a debounced save. React
  // Native and servers have no such event.
  if (debounceMs > 0)
    globalThis.addEventListener?.('pagehide', flushPendingSave);

  // Subscribe to store mutations.
  const unsubscribeFromStore = subscribe(proxyStore, scheduleWrite);

  // ── Build handle ───────────────────────────────────────────────────────

  function dispose() {
    if (disposed) return;
    disposed = true;
    cancelPendingSave();
    unsubscribeFromStore();
    if (syncTabs) globalThis.removeEventListener('storage', onStorageEvent);
    if (debounceMs > 0)
      globalThis.removeEventListener?.('pagehide', flushPendingSave);
    status.dispose(readStatus());
  }

  const handle: PersistHandle = {
    ...status.source,
    get isHydrated() {
      return hydratedFlag;
    },

    get isExpired() {
      return expiredFlag;
    },

    hydrated: hydratedPromise,

    dispose,

    async save() {
      assertActive();
      // Nothing is written before a read, or over a record that must be kept.
      if (!hasRead || blocked)
        fail(
          blocked
            ? blocked[0]
            : new Error(codedMessage('persist-unread', name)),
          'write',
        );
      // Cancel pending debounce and write immediately.
      saveAfterRead = false;
      cancelPendingSave();
      await writeToStorage();
    },

    async clear() {
      assertActive();
      hydrationRequest++;
      saveAfterRead = false;
      clearedVersion = getVersion(proxyStore);
      // Storage is empty from here on, so this handle may write again.
      hasRead = true;
      blocked = null;
      cancelPendingSave();
      await enqueueStorageMutation(() => storage.removeItem(name), 'remove');
    },

    async rehydrate() {
      assertActive();
      waiting = false;
      expiredFlag = false;
      status.update(readStatus());
      await hydrateFromStorage();
    },
  };

  // Read once the handle exists, so a report made during a synchronous first
  // read can already pass it on. Failures are reported through status and onError.
  if (!skipHydration) void hydrateFromStorage().catch(() => {});

  return handle;
}
