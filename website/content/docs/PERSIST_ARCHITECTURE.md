---
title: "Persist Utility -- Architecture"
description: "Understand how persistence saves, restores, migrates, and synchronizes store data."
---

Internal design documentation for the `persist()` utility in `@codebelt/classy-store/utils`.

## Design Principles

1. **Standalone utility, not middleware.** `persist` uses `subscribe` and `snapshot`, plus an internal version helper for stale-read protection. No changes to core reactivity or React hooks are needed.

2. **Tree-shakeable.** `persist` lives in a separate entry point (`@codebelt/classy-store/utils`). Bundlers that support tree shaking can omit unused utility code; verify the output for your build configuration.

3. **Storage adapters.** `StorageAdapter` reads a string or `null`, writes a string, and removes a key. Reads, writes, and removals can return promises. A wrapper around a database can implement the contract by returning `Promise<string | null>` on read and `Promise<void>` on write or removal.

4. **Class-aware defaults.** Default property selection excludes getters and functions. An explicit `properties` list is checked when `persist()` is called: a getter, a setter or a method in it throws `[persist-option]`.

## How It Hooks Into the Existing Architecture

`persist` sits beside the existing three-layer architecture as an independent consumer:

```mermaid
flowchart LR
  subgraph existingCore ["Existing Core (unchanged)"]
    Mutation["store.prop = x"] --> Batch["queueMicrotask notify"]
    Batch --> Listeners["subscribe callbacks"]
  end

  subgraph persistLayer ["persist() utility"]
    Listeners --> Debounce["debounce timer"]
    Debounce --> Snap["snapshot(proxy)"]
    Snap --> Pick["pick properties"]
    Pick --> Serialize["per-property serialize"]
    Serialize --> Envelope["JSON.stringify envelope"]
    Envelope --> Queue["per-handle write/remove queue"]
    Queue --> Storage["storage.setItem()"]
  end

  subgraph hydration ["Hydration"]
    Read["storage.getItem()"] --> Parse["JSON.parse"]
    Event["storage event.newValue"] --> Parse
    Parse --> Migrate["version check + migrate"]
    Migrate --> Deserialize["per-property deserialize"]
    Deserialize --> Merge["merge strategy"]
    Merge --> Apply["proxy[key] = value"]
    Apply --> Mutation
  end
```

Assigning `proxy[key] = value` during hydration goes through the SET trap in `core.ts`. Core updates child ownership, advances the version, and notifies subscribers. Persistence reads that internal version to recognize superseded reads and suppress writes caused by its own restore.

## File Structure

```
src/
  index.ts                      # Existing barrel (unchanged)
  utils/
    index.ts                    # Barrel: persist, devtools, subscribeKey, withHistory
    persist/
      persist.ts                # Storage queue, hydration, and persistence logic
      persist.types.ts          # Public options, transforms, adapter, status, and handle
      persist*.test.ts          # Tests, one file per subject
package.json                    # "./utils" export entry
tsdown.config.ts                # 'src/utils/index.ts' in entry array
```

## Internal State

Each `persist()` call creates a closure with the following internal state:

| Variable              | Type                                   | Purpose                                                                       |
| --------------------- | -------------------------------------- | ----------------------------------------------------------------------------- |
| `disposed`            | `boolean`                              | Guards against writes after `dispose()`                                       |
| `debounceTimer`       | `Timeout \| undefined`                 | Active debounce timer (cancelled on save/clear/dispose or accepted hydration) |
| `storageQueue`        | `Promise<void> \| undefined`           | Orders this handle's writes/removals and lets reads wait for prior operations |
| `hydrationRequest`    | `number`                               | Rejects read results superseded by newer requests or storage events           |
| `reading`             | `number`                               | Reads in flight; background saves wait while it is above zero                 |
| `saveAfterRead`       | `boolean`                              | A local edit asked to be saved during a read; written once the read settles   |
| `skipAutoSaveVersion` | `number \| undefined`                  | Skips a restored or already scheduled revision                                |
| `clearedVersion`      | `number \| undefined`                  | Suppresses a write of the revision that was current at the last clear         |
| `heardVersion`        | `number`                               | The revision last announced; a later one holds an edit still to be saved      |
| `hasRead`             | `boolean`                              | A read has settled, or `clear()` ran: until then nothing is saved             |
| `blocked`             | `[unknown] \| null`                    | The report of a record this handle must not write over                        |
| `keepRecord`          | `boolean`                              | Set by a read once the record holds data, so a later failure blocks           |
| `baseline`            | `Record<string, unknown> \| undefined` | The state a read restores over; the first read's until a read has settled     |
| `hydratedFlag`        | `boolean`                              | Synchronous hydration status                                                  |
| `expiredFlag`         | `boolean`                              | Set to `true` when hydration encounters expired data                          |
| `lastError`           | `PersistStatus['lastError']`           | Latest reported failure; cleared after a successful operation                 |
| `resolveHydrated`     | `() => void`                           | Resolves the `hydrated` promise                                               |
| `resolvedProps`       | `Array<{key, transform?}>`             | Normalized property list with optional transforms                             |
| `transformMap`        | `Map<string, PropertyTransform>`       | Fast lookup from key to transform                                             |
| `propKeys`            | `string[]`                             | Flat list of property keys to persist                                         |

Bookkeeping is per handle. Two handles that persist different fields of one store do not disturb each other: a restore compares and writes only the fields of its own handle, and a save they cause in each other writes the state both have restored. Separate handles writing the same storage key need application-level coordination.

## Save Flow

Triggered by `subscribe(proxy, callback)` firing after each batched mutation:

```
1. subscribe callback fires
2. if disposed or this revision was already saved, restored, or explicitly cleared → return
3. if debounce > 0:
     cancel existing timer
     schedule new timer → goto step 4 after delay (or at once on 'pagehide')
   else:
     goto step 4 immediately
   if a read is in flight, no read has settled yet, or the stored record is
   one this handle must not write over → return (the first two save after the read)
4. snapshot(proxy) → cached snapshot (with ordinary opaque-leaf semantics)
5. for each key in propKeys:
     read value from snapshot
     if transform exists → call transform.serialize(value)
     assign to state object
6. wrap in envelope: { version, state }
7. if expireIn is set → stamp expiresAt = Date.now() + expireIn
8. JSON.stringify(envelope)
9. enqueue storage.setItem(name, json) behind prior writes/removals
```

The serialized value is captured when requested. The first queued operation
starts immediately, so synchronous adapters keep their normal timing. Each
operation catches adapter errors and reports them through `onError`; a rejected
write does not prevent the next operation from starting. Cleanup skips operations
that have not started. This queue belongs to one handle, not the storage key globally.

### Property Resolution

On initialization, `resolveProperties()` determines which keys to persist:

- **If `properties` is provided:** each entry is either a string key or a `PropertyTransform` descriptor (key extracted, transform stored in `transformMap`).
- **If `properties` is omitted:** takes a snapshot of the store, iterates `Object.keys()`, and excludes:
  - **Getters:** detected via `findGetterDescriptor()` walking the prototype chain with `Object.getOwnPropertyDescriptor`.
  - **Methods:** detected via `typeof value === 'function'` on the proxy.

This resolution happens once at `persist()` call time, not on every save.

### Storage Envelope

Data is stored as a JSON string with a version wrapper:

```json
{
  "version": 1,
  "state": {
    "todos": [{"text": "Buy milk", "done": false}],
    "filter": "all"
  },
  "expiresAt": 1700000000000
}
```

The `version` field is always present (default `0`). The `state` field contains only the selected properties, post-serialization-transform. The `expiresAt` field is a Unix epoch timestamp (milliseconds) and is only present when `expireIn` is set. It is refreshed on every write. Envelopes without `expiresAt` are treated as "never expires".

## Restore Flow (Hydration)

Triggered in three scenarios:

1. **Auto-hydration on init** (unless `skipHydration: true`)
2. **Manual rehydrate** via `handle.rehydrate()`
3. **Cross-tab sync** via `window.storage` event

All three call the same `applyPersistedState(raw)` function:

Async reads first wait for prior writes/removals. They capture a request number
and a baseline snapshot of the store, and apply their result only if the request
is still current and the handle remains active. A newer read, an explicit
save/clear, or a storage event changes the request number. Obsolete results and
read errors are ignored.

A local edit does not make a read obsolete. When the result arrives, each pending
field is compared with the baseline snapshot: a field whose presence or snapshot
identity changed was edited locally, including by a nested edit, and keeps its
local value; the others are restored. While any read is in flight, background
saves are deferred (`saveAfterRead`), so an edit cannot replace the stored record
with defaults before the read restores it. When the last read settles, one save
writes the merged state. `save()` and `clear()` cancel that deferred save.

A restore writes the fields in one transaction (`batch()`), and takes a
snapshot inside it to check that the result can be snapshotted. Each write is
logged, those made inside a nested object included. If a write or that snapshot
throws, the log is undone from the end and the record is reported as
`persist-invalid`: it has nothing to keep. Synchronous subscribers hear the
restore once, after the whole record is in. The restore records the revision of
its own writes, and the batched save skips it; writes made by subscribers
afterwards advance the revision and are saved. When an edit made earlier in the
same tick has not been announced yet, nothing is skipped, and it is saved with
what was restored.

`restoreValue()` decides how a value gets in (decision 49):
plain data as a new object, and a class instance, an object with functions or
accessors of its own, or one that something subscribes to, in place.

```
1. JSON.parse(raw) → envelope
2. Check that envelope and envelope.state are plain objects, and that
   expiresAt is a number, null or missing
   if invalid → throw persist-invalid (nothing to keep)
3. if expiresAt is a number AND Date.now() >= expiresAt:
     set expiredFlag = true
     if clearOnExpire → storage.removeItem(name)
     return (skip hydration)
4. the stored version (0 when absent) must be a finite number >= 0, else persist-invalid
   from here on a failure keeps the record and stops this handle writing
   if it is above options.version → throw persist-newer
   if it is below options.version:
     if no migrate → return without applying (an old format is dropped)
     state = migrate(state, storedVersion); a thenable or a non-plain result → persist-not-plain
5. for each stored state key:
     if transform exists → state[key] = transform.deserialize(state[key])
6. For a custom merge, build currentState from the store's current snapshot (only propKeys)
7. Apply merge strategy:
     'shallow': apply the stored fields only
     custom function: merge(persistedState, currentState); a non-plain result → persist-not-plain
8. keys = propKeys present in mergedState and unchanged since the baseline
   in one batch(): proxy[key] = restoreValue(value, proxy[key]) for each key,
   then snapshot(proxy)
   on a throw: undo every logged write → persist-invalid
9. Initial/manual read completion marks hydratedFlag and resolves hydrated.
   Storage-event application alone does not mark hydration settled.
```

### Merge Strategies

| Strategy              | Behavior                                                                                                   |
| --------------------- | ---------------------------------------------------------------------------------------------------------- |
| `'shallow'` (default) | Assign only selected keys present in the stored state. Other live fields retain their values and identity. |
| Custom `fn`           | `fn(persisted, current)` -- full control. Enables deep merge or selective overrides.                       |

The public merge option accepts `shallow` or a function. Shallow merging gives each stored top-level property the stored data, nested values included; use a custom function to combine nested data.

### Error Handling

- **Corrupted JSON** in storage (`JSON.parse` throws): reported as `parse` through `onError` and status, with no state changes.
- **Invalid envelope** (an envelope or `state` that is not a plain object, a bad `version` or `expiresAt`): reported as `parse` with an `Error` carrying `persist-invalid`; the next save replaces it.
- **A newer record, or one that `migrate`, `merge` or a `deserialize` failed on**: reported as `parse` (`persist-newer`, `persist-not-plain`, or the thrown value). The handle does not write while it is there, until `clear()`, a `rehydrate()` that restores, finds none or finds nothing to keep, or such a record or its removal from another tab.
- **Reports** go to `onError(error, operation, handle)`, or, without it, to `console.error` with the code `persist-failed`. An error thrown by `onError` is logged with `console.error`.
- **Adapter read errors** during `storage.getItem()` are reported as `read` when the request is current. Exceptions during migration, deserialization, merge, or assignment are reported as `parse`. Initial hydration settles after reporting. Explicit `rehydrate()` rejects with the original error.
- **Serialization and storage writes** report `write` for failures in a property's serializer, `JSON.stringify`, or `storage.setItem()`. Storage removal failures report `remove`.

## Cross-Tab Sync

When `syncTabs: true` is set, the utility listens for the `window.storage` event:

```mermaid
sequenceDiagram
  participant TabA as Tab A
  participant LS as localStorage
  participant Event as window 'storage' event
  participant TabB as Tab B (this instance)

  TabA->>LS: setItem('my-store', newJSON)
  LS->>Event: StorageEvent { key: 'my-store', newValue: newJSON }
  Event->>TabB: onStorageEvent fires
  TabB->>TabB: if key !== name → ignore (a null key, clear(), counts when storageArea is this storage)
  TabB->>TabB: if storage is a Storage and not storageArea → ignore
  TabB->>TabB: if newValue is null → may write again, nothing to restore (cleared)
  TabB->>TabB: if storageArea now contains another value → ignore (obsolete)
  TabB->>TabB: applyPersistedState(newValue)
  Note over TabB: proxy[key] = value → SET trap → reactivity
```

Key properties of `window.storage`:

- For `localStorage`, fires in **other** same-origin tabs (not the tab that wrote). The hydration guard prevents echo writes and loops.
- Cross-tab delivery uses `localStorage`. `sessionStorage` events are limited to same-tab contexts sharing the area; async adapters do not emit these browser events.
- The event payload includes `key`, `oldValue`, `newValue`, and `storageArea`.

`syncTabs` defaults to `false`; enable it explicitly for localStorage-backed state.
The listener checks the key, the area when the handle's `storage` is a `Storage`, and the current value in the emitting area. A custom adapter cannot be compared with an area, so a same-key event from any area applies to it: give its record a key of its own.

## Cleanup

`handle.dispose()` performs these cleanup steps:

```
1. Set disposed = true (guards all future writes)
2. Cancel pending debounce timer (if any)
3. Call unsubscribe from store mutations (remove subscribe callback)
4. Remove the window 'storage' listener (if syncTabs was active) and the
   'pagehide' listener (if debounce is above 0)
5. Publish disposed status and clear status listeners
```

After `dispose()`:

- Store mutations no longer trigger writes to storage.
- Cross-tab changes to the storage key are ignored.
- `save()`, `clear()`, and `rehydrate()` reject without starting new work.
- Queued writes/removals that have not started are skipped. Already-issued adapter I/O can still finish.
- Pending read results/errors are ignored, and their promises settle when the reads finish.

## PersistHandle API

| Method/Property       | Behavior                                                                                                                      |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `dispose()`           | Idempotent cleanup: cancel debounce and listeners, publish disposed status, ignore pending reads and skip unstarted writes.   |
| `hydrated`            | Resolves when a hydration attempt settles, including failure or a superseded read. Inspect `lastError` for reported failures. |
| `isHydrated`          | Readonly getter; true after a hydration attempt settles.                                                                      |
| `isExpired`           | Readonly getter; true when hydration found expired data. Re-evaluated by `rehydrate()`.                                       |
| `save()`              | Cancel debounce, capture current state, and enqueue its write.                                                                |
| `clear()`             | Cancel pending auto-saves and enqueue removal after earlier writes.                                                           |
| `rehydrate()`         | Read after prior writes, apply if still current, and await expired-data removal when enabled.                                 |
| `getSnapshot()`       | Cached readonly `PersistStatus`: hydration, expiry, disposal, and latest error.                                               |
| `getServerSnapshot()` | Initial status for server rendering and hydration.                                                                            |
| `subscribe(listener)` | Synchronous status subscription; returns listener cleanup.                                                                    |

An active handle reports failures through `onError` and status. Explicit operations reject with the original failure. Automatic operations catch reported failures at their background entry points. The internal queue absorbs rejections so later writes still run. Calls on disposed handles reject. Explicit queued operations cancelled by disposal also reject before invoking the adapter.

## Dependency Graph

```mermaid
graph LR
  persist["utils/persist/persist.ts"] --> subscribe["core.ts: subscribe()"]
  persist --> snapshot["snapshot.ts: snapshot()"]
  persist --> findGetter["utils/internal/internal.ts: findGetterDescriptor()"]
  persist --> version["core.ts: internal getVersion()"]
  persist --> restore["cloneSnapshot.ts: restoreValue()"]
  persist --> status["createUtilityStatus()"]
  utilsIndex["utils/index.ts"] --> persist
```

`persist` has no React runtime dependency. Its public contracts live in `persist.types.ts` and are exported by `utils/index.ts`. Transform types use `Snapshot` from the public core `types.ts`. Runtime helpers include:

- `subscribe()` -- to listen for store mutations
- Internal `getVersion()` -- to reject stale reads and identify restored or cleared revisions
- `snapshot()` -- to read cached state for serialization
- `findGetterDescriptor()` -- to detect class getters during property resolution
- `createUtilityStatus()` -- to cache and publish utility status
- `restoreValue()`, `put()` and `undoWrites()` -- to write a restored value, and to take a failed restore back

## Performance Characteristics

| Operation           | Complexity                                | Notes                                                                       |
| ------------------- | ----------------------------------------- | --------------------------------------------------------------------------- |
| Property resolution | Depends on the initial snapshot and keys  | Default selection snapshots the store and checks each enumerable string key |
| Save                | Depends on state size and transforms      | Snapshot work + selected-field traversal + JSON serialization + adapter I/O |
| Debounce scheduling | O(1) per notification                     | Timer reset; serialization and write happen when it fires                   |
| Hydration           | Depends on payload and restored state     | Parse + user callbacks + building new objects + assignments, notifications  |
| Cross-tab sync      | Same state-application costs as hydration | Uses the event payload, with a current-value check                          |
| `save()`            | Same serialization costs as auto-save     | Captures immediately, then waits for queued adapter work                    |
| `dispose()`         | Depends on status listeners               | Cancels timer/subscriptions and publishes final status                      |

## Design Decisions

### Why a function, not a decorator or middleware?

Decorators require class modifications and don't compose well with the existing `createClassyStore()` wrapping. Middleware requires an interception layer that doesn't exist in the architecture (the proxy IS the middleware). A standalone function that takes a proxy and returns a handle is the simplest, most composable API.

### Why per-property transforms instead of global serialize/deserialize?

A per-property transform can handle one value, such as a `Date`, while other fields keep their ordinary JSON representation. The property key determines the serializer and deserializer types.

### Why exclude getters automatically?

Restoring the `todos` data gives `get remaining()` the inputs it needs to compute the current count. Naming a getter in `properties` throws `[persist-option]`.

### Why a hydrated Promise instead of lifecycle hooks?

`hydrated` resolves once a hydration attempt settles, even if that attempt fails. Inspect `lastError` for reported errors. It stays resolved during later reads; await `rehydrate()` when waiting for a specific read or rejecting on failure matters. React components can observe changes with `usePersistStatus(handle)`.

### Why debounce instead of throttle?

Debounce waits for a quiet period after the last mutation. Throttle writes at regular intervals. For persistence, debounce is more appropriate: it coalesces bursts of mutations (like typing) into a single write, while throttle would write mid-burst with potentially incomplete state. `save()` provides the escape hatch for "write right now" scenarios.

## Test coverage

| Group                   | What's covered                                                                                                                                           |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Basic round-trip        | Save/restore, versioned envelope, getter exclusion, method exclusion                                                                                     |
| Properties option       | Persist specific properties, restore only specified properties                                                                                           |
| Per-property transforms | Date round-trip, ReactiveMap round-trip                                                                                                                  |
| Debounce                | Coalescing, save bypass                                                                                                                                  |
| Version migration       | Migration call, version match skip                                                                                                                       |
| Merge strategies        | Shallow or custom function                                                                                                                               |
| skipHydration           | No auto-hydrate, manual rehydrate, promise resolution                                                                                                    |
| Dispose                 | Stop writes, cancel debounce                                                                                                                             |
| Save/clear/rehydrate    | Immediate write, remove data, in-memory preservation, re-read                                                                                            |
| Hydration state         | Promise instance, resolution timing                                                                                                                      |
| Async storage           | Async write, async hydrate                                                                                                                               |
| Cross-tab sync          | Correct key, wrong key, post-disposal, disabled                                                                                                          |
| expireIn / TTL          | Normal hydration, expired skip, clearOnExpire, default leave-in-storage, cross-tab reject, no-expiresAt envelope, TTL reset on write, rehydrate re-check |
| Edge cases              | Empty storage, corrupted JSON, invalid envelope, no-storage error, multiple persists                                                                     |
