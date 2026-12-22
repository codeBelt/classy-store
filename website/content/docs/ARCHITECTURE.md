---
title: "Classy Store \u2014 Architecture"
description: "Understand proxy tracking, immutable snapshots, computed getters, and framework bindings."
---

Internal design documentation for contributors and maintainers.

## Three-Layer Architecture

The library is organized into three distinct layers, each with a single responsibility:

```mermaid
flowchart TB
  subgraph userCode ["User Code"]
    ClassDef["class MyStore { fields, methods, getters }"]
  end

  subgraph layer1 ["Layer 1: Write Proxy (core.ts)"]
    storeFn["createClassyStore(instance)"]
    SetTrap["SET trap: forward write → bump version → notify subscribers"]
    GetTrap["GET trap: return value, bind methods, reuse nested proxies, memoize getters"]
    DeleteTrap["DELETE trap: same as SET; a missing key is silent"]
    Batch["queueMicrotask: coalesce synchronous mutations → 1 notification"]
    SyncNotify["sync listeners: notify once per transaction or direct write"]
    DeepProxy["Ownership graph: one node per reactive object"]
  end

  subgraph layer2 ["Layer 2: Snapshot (snapshot.ts)"]
    SnapshotFn["snapshot(proxy): freeze supported state copies"]
    StructuralShare["Structural sharing: unchanged refs reused across snapshots"]
    Freeze["Object.freeze: enforces immutability"]
    VersionCache["Version-stamped cache: skip rebuild if version unchanged"]
    GetterEval["Getters: memoized per-snapshot + cross-snapshot caching"]
  end

  subgraph layer3 ["Layer 3: React Hook (useClassyStore.ts)"]
    UseStore["useClassyStore(store, selector?)"]
    UseLocalStore["useLocalStore(factory)"]
    USES["useSyncExternalStore"]
    ProxyCompare["proxy-compare: track selectorless render reads"]
    IsChanged["isChanged(prev, next, affected): fine-grained diff"]
    SelectorMode["Selector mode: Object.is or custom isEqual"]
  end

  subgraph component ["React Component"]
    Render["Filter subscription-driven renders"]
  end

  ClassDef --> storeFn
  storeFn --> SetTrap
  storeFn --> GetTrap
  storeFn --> DeleteTrap
  SetTrap --> SyncNotify
  SetTrap --> Batch
  SyncNotify -->|adapter reads| SnapshotFn
  GetTrap --> DeepProxy
  SnapshotFn --> StructuralShare
  StructuralShare --> Freeze
  Freeze --> VersionCache
  VersionCache --> GetterEval
  UseStore --> USES
  USES --> VersionCache
  VersionCache --> ProxyCompare
  ProxyCompare --> IsChanged
  IsChanged --> Render
  SelectorMode --> Render
```

## File Map

The library lives in `packages/classy-store`. Public entry points expose the API;
implementation files and types live with the feature that owns them.

```text
packages/classy-store/
├── src/
│   ├── index.ts                         # Core public entry; no React dependency
│   ├── storeRuntime.ts                  # Shared runtime for public entries and both module formats
│   ├── types.ts                         # Public Snapshot<T> and SubscribeOptions
│   ├── core/
│   │   ├── core.ts                      # Write proxies, subscriptions, computed getters
│   │   ├── core.types.ts                # Computed dependency types
│   │   ├── ownership.ts                 # Shared nodes, parent links, detached subtrees
│   │   └── core*.test.ts                # One file per subject, with a seeded differential test
│   ├── snapshot/
│   │   ├── snapshot.ts                  # Immutable snapshots and structural sharing
│   │   └── snapshot*.test.ts            # Snapshots, their getters, cycles
│   ├── collections/
│   │   ├── index.ts                     # Public collections entry
│   │   └── collections.ts               # ReactiveMap and ReactiveSet
│   ├── frameworks/
│   │   └── react/
│   │       ├── react.ts                 # Public client entry; exports hooks and factory
│   │       ├── server.ts                # Server-safe prepareStoreForHydration entry
│   │       ├── hooks/
│   │       │   ├── useClassyStore/      # Selector and auto-tracked subscriptions; hook types
│   │       │   ├── useLocalStore/       # Component-scoped store creation
│   │       │   ├── useHistoryStatus/    # Public history status hook
│   │       │   ├── usePersistStatus/    # Public persistence status hook
│   │       │   └── useUtilityStatus/    # Internal shared status subscription hook
│   │       ├── utils/
│   │       │   ├── createStoreHook/     # Bound store hook factory
│   │       │   ├── hydrationSnapshots/  # Shared captured snapshots, held by weak keys
│   │       │   ├── snapshotTargetCache/ # Shared tracking targets
│   │       │   ├── trackedProxyCache/   # Tells the store which snapshot a tracking proxy wraps
│   │       │   └── trackingReadMap/     # The reads of a hook, by snapshot object
│   │       ├── testHelpers/            # React fixtures
│   │       └── react.*.test.tsx         # Integration tests grouped by behavior
│   └── utils/
│       ├── index.ts                     # Public utility functions and types
│       ├── persist/
│       │   ├── persist.ts               # Storage queue, hydration, transforms, tab sync
│       │   ├── persist.types.ts         # Public persistence options, status, and handle
│       │   └── persist*.test.ts         # One file per subject
│       ├── history/                     # Undo/redo and status
│       ├── devtools/                    # Redux DevTools integration
│       ├── subscribe-key/               # Single-property subscriptions
│       ├── equality/                    # shallowEqual
│       ├── utilityStatus/               # Internal framework-neutral status source
│       ├── cloneSnapshot/               # The restore that persist, history and devtools share
│       └── internal/                    # Proxy and property helpers
├── tests/
│   ├── browser/                         # Real input, hydration, and persistence tests
│   ├── compatibility/                   # Packed-library React version matrix
│   ├── frameworkCompatibility/          # Packed-library Vue and Svelte versions
│   ├── angularCompatibility/            # Packed library in an Angular CLI build
│   ├── compiler/                        # Compiled consumer fixtures and regressions
│   ├── scoping/                         # Provider isolation, lifecycle, and SSR
│   ├── next/                            # Packed Next.js boundaries and navigation
│   ├── benchmark/                       # Per-operation timings against recorded limits
│   ├── size/                            # Gzipped size per entry against its budget
│   ├── mutation/                        # Mutation run over the core files
│   ├── floor/                           # Tests of the guard behind CONSTRAINTS.md
│   ├── memory/                          # Heap snapshots and retention checks
│   └── performance/                     # Form and list benchmarks
├── tsdown.config.ts                     # Published entry points and bundle settings
└── bunfig.toml                          # happy-dom setup for source tests
```

Tests for core behavior stay beside their implementation. React integration tests
exercise the public client entry, including computed getter behavior. Consumer
fixtures under `tests/` verify the packed library and framework build boundaries.
The other framework adapters remain under `src/frameworks/`.

The [interactive examples](/examples/) run in the documentation site. Their React components live in `website/examples`, and the standalone Next.js example lives in `examples/nextjs`.

## Layer 1: Write Proxy (`core.ts`)

### Overview

The `createClassyStore()` function wraps a class instance in an ES6 Proxy. Assignments and deletions through that proxy, including array operations and supported nested state, are intercepted. `Object.defineProperty` through it is a write too. Only a write to the raw object behind it bypasses these traps. Subscribers are batched by default into one microtask notification, while React, Vue, Svelte, Solid, and Angular use the synchronous path.

### Data Flow: Mutation → Notification

```mermaid
sequenceDiagram
  participant User as User Code
  participant Proxy as Write Proxy
  participant Target as Raw Target
  participant Internal as StoreInternal
  participant Sync as Sync Subscribers
  participant Micro as queueMicrotask
  participant Batched as Batched Subscribers

  User->>Proxy: store.count = 5
  Proxy->>Target: Reflect.set(target, 'count', 5)
  Proxy->>Internal: notifyMutation(internal) increments all reachable owners
  Note over Internal: Version mismatch invalidates cached snapshots
  Proxy->>Sync: notify sync listeners immediately
  Proxy->>Micro: schedule batched notify (if not already scheduled)
  Note over Micro: Coalesces all sync mutations
  User->>Proxy: store.name = 'new'
  Proxy->>Target: Reflect.set(target, 'name', 'new')
  Proxy->>Internal: notifyMutation increments the versions again
  Proxy->>Sync: notify sync listeners again
  Note over Micro: Still same microtask batch
  Micro->>Batched: notify batched listeners once
```

### Internal State Storage

The core uses weak maps to find a node by its raw object or its proxy. Each node
has a version, its outgoing property edges, and a count of edges from each
owner. Creating a store or assigning a new graph indexes its own data fields
without evaluating accessors. Reordering a list or assigning a filtered array
reuses the nodes for retained rows.

A mutation increments each reachable owner's version once before subscribers
run. An unobserved container that loses its last owner releases its outgoing
notification links. If a caller uses that detached container again, its saved
child versions identify edits to shared rows made while it was detached.

### Proxy Traps

**SET trap:**

1. Resolve the nearest property descriptor. Invoke accessors with the proxy as their receiver so a setter's own writes follow the usual mutation path.
2. For an existing own data property, skip an `Object.is`-equal value or the same child supplied by its raw object or proxy. Forward other data writes to the raw target. Filling a missing array index with `undefined` creates an element.
3. A method this node handed out is written as the function it wraps, so `store.a = store.a` is no change; a method of another node is written as it is. After a successful write, detach the old child proxy. Array length truncation detaches removed children, including partial truncation when a non-configurable index rejects the requested length. An otherwise failed write preserves the old connection.
4. Bump version for this node and all ancestors
5. Notify sync listeners immediately, then schedule batched listeners via `queueMicrotask` (deduped)

**GET trap (priority order):**

1. **Memoized getter detection** — an own key is data unless the node has seen an own accessor (`ownAccessors`), so a field read takes no descriptor. An inherited key is answered by a table per prototype, filled on the first miss: it records which prototype holds an accessor for the key, or that none does. The table holds no function, and a key absent from the whole chain is recorded only while the table holds fewer than 256 keys. If an accessor is found, `evaluateComputed()` checks dependency validity and returns the cached result; only a recompute asks the holder for its current getter and runs it with dependency tracking.
2. **Method binding** — a function on the prototype chain (but not `constructor`), or one held in an own field of an object that is not an array, is handed out as a method: a wrapper that runs with the proxy as `this`, which sends `this.count++` in methods through the SET trap, and makes each call a [transaction](#transactions). An own function is handed out as it is when it is a class or a built-in constructor (its `prototype` is read-only), a method a store handed out, frozen, a store, or the value of a read-only, non-configurable property. A read of an own function records a dependency for a tracking getter. The raw object and its snapshots never hold a wrapper.

   **The cache of methods is per node.** Each node keeps a `WeakMap` from function to method, made on its first method read, so there is one method per object and function wherever it is read: `store.f === store.f`, `list.push === list.push`, and one function under two keys is one method, named after the key it was first read under. A module `WeakMap` maps each method back to the function it wraps, for the write path and to tell a method from a plain function. A list's `includes`, `indexOf` and `lastIndexOf` call the store's own search instead of the native one: it runs the engine's search on the raw list for the value given and, when that value is a form of an object in a store, for the object's raw form and its proxy, and answers the nearest hit. It never reads the list through the `get` trap. A later read of an own function that already has a method takes a short path, without the property's descriptor, while no definition through the store has made a property read-only, the raw object is not frozen, and the function is not frozen; otherwise the descriptor is read, so a read-only property hands out its value as the Proxy rules require.
3. **Nested state** — if `canProxy()` accepts it (plain object, array, or a class that opts in with the exported `PROXYABLE` symbol, as the library's reactive collections do), return its canonical child proxy. A frozen object, a snapshot included, is never proxied: it is returned as the immutable value it is. Neither is the value of a non-writable, non-configurable property, which a Proxy is required to return unchanged. Whether an object is frozen is worked out once and remembered, because the check scans every property. Record a dependency if a getter is currently being tracked.
4. **Primitives and opaque values** — return as-is and record a value dependency when a getter is being tracked.

**DELETE trap:** Attempt `Reflect.deleteProperty` first. On success, detach the child, bump versions, and notify. A failed deletion preserves the connection.

**DEFINE trap:** A definition is a write. Forward `Object.defineProperty` to the target, then do a write's bookkeeping: a data value becomes the property's child (unless the property is now read-only, as every property is once `Object.freeze(proxy)` has run, so later reads return the value itself), an accessor detaches the old child and marks the node as having own accessors, and a length defined on an array detaches the elements past it. A definition that replaces an accessor clears the node's getter cache. A method this node handed out, given as an unlocked definition's value, is stored as the function it wraps, and a definition that leaves a property read-only sets the node's flag that turns off the short path of method reads. Subscribers are notified when the value, the getter, the kind of property or its enumerability changed, so freezing stays silent.

### Batching via `queueMicrotask`

Array operations like `push()` trigger multiple SET traps (element + length). For ordinary listeners, a set of pending owners and one microtask coalesce these mutations into one notification:

```
store.items.push('a')                  // initially empty array
  → SET index 0, increment owner versions, deliver synchronous notifications
  → add owners with batched listeners to pendingBatched, queue one microtask
  → SET length, already updated by the index write, skip the equal value
  → flushBatched delivers the batched callbacks
```

Subscribers opt into immediate timing with `{sync: true}`. A direct write delivers once per matching registration after version propagation; two successive direct writes deliver twice. React's store-reading hooks use this timing so `useSyncExternalStore` can observe a controlled input's new value during its event, and React schedules the renders.

### Transactions

A call to a store method, or to any array method on store state, runs as a transaction. The GET trap returns each function wrapped so that the call increments a depth counter. While the counter is above zero, a mutation still bumps every owner's version at once, so reads inside the call are current, but owners with synchronous listeners are collected in a pending set instead of being notified. When the outermost call returns or throws, the set is delivered once.

```
store.items.unshift(row)               // 5,000 rows, one mounted consumer
  → depth 0 → 1
  → 5,001 SET traps, each bumping owner versions and adding owners to pendingSync
  → depth 1 → 0: deliver synchronous listeners once
  → the consumer reads one new snapshot of the list
```

Without this, each of those writes notified the consumer, and each notification rebuilt the list snapshot: quadratic work for one call. Batched listeners are unaffected; they were already coalesced by the microtask. Writes after an `await` in an async method happen after its call returned, so they are outside the transaction.

The exported `batch(run)` opens the same transaction around any callback. It exists for writes made directly on a store outside a method, which would otherwise each notify on their own.

The Svelte adapter also uses synchronous notifications to satisfy the readable
store contract. It subscribes before delivering the initial snapshot so mutations
inside that first callback are observed, and removes the subscription if the
initial callback throws. Normal unsubscription stops delivery even if another
subscriber removes it during an in-progress notification.

The Vue adapter returns a read-only custom ref. Its synchronous listener only
marks the ref as changed and triggers Vue; the snapshot is taken at the next
read, so a loop of direct writes takes one snapshot, not one per write. Vue
handles render batching, and `nextTick()` then waits for the queued DOM update.
The composable requires an active component or effect scope to own cleanup, and
ignores notifications if that scope has been disposed during an in-progress
notification. When the scope stops, a ref that was told of a write takes its
snapshot then, and keeps it. Inside a server render it subscribes to nothing and reads the
store at every read, so no listener outlives the request.

The Solid 2 adapter forwards synchronous notifications into an internal version
signal with `ownedWrite: true`, allowing external store notifications while an
owner is active. The accessor reads that version and takes the snapshot when the
version it sees has moved, so a loop of direct writes takes one snapshot. Solid
schedules its own reactive work; the adapter never calls `flush()`. A live owner
is required before subscribing. Owner cleanup takes the snapshot of the last
notification delivered and marks delivery inactive before removing the
listener; from then on the accessor returns that snapshot. Callbacks also check
disposal during notification.
The adapter supports Solid `^2.0.0`; see the [Solid guide](./SOLID.md).

The Angular adapter also uses synchronous notifications. Its listener bumps a
private version signal inside `untracked()`, so a store write made while an
Angular `computed` runs is not refused, and the readonly signal it returns is a
`computed` that takes the snapshot when it is read. Angular schedules its own
effects and rendering, including zoneless `OnPush` views. The `DestroyRef` of
the injection context, or of the `injector` option, owns the subscription; an
destroyed guard ignores a write that an earlier destroy callback makes, and the
core calls no listener removed during a notification.
It supports stable Angular 22 releases (`^22.0.0`); see the [Angular guide](./ANGULAR.md).

### Version Propagation

When a nested property mutates, versions bump from the mutated node up to the root:

```mermaid
graph TD
  Root["Root (v=10 → v=11)"] --> User["user (v=11 → v=12)"]
  Root --> Settings["settings (v=5, unchanged)"]
  User --> Name["name = 'Bob' (mutation here, v=12)"]
  User --> Age["age = 30 (unchanged)"]
```

This enables structural sharing: when the snapshot layer sees that `settings` has the same version, it returns the cached snapshot reference.

## Layer 2: Immutable Snapshots (`snapshot.ts`)

### Overview

`snapshot(proxy)` freezes copies of the root state and supported nested objects, which stay instances of their classes. Unchanged sub-trees reuse previous snapshot references. Opaque leaves retain their references, and newly allocated getter results are not automatically frozen; see [snapshot semantics](./TUTORIAL.md#snapshots).

### Snapshot Creation Flow

```mermaid
flowchart TD
  Start["snapshot(proxy)"] --> CheckCache{"Version match\nin snapshotCache?"}
  CheckCache -->|Yes| ReturnCached["Return cached snapshot (O(1))"]
  CheckCache -->|No| CreateSnap["Create new snapshot object"]
  CreateSnap --> IterateKeys["For each own key"]
  IterateKeys --> CheckChild{"Has child\ninternal?"}
  CheckChild -->|Yes| Recurse["Recurse: createSnapshotRecursive(child)"]
  CheckChild -->|No| CopyValue["Copy primitive or opaque reference"]
  Recurse --> AssignProp["Define own data property"]
  CopyValue --> AssignProp
  AssignProp --> IterateKeys
  IterateKeys -->|Done| Freeze["Object.freeze(snapshot)"]
  Freeze --> Cache["Cache: snapshotCache.set(target, [version, snap])"]
  Cache --> Return["Return frozen snapshot"]
```

### Snapshot cache

Each reactive object has one versioned snapshot shared across all paths to
that object. Object snapshots copy own data properties, including JSON keys
named `__proto__`, and preserve the prototype. Own accessors and class
getters read against that snapshot. Array snapshots preserve length and
occupied indices, including holes between them. Named and symbol-keyed array
properties are omitted. Mutate state through the live store proxy to
invalidate the affected versions.

### Structural Sharing Example

```
Snapshot v1:                    Snapshot v2 (after user.name = 'Bob'):
┌──────────┐                    ┌──────────┐
│ root     │                    │ root     │ (new object)
│ user ────┼──→ {name:'Alice'}  │ user ────┼──→ {name:'Bob'} (new)
│ settings─┼──→ {theme:'dark'}  │ settings─┼──→ {theme:'dark'} (SAME ref ===)
└──────────┘                    └──────────┘
```

`snap2.settings === snap1.settings` because the `settings` sub-tree's version didn't change → cache hit → same reference.

### Getter Evaluation (Memoized)

A snapshot is created from one derived prototype per class, which inherits from the class prototype and carries a memoizing accessor for each getter. Getter results are cached at two levels:

1. **Per-snapshot cache** — repeated access to the same getter on the same snapshot returns the identical reference.
2. **Cross-snapshot cache** — if the properties the getter reads are structurally the same across snapshots (via reference equality from structural sharing), the previous result is returned. A result that is a function or `this`, or that holds one or an accessor in plain objects and arrays, could read `this` later, so it is kept for its own snapshot only (`readsLater()`).

```typescript
class Store {
  count = 5;
  get doubled() {
    return this.count * 2;
  }
}

const snap = snapshot(createClassyStore(new Store()));
snap.doubled; // 10 — computed once, cached
snap.doubled; // 10 — same reference (per-snapshot cache hit)
```

## Computed Getter Memoization

Class getters are automatically memoized at two layers — the write proxy and the snapshot — without any user-facing API changes. This is analogous to MobX's `@computed`, but implemented transparently via Proxy.

### Write Proxy Memoization (`core.ts`)

When a getter is accessed on the write proxy, `evaluateComputed()` runs the getter with dependency tracking. A module-level tracker stack records which properties the getter reads on `this`:

```mermaid
flowchart TD
  GetterAccess["store.filtered accessed"]
  CheckStamp{"Node's version\nsame as the stamp?"}
  CheckDeps{"Dependencies\nchanged?"}
  ReturnCached["Return cached value"]
  Restamp["Stamp the entry with\nthe node's version"]
  Recompute["Re-run getter with\ndependency tracking"]
  CacheResult["Cache result + deps"]

  GetterAccess --> CheckStamp
  CheckStamp -->|Yes| ReturnCached
  CheckStamp -->|No| CheckDeps
  CheckDeps -->|No| Restamp
  Restamp --> ReturnCached
  CheckDeps -->|Yes| Recompute
  Recompute --> CacheResult
  CacheResult --> ReturnCached
```

**One kind of dependency.** A getter records each property of its own node that it reads, once per run, in the order of the first read: what the property gave, and the version of the store node that value is, or -1 when it is not one. A plain value, a child's proxy, another getter's result and a property that was missing are all recorded this way; a missing property is a value of its own, so a getter that reads an absent field is memoized like any other. A read on another node is not recorded, because a write below a child bumps the child's version. `key in this` is recorded as a read of the key, which also tells whether the key is there; a key with a getter is not recorded, because removing the getter clears the node's cache. Listing the keys of `this` (`Object.keys`, `for...in`, a spread) records a reserved key whose value is the node's key counter, which the `set`, `defineProperty` and `deleteProperty` traps move when an own key is added or removed, when a definition changes whether a key is enumerable, and when a list gets shorter. An own-property check (`Object.hasOwn`, `getOwnPropertyDescriptor`) is not recorded in 1.0. Outside a getter the `has` and `ownKeys` traps answer what the raw object answers.

**The stamp.** Each cached entry keeps the version its node had when the entry was last found valid. A write anywhere below a node bumps the node's version, so a read at the same version returns the cached value without looking at a dependency. The stamp is taken before the body runs, so the cache never vouches for more than the body saw. A write to the getter's own node while it runs throws `[getter-write]`.

**Validation.** At a new version the dependencies are read again, in order, as the `get` trap would read them, and compared by value and by version. The first difference ends the check, so a getter that the last run reached only through it is not run. A dependency on another getter brings that getter up to date through its own cache, which may run its body. An outer getter runs again only when the inner one gives a different value, or the same store node at a new version. Each getter is checked at most once per version, so getters arranged as a diamond cost one check each, not one per path.

**Nested getter support:** a frame on the tracker stack covers the check of a cached entry as well as the run of its body. A getter asked for again while its frame is on the stack is a cycle, and throws `[getter-cycle]`; the other getters keep working. A nested getter that throws during the check counts as changed, so the outer getter runs and meets the error itself. A getter that reads a getter which threw records that dependency too, with a version no check matches, so a getter that caught the error runs again after the next write and leaves its fallback once the cause is gone.

**A getter that writes.** While a frame of a node is on the tracker stack, the node's `set`, `defineProperty` and `deleteProperty` traps throw `[getter-write]`, naming the field, before anything is written. The check is one length test per write when no getter runs. A write to any other node goes through: another store, a store built inside the getter, and a child of the getter's own node (which a snapshot refuses, because the child snapshot is frozen; that difference is unspecified). A getter records only reads of its own node, so it does not follow another store or a static; the pattern is to hold the other store as a field.

### Snapshot Memoization (`snapshot.ts`)

Getters are cached per snapshot and can reuse results **across** snapshots when dependencies haven't changed. New objects returned by getters are not automatically frozen; callers must treat them as readonly. Getters must be pure and derive their values from explicit store property reads, not time or external mutable state:

```mermaid
flowchart TD
  SnapGetter["snap.filtered accessed"]
  PerSnapCheck{"Per-snapshot\ncache hit?"}
  PerSnapReturn["Return cached ref"]
  CrossSnapCheck{"Cross-snapshot\ndeps unchanged?"}
  CrossSnapReturn["Return prev result"]
  Compute["Run getter with dep tracking,\nrecord which this.X were read"]
  CacheBoth["Cache in per-snapshot + cross-snapshot"]

  SnapGetter --> PerSnapCheck
  PerSnapCheck -->|Yes| PerSnapReturn
  PerSnapCheck -->|No| CrossSnapCheck
  CrossSnapCheck -->|Yes| CrossSnapReturn
  CrossSnapCheck -->|No| Compute
  Compute --> CacheBoth
```

**Cross-snapshot mechanism:**

1. First evaluation: a lightweight tracking Proxy records which `this` properties the getter reads and their values.
2. On subsequent snapshots: for each recorded property, check `Object.is(currentSnap[prop], previousValue)`.
3. Structural sharing guarantees that unchanged sub-trees have the same reference — so if `this.todos` hasn't changed, the reference comparison passes and the cached result is returned.
4. For getters reading other getters (e.g., `get filteredCount() { return this.filtered.length; }`): the inner getter is itself memoized, so it returns a stable reference, which the outer getter's dep check recognizes as unchanged.

**Impact on `useClassyStore`:** The existing hook benefits automatically — no changes needed:

- **Selector mode:** `useClassyStore(store, (state) => state.filtered)` gets a stable reference from the memoized snapshot getter. `Object.is` correctly detects "no change" without `shallowEqual`.
- **Auto-tracked mode:** `proxy-compare`'s `isChanged` gets stable references from snapshot getters, reducing false positives.

## Layer 3: React Hook (`hooks/useClassyStore/useClassyStore.ts`)

### Overview

`useClassyStore` uses `useSyncExternalStore` for tear-free React integration. React subscriptions always notify synchronously, allowing controlled inputs to observe updates during their event. The React API has no timing option; ordinary core subscriptions remain batched. It supports two modes:

### Server rendering and hydration

`prepareStoreForHydration(store)` captures an immutable snapshot in a WeakMap keyed by the exact store proxy. It returns the same mutable proxy and preserves the first capture on repeated calls. Capturing is explicit at bootstrap, before rendering or persistence, because a delayed Suspense boundary may not call its hook until after the live store changes.

Prepared stores supply that snapshot through `getServerSnapshot`; ordinary `getSnapshot` still reads live state. Each selector has separate server and live caches. When React reads the hydration result, it can seed the live cache with that result so unchanged inputs and equal selections retain their references without overwriting committed selections during rendering. Client-only mounts never evaluate the server selector.

The capture stays available for the store's lifetime, including later boundaries or roots. It is never cleared when the first consumer mounts. Unprepared stores keep the existing current-snapshot behavior. Core mutation timing, ordinary subscriptions, and `snapshot(store)` are unchanged.

### Mode 1: Selector

```typescript
const count = useClassyStore(myStore, (state) => state.count);
```

```mermaid
sequenceDiagram
  participant React as React (useSyncExternalStore)
  participant Hook as useClassyStore
  participant Snap as snapshot()
  participant Selector as selector(snap)

  React->>Hook: getSnapshot()
  Hook->>Snap: snapshot(proxy)
  Snap-->>Hook: frozen snapshot
  Hook->>Hook: Same snapshot ref? → return cached result
  Hook->>Selector: selector(snapshot)
  Selector-->>Hook: selected value
  Hook->>Hook: Object.is(prev, next)?
  alt Same value
    Hook-->>React: return cached (no re-render)
  else Different value
    Hook-->>React: return new value (re-render)
  end
```

**Equality chain:**

1. Same store, selector, equality function, and snapshot reference? → reuse the cached result (O(1))
2. Run selector → compare result with `Object.is` (or `options.isEqual`)
3. Same result → return previous reference (no re-render)

**Controlled input timing:**

```typescript
const name = useClassyStore(formStore, (state) => state.name);
```

The hook always calls the core `subscribe()` with `{sync: true}`. Ordinary listeners still batch with `queueMicrotask`. This timing is independent of React's own render scheduling and does not provide atomic transactions across several writes made directly; a store method and `batch()` do.

### Mode 2: Auto-tracked (selectorless)

```typescript
const snap = useClassyStore(myStore);
// snap.count — tracked
// snap.user.name — tracked
```

Each render creates its own raw-snapshot getter; the hook retains one `TrackingReadMap` and one proxy cache across renders. `useSyncExternalStore` receives a cached raw snapshot: unchanged tracked values return the previous snapshot for that render. After reading it, the hook wraps the snapshot with `createProxy` to record the component's property reads.

The `TrackingReadMap` holds the reads by the snapshot object they were made on, in weak keys. All renders of the hook share it because they share the tracking proxies: a memoized calculation, or a child that was not rendered again, reads through a proxy an earlier render handed out. A new snapshot object starts with no reads, so a conditional read is dropped when its object changes. A suspended or abandoned render leaves its reads behind, which can cost one render.

When a store change touches nothing that was read, the component keeps showing the older snapshot. A read made on that snapshot later can be of a property that has changed since. While the committed render is behind the store, the map therefore asks React, in a microtask, to compare the snapshots once more after a read.

The adapter follows the operation-record/Set layout of the pinned `proxy-compare` 3 dependency without hardcoding its private field names. Compiled regressions cover value reads, `in`, `Object.hasOwn`, and key enumeration. Reused snapshot objects conservatively retain prior committed dependencies, so changing a conditional branch may cause an extra render before that object's identity changes. Explicit selectors provide selected-value equality when stricter filtering is needed.

Snapshot creation marks only library-created snapshot nodes with `markToTrack`, including class and null-prototype objects. This enables field tracking without altering opaque leaves such as native maps and dates. Nodes containing object-valued symbol fields use whole-node comparison to avoid a frozen-symbol limitation in `proxy-compare` 3; updates remain reactive with coarser render filtering.

**How `proxy-compare` works:**

- `createProxy(snapshot, affected)` records properties read into the render's map; committed records are retained separately with weak snapshot keys.
- `isChanged(previousSnapshot, nextSnapshot, affected)` checks whether a tracked property differs.
- Unchanged tracked properties suppress subscription-driven renders; `snapshot()` retains its existing identity cache and structural sharing.

## Dependency Graph

```mermaid
graph LR
  reactEntry["/react client entry"] --> hook["useClassyStore.ts"]
  reactEntry --> localHook["useLocalStore.ts"]
  reactEntry --> factory["createStoreHook.ts"]
  factory --> hook
  factory --> runtime["storeRuntime.ts (packed as #store-runtime)"]
  localHook --> runtime
  hook --> runtime
  serverEntry["/react/server entry"] --> runtime
  adapters["Vue / Svelte / Solid / Angular entries"] --> runtime
  runtime --> core["core.ts"]
  runtime --> snapshot["snapshot.ts"]
  runtime --> proxyCompare["proxy-compare"]
  runtime --> hydration["hydrationSnapshots.ts"]
  snapshot --> core
  snapshot --> types["types.ts: public types"]
  snapshot --> proxyCompare
  snapshot --> internal["utils/internal/internal.ts"]
  core --> types
  core --> coreTypes["core.types.ts: internal types"]
  core --> ownership["ownership.ts"]
  core --> internal
  index["Core entry: index.ts"] --> runtime
  index --> equality["equality.ts"]
  index --> types

  subgraph utilities ["Utilities (utils/)"]
    persist["persist.ts"]
    devtools["devtools.ts"]
    subscribeKey["subscribe-key.ts"]
    withHistory["history.ts"]
    status["utilityStatus.ts"]
  end

  persist --> runtime
  persist --> internal
  persist --> status
  devtools --> runtime
  subscribeKey --> runtime
  withHistory --> runtime
  withHistory --> status
  reactEntry --> statusHooks["useHistoryStatus / usePersistStatus"]
  statusHooks --> sharedHook["useUtilityStatus.ts"]
```

The published ESM and CommonJS entries resolve `#store-runtime` to the
same module within one package installation. They share the proxy registry,
snapshot caches, and hydration captures. The client entry owns the React
boundary. Core, snapshots, collections, and utilities remain framework-neutral. React status hooks share an internal hook;
the status source itself lives with the utilities and has no React dependency.
`types.ts` contains public core types, while `core.types.ts` describes private
bookkeeping. Persistence contracts live in `persist.types.ts` and are exported
through the public utilities entry.

## Key Design Decisions

### Why ES6 Proxy instead of `Object.defineProperty`?

ES6 Proxy supports intercepting property creation, deletion, and arbitrary key access — not just known properties. This is essential for arrays (index access) and dynamic objects. All modern browsers and Node.js/Bun support Proxy natively.

### Why `queueMicrotask` for batching?

`queueMicrotask` runs after the current synchronous code but before the next paint/timer. For ordinary subscribers, this means:

- Multiple mutations in the same event handler → 1 notification
- Array `push` (which triggers multiple SET traps) → 1 notification
- Delivery runs at the microtask checkpoint without waiting for an animation frame

### Why structural sharing in snapshots?

Without structural sharing, `Object.is(prevSelector, nextSelector)` would always return `false` for object/array selectors because each snapshot creates new objects. Structural sharing ensures unchanged sub-trees maintain reference equality, making selectors efficient without custom equality functions.

### Why `proxy-compare` for auto-tracking?

`proxy-compare` records property reads through a tracking proxy and compares those reads between snapshots. It supplies the read tracking used by selectorless React hooks.

### Why `useSyncExternalStore` instead of `useState` + `useEffect`?

`useSyncExternalStore` is React's official API for external stores. It:

- Prevents tearing (concurrent mode safe)
- Integrates with React's scheduler
- Works with server-side rendering (via `getServerSnapshot`)
- Is the same API used by Zustand, Redux, and Valtio

### Why `WeakMap` for internal state?

Storing internals in a `WeakMap<proxy, StoreInternal>` instead of on the proxy itself:

- Doesn't pollute the user's object with library metadata
- Allows garbage collection when the store is no longer referenced
- Prevents conflicts with user-defined properties

### Why subclass inheritance works

No special handling is needed — three mechanisms in the existing design make it work automatically:

1. **Methods** — The GET trap uses `Reflect.get(target, prop)`, which naturally walks the JavaScript prototype chain. Methods from any ancestor class are found and bound to the proxy, so `this` mutations inside inherited methods go through the SET trap. **Important:** an arrow function property (`increment = () => {}`) binds `this` when the field is initialised, and `.bind()` cannot change it. In a class wrapped with `createClassyStore(new X())` that `this` is the raw instance, so the arrow function's writes bypass the proxy. `ClassyStore` changes which object that is: its constructor is `function () { return createClassyStore(this); }`, and JavaScript runs a subclass's field initialisers and constructor body after `super()` returns, with whatever `super()` returned as `this`. So every field, arrow function and callback the constructor starts holds the store, under every compiler's form of class fields: a definition through the store is a write, and an assignment goes through the SET trap. An arrow-function field is then an own field holding a function, so a read through the store hands out the store's method of it, one transaction per call; the base class has no rule of its own for functions.

2. **Getters** — the table per prototype records the nearest prototype that holds an accessor for each key, so a nearer data field shadows a base getter. The write proxy evaluates a getter when that prototype still defines one. For snapshots, `deriveSnapshotPrototype()` visits the class prototypes in order, so a nearer accessor shadows a base getter with the same key, and `installOwnGetter()` handles an accessor of the object itself; an own data field of the snapshot shadows both.

3. **Snapshot prototype** — for each class prototype that has a getter, `snapshot.ts` makes one object, once, that inherits from it and carries a memoizing accessor for each getter of the class and its parents; a snapshot is created from that object, and from the class prototype itself when the class has no getter. So `snapshot(store) instanceof DerivedClass` is `true`, the class getters are not own keys of a snapshot, and a snapshot costs nothing per getter. The accessor is shared by every snapshot of the class, so it finds the snapshot and its live node from `this` at each run, and asks the class for its getter then, so a getter redefined on the class is the one that runs. A tracked read in a React component runs it on proxy-compare's copy of the snapshot, which is registered as standing for the snapshot, so a tracked and a plain read share one cached result. A mutable copy for undo or a restore is created from the class prototype, not the derived one. An own accessor of an object literal is installed on the snapshot in the place the object lists it.

`super.method()` calls also work because they use the language-level prototype dispatch mechanism, which resolves to the parent method with `this` still bound to the proxy.

## Performance Characteristics

| Operation                    | Complexity                                 | Notes                                                                                                                                  |
| ---------------------------- | ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------- |
| Data property read           | One table lookup and proxy lookup          | An own key needs no descriptor; an inherited key is answered by the table of its prototype; existing child proxies are reused          |
| Property write               | Depends on the changed ownership graph     | Includes indexing new subtrees, detaching old ones, and visiting owners                                                                |
| Notification                 | Visited owners and callback work           | Synchronous listeners run once per direct write and once per method or array call. Snapshot, selector, and render costs are additional |
| Getter (cache hit)           | O(1) while the node's version is unchanged | After a write below the node, each recorded dependency is read again once; a nested getter is checked once per version                 |
| Getter (cache miss)          | Validation plus getter execution           | A stale entry may require dependency checks before the getter runs                                                                     |
| Snapshot (cache hit)         | O(1) for an active node                    | A detached subtree can first reconnect child links and compare saved versions                                                          |
| Snapshot (cache miss)        | Proportional to visited fields/elements    | Rebuilds changed containers and scans their entries; unchanged child snapshots are reused                                              |
| Snapshot getter (same snap)  | O(1)                                       | Per-snapshot cache hit                                                                                                                 |
| Snapshot getter (cross-snap) | Depends on the dependency chain            | Each direct read is compared with `Object.is`. Reading another getter can validate its dependencies or run its body                    |
| Selector equality            | O(1) for primitives                        | `Object.is` check                                                                                                                      |
| Auto-track diff              | Depends on tracked operations              | Nested reads, enumeration, and whole-node comparisons can require more work                                                            |
