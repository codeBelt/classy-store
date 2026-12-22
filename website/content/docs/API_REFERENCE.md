---
title: "API reference"
description: "Public entry points, types, hooks, and utility signatures for Classy Store."
---

Every error the library throws carries a stable code, such as
`[not-a-store]`. [Errors and warnings](./ERRORS.md) lists each code with what
to do about it.

## Choosing an API

| What you need                                            | API                                                                                   |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| Create shared state from a class or object               | `createClassyStore(instance)`                                                         |
| Make a class a store from its constructor                | `class X extends ClassyStore`                                                         |
| Render store data in React                               | `useClassyStore(store)` or `useClassyStore(store, selector)`                          |
| Create a store owned by a component                      | `useLocalStore(factory)`                                                              |
| Bind a reusable hook to an existing store                | `createStoreHook(store)`                                                              |
| Render undo/redo availability or pause state             | `useHistoryStatus(history)`                                                           |
| Render persistence hydration, expiry, or errors          | `usePersistStatus(handle)`                                                            |
| Prepare matching initial data for SSR/hydration          | `prepareStoreForHydration(store)`                                                     |
| Read state outside React or observe mutations            | `snapshot(store)`, `subscribe(store, listener)`, `subscribeKey(store, key, listener)` |
| Persist state, record history, or inspect it in DevTools | `persist(store, options)`, `withHistory(store)`, `devtools(store)`                    |
| Track changes inside Map-like or Set-like collections    | `reactiveMap()`, `reactiveSet()`                                                      |
| Group direct writes into one notification                | `batch(run)`                                                                          |
| Compare selector results one level deep                  | `shallowEqual(previous, next)`                                                        |

`useClassyStore` is the starting point for React components. The two status hooks
are optional: use them only when displaying metadata from an existing history or
persistence handle. They do not create those handles or subscribe to store data.

## Package entry points

Import from the entry that owns the API. Core, collections, and utilities do not depend on React.

| Import path                           | Runtime exports                                                                                   | Public types                                                                                                                                                                                                               |
| ------------------------------------- | ------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@codebelt/classy-store`              | `createClassyStore`, `ClassyStore`, `snapshot`, `subscribe`, `batch`, `shallowEqual`, `PROXYABLE` | `Snapshot`, `SubscribeOptions`                                                                                                                                                                                             |
| `@codebelt/classy-store/react`        | `useClassyStore`, `useLocalStore`, `createStoreHook`, `useHistoryStatus`, `usePersistStatus`      | `UseClassyStoreSelectorOptions`                                                                                                                                                                                            |
| `@codebelt/classy-store/react/server` | `prepareStoreForHydration`                                                                        | —                                                                                                                                                                                                                          |
| `@codebelt/classy-store/collections`  | `reactiveMap`, `reactiveSet`                                                                      | `ReactiveMap`, `ReactiveSet`, `ReactiveMapSnapshot`, `ReactiveSetSnapshot`                                                                                                                                                 |
| `@codebelt/classy-store/utils`        | `persist`, `withHistory`, `subscribeKey`, `devtools`                                              | `PersistOptions`, `PersistHandle`, `PersistStatus`, `PersistOperation`, `PropertyTransform`, `StorageAdapter`, `HistoryOptions`, `HistoryHandle`, `HistoryStatus`, `DevtoolsOptions`, `DevtoolsHandle`, `SubscribeOptions` |
| `@codebelt/classy-store/vue`          | `useClassyStore`                                                                                  | —                                                                                                                                                                                                                          |
| `@codebelt/classy-store/svelte`       | `toSvelteStore`                                                                                   | `ClassyReadable`                                                                                                                                                                                                           |
| `@codebelt/classy-store/solid`        | `useClassyStore`                                                                                  | —                                                                                                                                                                                                                          |
| `@codebelt/classy-store/angular`      | `injectClassyStore`                                                                               | —                                                                                                                                                                                                                          |

Each framework entry needs its framework as a peer dependency. Every peer dependency is optional; the [framework support table](./index.md#framework-support) gives the ranges. The package declares Node 22 or later in `engines.node`, has one production dependency, `proxy-compare`, pinned to an exact version, and ships one build, with no `development` or `production` export condition.

Every path after `@codebelt/classy-store` is resolved through the `exports` field of
the package. Parcel 2 reads that field only when you turn it on, in the
`package.json` at the root of your project:

```json title="package.json"
{
  "@parcel/resolver-default": {
    "packageExports": true
  }
}
```

Without it, Parcel fails to resolve imports such as `@codebelt/classy-store/react`.

ESM and CommonJS callers using the same package installation can pass stores
between them. For example, a utility loaded with `require('@codebelt/classy-store/utils')`
can call `withHistory(store)` on a store created by an ESM import.

`ReactiveMap` and `ReactiveSet` are exported as types; construct values with the
factory functions. The React entry carries `use client`. Import hydration
preparation from `/react/server` in both server code and client modules.

The other adapters publish whole snapshots. Vue returns a read-only custom ref,
`Readonly<Ref<Snapshot<T>>>`, that takes the snapshot when it is read, throws
[`vue-readonly`](./ERRORS.md#vue-readonly) on a write, and uses the current
effect scope for cleanup; in a server render it subscribes to nothing and reads
the store at every read. Svelte returns a readable-store interface;
Solid returns a signal accessor and uses its
owner's cleanup; Angular returns a readonly signal and requires an injection
context or an `injector` option. React's selector and auto-tracking modes are specific to `/react`.

Read the [Svelte guide](./SVELTE.md) or [Vue guide](./VUE.md) for input handling, timing, and cleanup.

Solid's `useClassyStore(store)` supports Solid 2 (`solid-js@^2.0.0`). It requires a
live component or `createRoot()` owner and disposes its subscription with that
owner. Store notifications reach its signal synchronously, and the accessor
takes the snapshot at its next read; Solid 2 retains its native batching. Call Solid's `flush()` when imperative code needs current
computed values or DOM. The adapter does not call it automatically, and ordinary
core subscriptions stay batched. See the [Solid 2 guide](./SOLID.md) for setup,
inputs, keyed lists, and ownership.

Angular's `injectClassyStore(store, options?)` supports **all stable Angular 22 releases**
(`^22.0.0`). It requires a live
injection context, or a live injector passed as `{injector}`, and returns a
readonly signal; otherwise it throws
[`angular-no-context`](./ERRORS.md#angular-no-context) in every build. Store
writes mark the signal as changed, and the snapshot is taken at the next read,
so the signal and dependent computed reads are current immediately; a store
write made while an Angular `computed` runs is not lost. Angular schedules
effects and rendering, including zoneless `OnPush` views. Cleanup follows the
`DestroyRef` of the context or the injector.
See the [Angular guide](./ANGULAR.md) for inputs, keyed lists, and cleanup.

## API Reference

### `createClassyStore(instance)`

Wraps a class instance or plain object in a reactive proxy. Passing the same instance or its store proxy again returns the existing proxy; passing a nested proxy, or the object behind one, returns that nested proxy. Mutations notify framework adapters synchronously: once per direct write, and once per store method, setter call or array operation. Ordinary subscribers receive a batched notification in a microtask.

```typescript
const myStore = createClassyStore(new MyClass());
```

- **Methods** are bound to the store so `this` mutations go through the proxy, and each call is a [transaction](./TUTORIAL.md#batching-and-transactions): synchronous subscribers are notified once, after the outermost call returns. An `async` method is a transaction up to its first `await`; each write after it is a write of its own. A generator method is a transaction only while the call that creates its iterator runs, which runs none of its body: each write a step makes when `next()` runs it is a write of its own, so wrap a step that makes several writes in [`batch()`](#batchrun). Every function on an object's prototype chain is a method, except `constructor`. A function an object holds in its own field is a method too, when you read it through the store: an arrow function, a shorthand method, a `function` declaration or expression, a generator, an `async` or a bound function. A class, a built-in constructor such as `Date`, a frozen function, a store and a function in an array are data, and are handed out as they are. See [Which functions are methods](./TUTORIAL.md#which-functions-are-methods)
- **A class is told by its `prototype`**, which a class has read-only. A constructor written as a `function`, or a class compiled to ES5 with a writable `prototype`, is a method: read through the store, its static members are missing and `instanceof` against what you read is false, though `new store.Ctor()` still builds a `Ctor` and leaves the store alone. Hold such a constructor outside the store, or freeze it
- **A function with properties of its own**, such as a debounced function with `cancel()`, loses them when it is read through the store, because the store hands out a method and not the function: `store.save.cancel` is `undefined`. Freeze the function (`save = Object.freeze(debounce(…))`), which keeps it as data, unbound, or read it from a snapshot: `snapshot(store).save.cancel()`
- **The store never changes your objects.** The object you passed in and every snapshot hold each function as you wrote it; only a read through the store hands out the method. So `store.onSave === cb` is false and `store.onSave === store.onSave` is true; compare on a snapshot: `snapshot(store).onSave === cb`. There is one method per object and function, named after the key it was first read under
- **A method read through the store ignores the `this` its caller passes**; it always runs on the store. A function read from a snapshot or from your own object runs with the `this` its caller gives. Call methods on the live store: a method on a snapshot is the plain function, and a shorthand method that writes `this` throws there
- **Writing a method you read back into the store** stores the function it wraps: `store.a = store.a` is no change, and `store.b = store.a` stores `a`'s function. A method read from one store and written into another, or into a list, stays bound to the first store. A copy made through the store (`{...store}`) copies methods; a copy of a snapshot or of your object copies plain functions
- **A property that is read-only and not configurable**, for example after `Object.freeze(store)`, hands out its function as it is, unbound. Make a property read-only through the store, or freeze the object: a property made read-only on your own object behind the store, after the store has handed out its method, throws on the next read
- **A class with an arrow-function field** writes to the raw object from that field, and no subscriber hears it, unless it extends [`ClassyStore`](#classystore). Extend `ClassyStore`, or use a prototype method
- **A setter** is a transaction, as a method is: a setter that writes two fields notifies a synchronous subscriber once, when it returns or throws
- **A write that changes nothing notifies no one**: an equal value, and a `delete` of a key that is not there, which returns `true`
- **`Object.defineProperty` through the store is a write**, as an assignment is: subscribers are told when the value, the getter, the kind of property or its enumerability changes, and the next snapshot shows it. Every descriptor reaches your object; none is refused. A getter that read a property redefined or deleted this way runs again at its next read. `Object.freeze(store)` works and notifies no one
- **Getters** cache results from the store properties they read. A getter is lazy: a write runs no getter, and a getter runs again only when it is read after something it read through `this` changed. A getter that calls a function held in a field runs again after that field is replaced. A getter that read another getter which threw runs again once that getter can succeed. Getters that read each other in a cycle throw [`getter-cycle`](./ERRORS.md#getter-cycle), and the other getters keep working. Initialize optional fields used in getters, including fields whose initial value is `undefined`
- **A getter that asks `key in this`, or lists the keys of `this`** (`Object.keys`, `Object.entries`, `for...in`, a spread), runs again when a key is added or deleted, or a definition changes whether a key is enumerable. An own-property check inside a getter (`Object.hasOwn(this, key)`, `this.hasOwnProperty(key)`, `Object.getOwnPropertyDescriptor(this, key)`) is not tracked in 1.0: the getter keeps its answer after the key is added or deleted. Use `key in this`
- **A getter must not write to the store it reads.** An assignment, a `delete` or a definition on the getter's own object while it runs throws, on the store and on a snapshot, in strict code and in code that is not strict, a `TypeError` with the code [`getter-write`](./ERRORS.md#getter-write), whichever way the write gets there: a method the getter calls, a reference to the store, or an arrow method of a `ClassyStore` subclass; nothing is written and no subscriber is told. A write to another store and a store built inside a getter are allowed. A getter records only what it reads from its own object: one that reads another store or a static is not recomputed when that changes. Hold the other store as a field
- **A class's prototype** is read once per key and remembered. Changing a prototype after its first read through a store (hot reloading, test doubles, patching a class) is unspecified. Today: a getter redefined on the class runs its new body at its next recompute; a getter removed or replaced by a value is seen at its next recompute; an override added nearer the instance is not seen; and a getter added for a key that was read as missing is seen but not memoized
- **Nested plain objects, arrays, and reactive collections** share a single proxy per object, however the object is reached and in however many stores it sits. Retained rows stay reactive after reordering or filtering. A separately created store embedded by its proxy, or by the raw object it was made from, stays reactive too; the store keeps raw objects in the raw object, never proxies. Ordinary nested class instances remain opaque; a class opts in with [`static [PROXYABLE] = true`](#proxyable). An instance of a class that extends [`ClassyStore`](#classystore) is a store already, and is reactive wherever it is placed. Two cases hand an object out as it is, with no proxy: an object frozen before it reached the store, and a property defined through the store as read-only with an object as its value
- **A plain object from another realm**, made in an iframe or a Node `vm` context, is state like any other plain object: it is proxied, and frozen in snapshots. Do not freeze a raw object behind the store once the store holds it: a read through the store of a nested object below a property frozen that way throws a `TypeError`. Freeze through the store instead (`Object.freeze(store.settings)`)
- **`includes`, `indexOf` and `lastIndexOf` on a list** find an object in the store by the object you pushed, its proxy or a snapshot of it, and give the nearest index of any of them. Any other element, such as a snapshot kept as a value, a frozen object or a `Date`, is found by reference, as in a plain array, and a primitive as the native method finds it. A reactive collection matches every member by identity instead; see [Reactive collections](./REACTIVE_COLLECTIONS_TUTORIAL.md)
- **Frozen objects**, snapshots included, are kept by reference as immutable values and are not proxied. Replace the field to publish a change; see [Frozen objects are values](./TUTORIAL.md#frozen-objects-are-values)
- **An array in a store carries its indices and `length` only.** A named property written to an array, such as `list.label = 'x'`, stays on the live array and is left out of every snapshot
- **The native rules of your object hold through the store.** Keys come in your object's order, and holes in an array stay holes. A write your object refuses, on a frozen, sealed or read-only target, throws a `TypeError` in strict code, and `Reflect.set` and `Reflect.deleteProperty` return `false` for it
- **An object that leaves the store**, for example when its list is replaced, keeps working through the proxy you hold: it takes reads and writes, its subscriptions keep working and new ones can be made, and its snapshots work. The store it left is no longer told of its writes. Put back, it is the same proxy
- **The library keeps no strong reference** to a store that nothing else references, in a runtime that has `WeakRef`

Keep the returned proxy as the mutable store. Writes to the original instance
or raw nested objects bypass notifications and snapshot invalidation. See the
[mutation and getter constraints](./TUTORIAL.md#tips--gotchas).

### `ClassyStore`

A base class whose constructor returns the store, so a class that extends it is a store from its first line. Field initialisers, the constructor body, arrow-function fields, methods bound in the constructor, and whatever the constructor starts (a timer, a listener, a request) all see the store as `this`.

```typescript
import {ClassyStore} from '@codebelt/classy-store';

class TodoStore extends ClassyStore {
  items: string[] = [];

  add = (text: string) => {
    this.items.push(text);
  };
}

const todoStore = new TodoStore(); // already a store
```

```typescript
export const ClassyStore: new () => object;
```

- **An arrow-function field is a method**, by the same rule as any function in a field: read through the store, it is one transaction, and a subclass's arrow field that overrides the parent's is one too. See [Which functions are methods](./TUTORIAL.md#which-functions-are-methods)
- **A callback held in a field is compared on a snapshot**, where it is the function you stored: `snapshot(store).onSave === cb`. Read through the store, it is the store's method of it
- **Call an arrow method on the store.** Taken from a snapshot it still writes the store, because its `this` is the store, but one write at a time and not as one transaction
- **A getter that calls an arrow method reads the live store**, because the arrow's `this` is the store. On a snapshot such a getter runs once per snapshot, the first time that snapshot is read, and gives what the store held then: for the snapshot a component renders, that snapshot's own state. An older snapshot read for the first time after a write gives the newer state. So does any snapshot getter that reads a store directly. A getter that reads only `this`, and returns data, keeps its result across snapshots
- **`createClassyStore(new X())`** returns the same store. `instanceof X` and `instanceof ClassyStore` are true on the store and on its snapshots
- **The base class takes no arguments**: `super(value)` is a type error
- **Such a class is reactive wherever it is placed**, in another store or in a list, with no [`PROXYABLE`](#proxyable) marker
- **A constructor runs once per store made.** Under React's `StrictMode`, [`useLocalStore`](#uselocalstorefactory) makes two stores in development, so a constructor that starts a timer starts two. Start timers and listeners from a method called in an effect
- **A `#private` field is never state.** The store cannot see it and a snapshot cannot hold it: a write to it notifies no one, a getter that reads it is not recomputed, and reading that getter on a snapshot throws a `TypeError`. Code that runs on the live store can use one, for example to hold a timer. For private state, use TypeScript's `private` keyword: it is an ordinary field
- **A class that has to extend another class** uses `createClassyStore(new X())` and prototype methods

### `useClassyStore(store, selector?, options?)`

React hook that subscribes to store changes via `useSyncExternalStore`.

```typescript
type UseClassyStoreSelectorOptions<S> = {
  isEqual?: (previous: S, next: S) => boolean;
};
```

**Selector mode:**

```typescript
const count = useClassyStore(myStore, (state) => state.count);
const user = useClassyStore(myStore, (state) => state.user);
const items = useClassyStore(myStore, (state) => state.items);
```

The selector receives a readonly snapshot. Subscription-driven updates compare the selected value using `Object.is` by default, or `options.isEqual`. Parent renders, local state, context, and React's development checks can still render the component independently of this subscription.

**Auto-tracked mode:**

```typescript
const snap = useClassyStore(myStore);
// Access snap.count, snap.user.name, etc.
// Store updates are filtered using tracked property reads
```

Returns a tracking proxy. Properties your component reads are automatically tracked. It is safe for a snapshot that holds a cycle. A read counts whenever it is made: during a render, in a memoized calculation, or later, by a child that opens after its parent rendered. Reads belong to the snapshot object they were made on, for as long as the store reuses it, so a component can render once more than it needs to, but it does not miss a change. Unchanged snapshots and nested tracked values retain their references across parent re-renders.

A tracked value is a proxy around the frozen snapshot, so `structuredClone(state.user)` throws a `DataCloneError`: clone `snapshot(store.user)` instead. Tracking dependencies are held weakly, so cached child proxies do not keep obsolete collection snapshots alive. Applications still own references they explicitly retain, and stores prepared for hydration deliberately retain their initial snapshot while that store remains reachable.

**Custom equality:**

```typescript
import {shallowEqual} from '@codebelt/classy-store';
import {useClassyStore} from '@codebelt/classy-store/react';

const userData = useClassyStore(
  myStore,
  (state) => ({
    name: state.user.name,
    role: state.user.role,
  }),
  {isEqual: shallowEqual},
);
```

**Controlled input timing:**

```tsx
const name = useClassyStore(formStore, (state) => state.name);

return (
  <input
    value={name}
    onChange={(event) => formStore.setName(event.target.value)}
  />
);
```

React subscriptions always notify synchronously, including selector, auto-tracked, and bound hooks. There is no React `sync` option. This lets React observe controlled-field changes during the input event and preserve caret position. Ordinary `subscribe()` callbacks remain batched.

Selectors run after each direct write to a store and once after each store method or array operation, even when React batches the resulting renders.

### `useHistoryStatus(history)`

Use `useClassyStore(store)` for application data. Use `useHistoryStatus(history)` when a component renders undo/redo availability, recording state, or history disposal:

```tsx
import {useHistoryStatus} from '@codebelt/classy-store/react';
import type {HistoryHandle} from '@codebelt/classy-store/utils';

function UndoButton({history}: {history: HistoryHandle}) {
  const {canUndo} = useHistoryStatus(history);
  return (
    <button disabled={!canUndo} onClick={history.undo}>
      Undo
    </button>
  );
}
```

The hook accepts the `HistoryHandle` returned by `withHistory(store)` and returns `HistoryStatus`: `canUndo`, `canRedo`, `isPaused`, and `isDisposed`. It updates even when store data stays unchanged, such as when recording is paused. Creating or using history does not require the hook.

### `usePersistStatus(handle)`

Use `usePersistStatus(handle)` when a component renders persistence hydration, expiry, disposal, or errors:

```tsx
import {usePersistStatus} from '@codebelt/classy-store/react';
import type {PersistHandle} from '@codebelt/classy-store/utils';

function PersistenceBadge({handle}: {handle: PersistHandle}) {
  const {isHydrated, lastError} = usePersistStatus(handle);
  if (lastError) return <span>Persistence failed: {lastError.operation}</span>;
  return <span>{isHydrated ? 'Ready' : 'Restoring…'}</span>;
}
```

The hook accepts the `PersistHandle` returned by `persist(store, options)` and returns `PersistStatus`: `isHydrated`, `isExpired`, `isDisposed`, and `lastError` (`{error, operation}` or `null`). `isHydrated` means a hydration attempt settled; inspect `lastError` for a reported failure. Configuring persistence and calling its methods do not require the hook.

Both hooks return readonly status snapshots whose identity stays stable until a status field changes. They share an internal subscription implementation. Status listeners run synchronously when status changes; ordinary store subscriptions, including history recording, remain batched. Unmounting a status consumer removes its listener without disposing the handle.

Outside React, both handles provide framework-neutral status methods: `getSnapshot()`, `getServerSnapshot()`, and `subscribe(listener)`, which returns listener cleanup.

For SSR, handles expose their initial status through `getServerSnapshot()` and React catches up with live status after hydration. Construct request-scoped handles and matching client handles with the same initial status; keep persistence side effects in the provider lifecycle described in [React store scoping](./REACT_SCOPING.md).

### `prepareStoreForHydration(store)`

Captures the initial snapshot for server rendering and client hydration, returning the same mutable store proxy:

```ts
import {createClassyStore} from '@codebelt/classy-store';
import {prepareStoreForHydration} from '@codebelt/classy-store/react/server';

const store = prepareStoreForHydration(
  createClassyStore(new ProfileStore(initialData)),
);
```

Call on each request's store and its client counterpart using matching initial data, before rendering or starting persistence. Direct and bound hooks hydrate from the captured snapshot even if persistence updates the live store before a Suspense boundary hydrates. After hydration they read current state normally.

Preparation is idempotent, retains the first snapshot for the store's lifetime, and applies to the exact proxy passed in. Client-only apps need no preparation. See [React SSR and hydration](./REACT_SSR.md) for streaming, request isolation, nested proxies, and snapshot leaf semantics.

Import the preparation helper from `@codebelt/classy-store/react/server` on both the server and client. It does not import React hooks; the separate `/react` hooks entry is marked `use client`. See [Next.js App Router](./REACT_NEXT.md) for production package boundaries and navigation patterns.

### `useLocalStore(factory)`

Creates a component-scoped reactive store from the factory's return value. Return a fresh instance for each mount to isolate components. A factory that returns the same object shares its proxy across mounts. Unmounting releases React's reference, and the store can be collected once other owners release it.

```tsx
import {useLocalStore, useClassyStore} from '@codebelt/classy-store/react';

class CounterStore {
  count = 0;
  increment() {
    this.count++;
  }
}

function Counter() {
  const store = useLocalStore(() => new CounterStore());
  const count = useClassyStore(store, (state) => state.count);

  return <button onClick={() => store.increment()}>Count: {count}</button>;
}
```

Subsequent re-renders reuse the same store instance. Keep the factory pure: React StrictMode can invoke the initializer more than once in development.

For a shared subtree, use the [typed context and lifecycle example](./REACT_SCOPING.md). It covers independent and nested instances, explicit resets with React keys, effect cleanup, persistence, and SSR. `useLocalStore` owns the instance reference; application side effects still need cleanup in their effects.

> See the [Local Stores](./TUTORIAL.md#local-stores) section in the Tutorial for persistence patterns and more examples.

[Open local counter example →](/examples/use-local-store/)

### `createStoreHook(store)`

Creates a pre-bound React hook for a specific store proxy. Eliminates the boilerplate of writing a typed wrapper around `useClassyStore` for every store instance.

```tsx
import {createClassyStore} from '@codebelt/classy-store';
import {createStoreHook} from '@codebelt/classy-store/react';

class CatalogPageStore {
  items: string[] = [];
  loading = false;

  get count() {
    return this.items.length;
  }

  addItem(item: string) {
    this.items.push(item);
  }
}

const catalogStore = createClassyStore(new CatalogPageStore());
export const useCatalogStore = createStoreHook(catalogStore);
```

The returned hook supports both selector mode and auto-tracked mode — identical to `useClassyStore`, but with the store already bound:

```tsx
// Selector mode
function ItemCount() {
  const count = useCatalogStore((state) => state.count);
  return <span>{count} items</span>;
}

// Auto-tracked mode
function ItemList() {
  const snap = useCatalogStore();
  return (
    <ul>
      {snap.items.map((item) => (
        <li key={item}>{item}</li>
      ))}
    </ul>
  );
}

// Custom equality
import {shallowEqual} from '@codebelt/classy-store';

function Summary() {
  const data = useCatalogStore(
    (state) => ({count: state.count, loading: state.loading}),
    {isEqual: shallowEqual},
  );
  return <div>{data.loading ? 'Loading...' : `${data.count} items`}</div>;
}
```

Validates at creation time — throws `[not-a-store]` if the argument is not a store proxy.

### `snapshot(store)`

Reads a snapshot with frozen copies of the root state, nested plain objects, arrays, and reactive collections, cached by store version with structural sharing. Opaque leaves such as native `Map`, `Set`, `Date`, functions, and other nested class instances retain their references. New objects returned by computed getters are cached but not automatically frozen. Treat all results as readonly; see [snapshot semantics](./TUTORIAL.md#snapshots).

A snapshot of a class instance is an instance of the class: `instanceof` and `constructor` give the class. Its class getters are not own keys: they sit, memoized, on one object per class that inherits from the class prototype, so `Object.getPrototypeOf(snapshot)` is that object for a class with a getter. A spread or a serialised snapshot (`{...snap}`, `JSON.stringify`, `structuredClone`) carries data, not computed values; name a computed value to copy it. A getter of an object literal stays an own accessor of the snapshot, listed where the store lists it. A snapshot of a reactive collection does not list `size`; `snap.size` reads it. Inside a snapshot getter `this` is the frozen snapshot, read through a tracker: it has the store's keys, and is an instance of the class.

Taking a snapshot runs no getter; a getter runs when it is read. Getters on one snapshot share one memo, so a getter that two others read runs once per snapshot. The result is kept on later snapshots while what the getter read is unchanged. That needs a result that is data: one that is a function or `this`, or a plain object or array that holds a function, an accessor or `this`, can read more after the getter has returned, so it is made once per snapshot and its reference changes with every write to the store. Write a lookup such as `isSelected(id)` as a method instead of a getter that returns a function. A function inside another kind of result, such as a `Map` or a class instance, is not looked for: read what it needs before you make it. A second `snapshot()` with no write in between returns the same object. A named property of an array is not in the snapshot. A store that refers to itself gives a frozen snapshot with the same cycle in it, and everything on the cycle gets a new snapshot on every write to any part of it; see [Keep mutations inside the proxy](./TUTORIAL.md#keep-mutations-inside-the-proxy).

In development only, when a field of your object has changed without a write through the store, `snapshot()` logs it once with `console.warn` and the code [`lost-write`](./ERRORS.md#lost-write).

```typescript
import {snapshot} from '@codebelt/classy-store';

const snap = snapshot(myStore);
// Copied objects and arrays are frozen; mutate the store, not its snapshot.
// Structural sharing: unchanged sub-trees === previous snapshot
```

[Open snapshots example →](/examples/snapshots/)

### `subscribe(store, callback, options?)`

Returns an unsubscribe function. The callback receives no arguments; read the store or take a snapshot inside it. By default the callback runs in a microtask, and the writes made before that microtask runs give one call. With `{sync: true}` it runs before the write returns: after each direct write, and once after each store method, setter call or array operation.

A subscription observes the subtree of the proxy it is given. Pass a store to observe all of it, or a nested proxy such as `store.user` to observe only that object and what it contains; a change to a sibling field does not notify it. The subscription follows the object itself, so it keeps working when the object moves to another field or another store. A subscription on an object that has left the store lasts while you hold the store, the object or the unsubscribe function.

Each call is its own registration. Subscribing the same callback twice produces two notifications per change, and each returned function removes only its own registration. Once its unsubscribe function has been called, the library keeps no strong reference to the callback, in a runtime that has `WeakRef`.

Subscribers are called in rounds, in the order they subscribed. A subscriber hears only writes made after `subscribe()` returned, and none after its unsubscribe function returned, also when it is removed or added by another subscriber in the middle of a round: a subscriber added during a round hears the next change, not the one in flight.

A write made inside a subscriber is applied at once, so reads through the store are current, and is delivered in a round of its own after the round that is running: before the outermost write returns for `{sync: true}`, and in the same microtask for the default. That covers every store, so a synchronous subscriber of store A that writes store B makes B current at once, and B's subscribers hear of it a round later. Inside one round, a framework binding of B may therefore still show the old value of B. A subscriber hears of its own write once, so one that corrects state must stop writing once the state is right:

```typescript
subscribe(
  store,
  () => {
    if (store.copy !== store.source) store.copy = store.source;
  },
  {sync: true},
);
```

Delivery stops after 100 rounds, for a subscriber that writes on every call or subscribers that write to each other. It is reported once with `console.error` and the code [`delivery-loop`](./ERRORS.md#delivery-loop), the store keeps the writes, and the subscribers that were waiting are called at the next write to the object they observe.

A subscriber's error is caught and logged with `console.error`, as it was thrown. The write stays applied, the other subscribers of the round are called, the subscriber stays subscribed, and the code that wrote is not told: a direct write does not throw, and a store method or `batch()` returns its value or throws its own error. The rejection of an `async` subscriber is caught and logged the same way; it is not awaited. If `console.error` itself throws, as in a test setup that fails on console output, the round goes on and the writer is still not told.

```typescript
import {subscribe} from '@codebelt/classy-store';

const unsub = subscribe(myStore, () => {
  console.log('Store changed');
});

const unsubSync = subscribe(
  myStore,
  () => {
    console.log('Store changed synchronously');
  },
  {sync: true},
);

// When the listeners are no longer needed:
unsub();
unsubSync();
```

### `batch(run)`

Runs `run` and notifies synchronous subscribers once, when it returns or throws, instead of once per write. Every framework adapter subscribes synchronously, so this is what keeps a loop of direct writes from re-reading the store on each iteration. Returns whatever `run` returns.

```typescript
import {batch} from '@codebelt/classy-store';

batch(() => {
  for (const row of incoming) {
    listStore.items.push(row);
  }
  listStore.loadedAt = Date.now();
}); // subscribers are notified once, here
```

Store methods and array methods on store state are transactions already, so `batch()` is only needed for writes made directly on the store outside a method. Calls nest, including with store methods; the outermost one notifies. Reads inside the callback see every write made so far.

Only synchronous writes are grouped, so the callback must not return a promise. Its type refuses one, with a message that says why: `batch(async () => { ... })` and `batch(() => { store.loading = true; return save(); })` do not compile; start `save()` outside the callback. At run time a native `async` function, such as one passed from JavaScript or held under a `() => void` type, throws a `TypeError` with the code [`batch-async`](./ERRORS.md#batch-async) before it is called, so nothing is written. A callback that returns a promise without being `async` is accepted at run time and groups its synchronous writes. An `async` function that a build step compiled to a generator is not seen by that check. A wrapper generic over the result of `batch()` needs a cast. Ordinary `subscribe()` callbacks are batched in a microtask regardless. [Batching and transactions](./TUTORIAL.md#batching-and-transactions)

### `shallowEqual(a, b)`

Use `shallowEqual` for selectors that return a new array, record, or collection on each call. It compares primitives with `Object.is` and arrays by length, occupied indices, and element values. A hole differs from an explicit `undefined` element.

Two values with different prototypes are never equal, so an array never equals a record and a class instance never equals a plain object with the same fields. Within one kind:

- **Records and class instances** compare enumerable string-key counts, then each key from the first for own membership and an `Object.is`-equal value in the second. If keys differ in enumerability, the result can depend on argument order. Symbol keys are not compared.
- **`Date`** values are equal when they hold the same instant.
- **`Map`** and **`Set`** are equal when they have the same size and members; map values are compared with `Object.is`.
- **Any other object with no enumerable keys**, such as a `RegExp`, an `Error` or a `Promise`, is equal only to itself, because its state is not visible to the comparison.

[Compare selectors with shallowEqual →](/examples/shallow-equal/)

### `PROXYABLE`

A symbol that lets a class of your own be deeply reactive when its instances are nested in a store. Without it, a nested class instance is an opaque value, like a `Date`.

```typescript
import {createClassyStore, PROXYABLE} from '@codebelt/classy-store';

class Todo {
  static [PROXYABLE] = true;
  done = false;

  toggle() {
    this.done = !this.done;
  }
}

const store = createClassyStore({todos: [new Todo()]});
store.todos[0].toggle(); // notifies subscribers of `store`
```

Instances are proxied like plain objects, their getters are memoized, and their snapshots are instances of the class. The class passed to `createClassyStore()` itself needs no marker, and neither does a class that extends [`ClassyStore`](#classystore). `static [PROXYABLE] = false` keeps instances opaque on purpose, which is also the default. An instance of a subclass of `Array` is stored and snapshotted as an array whatever its marker: it is proxied as any array is, and its snapshot is a plain frozen array, without its class or the class's getters. [Reactive nested classes](./TUTORIAL.md#reactive-nested-classes)

### `reactiveMap<K, V>(initial?)`

Creates a reactive Map-like collection backed by a plain array. Use inside a `createClassyStore()` for full reactivity. Import from `@codebelt/classy-store/collections`.

```tsx
import {createClassyStore} from '@codebelt/classy-store';
import {reactiveMap} from '@codebelt/classy-store/collections';
import {useClassyStore} from '@codebelt/classy-store/react';

class UserStore {
  users = reactiveMap<string, {name: string; role: string}>();

  addUser(id: string, name: string, role: string) {
    this.users.set(id, {name, role});
  }

  removeUser(id: string) {
    this.users.delete(id);
  }
}

const userStore = createClassyStore(new UserStore());

function UserList() {
  const users = useClassyStore(userStore, (state) => state.users);
  return (
    <ul>
      {[...users].map(([id, user]) => (
        <li key={id}>
          {user.name} ({user.role})
        </li>
      ))}
    </ul>
  );
}
```

Supports: `.get()`, `.set()`, `.has()`, `.delete()`, `.clear()`, `.size`, `.keys()`, `.values()`, `.entries()`, `.forEach()`, `for...of`.

### `reactiveSet<T>(initial?)`

Creates a reactive Set-like collection backed by a plain array. Use inside a `createClassyStore()` for full reactivity. Import from `@codebelt/classy-store/collections`.

```tsx
import {createClassyStore} from '@codebelt/classy-store';
import {reactiveSet} from '@codebelt/classy-store/collections';
import {useClassyStore} from '@codebelt/classy-store/react';

class TagStore {
  tags = reactiveSet<string>();

  addTag(tag: string) {
    this.tags.add(tag);
  }
}

const tagStore = createClassyStore(new TagStore());

function TagList() {
  const tags = useClassyStore(tagStore, (state) => state.tags);
  return (
    <ul>
      {[...tags].map((tag) => (
        <li key={tag}>{tag}</li>
      ))}
    </ul>
  );
}
```

Supports: `.add()`, `.has()`, `.delete()`, `.clear()`, `.size`, `.keys()`, `.values()`, `.entries()`, `.forEach()`, `for...of`.

> **Note:** `reactiveMap()` and `reactiveSet()` are not native `Map`/`Set` instances. Their lookups are linear on live state, a snapshot answers `has()` and `get()` from an index, and their identity and iterator behavior differ; see [collection behavior](./REACTIVE_COLLECTIONS_TUTORIAL.md#collection-behavior). `instanceof Map` / `instanceof Set` returns `false`.

### `Snapshot<T>`

TypeScript utility type that marks object properties readonly and maps mutable arrays to readonly arrays. A tuple stays a tuple: `Snapshot<[string, number]>` is `readonly [string, number]`, with its optional and rest elements. Primitive and function types, dates, regular expressions, errors, native maps and sets, weak collections, and promises pass through unchanged. Other class types receive readonly properties even when their instances remain opaque at runtime. Methods keep their signatures, except on a reactive collection: `Snapshot<ReactiveMap<K, V>>` is [`ReactiveMapSnapshot<K, V>`](#reactivemapsnapshotk-v-and-reactivesetsnapshott) and `Snapshot<ReactiveSet<T>>` is `ReactiveSetSnapshot<T>`, which have no mutators. Call mutating methods on the live store. See the runtime [snapshot semantics](#snapshotstore).

```typescript
import type {Snapshot} from '@codebelt/classy-store';

type MyStoreSnap = Snapshot<MyStore>;
// All properties are readonly, arrays become ReadonlyArray, tuples stay tuples.
```

### `ReactiveMapSnapshot<K, V>` and `ReactiveSetSnapshot<T>`

The snapshot types of a reactive collection, exported as types from `@codebelt/classy-store/collections`. They have `size`, the queries (`get` and `has`) and the iterators (`keys`, `values`, `entries`, `forEach`, `for...of`), over snapshots of the members, and no `set`, `add`, `delete` or `clear`. `get` and `has` take a key or a snapshot of it. The backing arrays `_entries` and `_items` are read-only members.

```typescript
import type {ReactiveMapSnapshot} from '@codebelt/classy-store/collections';

function countDone(todos: ReactiveMapSnapshot<string, {done: boolean}>) {
  return [...todos.values()].filter((todo) => todo.done).length;
}
```

A subclass of a reactive collection works at run time, and its snapshot type is the one of the collection it extends: its own members are not in it.

At run time, `set`, `add`, `delete` and `clear` throw a `TypeError` [`[frozen-collection]`](./ERRORS.md#frozen-collection) when called on a snapshot, through the tracking proxy of the React hook, or on a collection you froze and placed in a store. They throw even when the call would change nothing, and nothing is written.

## Collections (`@codebelt/classy-store/collections`)

Reactive Map and Set types are available via a separate entry point:

```typescript
import {reactiveMap, reactiveSet} from '@codebelt/classy-store/collections';
```

## Utilities (`@codebelt/classy-store/utils`)

Tree-shakeable utilities are available via a separate entry point:

```typescript
import {
  persist,
  devtools,
  subscribeKey,
  withHistory,
} from '@codebelt/classy-store/utils';
```

### `persist(store, options)`

Persist store state to storage with transforms, versioning, migration, cross-tab sync, and SSR support. The default property selection excludes getters and methods; an explicit `properties` list should contain writable data fields.

```typescript
import {persist} from '@codebelt/classy-store/utils';

const handle = persist(todoStore, {name: 'todo-store', storage: localStorage});

// When this store's owner no longer needs persistence:
handle.dispose();
```

`onError(error, operation, handle)` receives each report, with the handle as
its third argument so it can call `clear()`. Without it, each report is one
`console.error` call with the code `persist-failed`. A stored record the
handle cannot use is reported as `'parse'`; see the [error codes](./ERRORS.md).

> See the [Persist Tutorial](./PERSIST_TUTORIAL.md) and [Persist Architecture](./PERSIST_ARCHITECTURE.md).

### `devtools(store, options?)`

Connect a store to Redux DevTools for state inspection and time-travel debugging.

```typescript
import {devtools} from '@codebelt/classy-store/utils';

const connection = devtools(myStore, {name: 'MyStore'});

// When the connection is no longer needed:
connection.dispose();
```

Returns a `DevtoolsHandle`. `dispose()` disconnects from the extension and stops observing the store; calling it again does nothing. When the extension is missing or `enabled` is `false`, the handle is inert. `enabled` defaults to on only where `process.env.NODE_ENV` is not `'production'`, read by Node or Bun or replaced by a bundler, and to off where there is no `process` and nothing replaced the expression; `true` turns it on in any build. The extension receives every state, so a store with secrets passes `enabled: false`.

> See the [DevTools Tutorial](./DEVTOOLS_TUTORIAL.md).

### `subscribeKey(store, key, callback, options?)`

Subscribe to changes on a single property, comparing snapshot values with `Object.is`. Notifications are batched by default; pass `{sync: true}` as the fourth argument to observe each change immediately. Returns listener cleanup.

```typescript
import {subscribeKey} from '@codebelt/classy-store/utils';

const unsub = subscribeKey(store, 'theme', (value, prev) => {
  console.log(`Theme: ${prev} → ${value}`);
});
```

> See the [subscribeKey Tutorial](./SUBSCRIBE_KEY_TUTORIAL.md).

### `withHistory(store, options?)`

Adds undo and redo with a bounded history of snapshots. Recording uses a batched subscription, so consecutive writes in the same turn produce one entry. `undo()` first records an edit that has not been recorded yet, so it always steps back over the latest change.

```typescript
import {createClassyStore} from '@codebelt/classy-store';
import {withHistory} from '@codebelt/classy-store/utils';

const store = createClassyStore({count: 0});
const history = withHistory(store, {limit: 100});
store.count = 1;
history.undo(); // count is 0
history.redo(); // count is 1
history.dispose();
```

Restoring an entry makes the store's data fields match it, in one transaction. It goes down into nested objects and arrays and writes only what differs: a field the entry does not have is deleted, an unchanged branch is left untouched, so selectors reading it do not re-run, and an object that is still live is put back and restored in place, so a row a component holds and every untouched row stay the objects they were. An object that was frozen, sealed or given a read-only key after the entry, and would refuse a write, is replaced by an unlocked copy. When the store itself would refuse, `undo()` and `redo()` throw a `TypeError` with the code [`restore-locked`](./ERRORS.md#restore-locked) before anything is written, and the history does not move.

> See the [withHistory Tutorial](./HISTORY_TUTORIAL.md).

## What 1.x keeps

The signatures on this page, and the behaviour this page and the guides it links to describe, change only in a major release. A 1.x release may add exports and error codes; it renames and removes none. The codes are listed in [Errors and warnings](./ERRORS.md), and [Versioning and deprecation](./VERSIONING.md) says what each kind of release may change and how an API is deprecated.

What these pages do not describe is unspecified, and may change in a minor release. So is the following, even where a guide says what it does today:

- The order in which different objects, owners and stores are notified of one write.
- How calls nest when a subscriber writes, where the microtask of a batched round falls among your own microtasks, and what a framework binding of another store shows inside one delivery round.
- Where a subscriber's error is reported, and the text of an error message after its code.
- Whether a getter runs more often than it needs to stay correct, and whether an error a getter threw is cached.
- What a getter does that writes to another object of its own store: a child, a parent or the root.
- What a prototype changed after its first read through a store does.
- What a function read from a snapshot does when it is called.
- An assignment to a snapshot. A key that only a class setter defines reaches that setter, which runs with the snapshot as `this` and fails on its write.
- What reflection hands out: `Object.getOwnPropertyDescriptor(store, key)` and `structuredClone(store)`.
- Anything done through your object behind a store, such as a property made read-only there after the store handed out its method, and a write to the backing array of a reactive collection.
- A store made from a function or from a typed array.
- Behaviour in a runtime without `WeakRef` or `FinalizationRegistry`, beyond working.

## React Compiler compatibility

Direct and bound hooks work in compiled consumers with either selectors or auto-tracking. The regression matrix compiles consumer components with React Compiler 1.0 using default inference, then runs them against the packed library on React 18.0, 18.3, 19.0, and 19.3. Fixtures must report successful compilation with memo slots; silently skipped components fail the checks. The library does not require a `"use no memo"` directive or custom compiler configuration.

Auto-tracking retains every read made on a snapshot object while that object is reused, including structurally shared children. This protects dependencies inside cached helpers, array calculations, and memoized children. After a conditional branch changes, or a suspended render is abandoned, an earlier read can still trigger an extra render until that snapshot object's identity changes. Use an explicit selector when exact selected-value equality matters.

Read render data through `useClassyStore` or a bound hook. The original store proxy remains mutable and is intended for actions; reading it directly during render does not subscribe the component. Configure the compiler target for your React version; React 18 apps need the compiler runtime described in [React's target documentation](https://react.dev/reference/react-compiler/target).

Run `bun run test:react:compiler` for the installed-package matrix and `bun run test:browser` for compiled controlled inputs and memoized children in Chromium, Firefox, and WebKit.

## When to use each mode

| Mode                                                       | Best for                                         | How it works                                         |
| ---------------------------------------------------------- | ------------------------------------------------ | ---------------------------------------------------- |
| `useClassyStore(store, selector)`                          | Derived values, primitives, specific slices      | Selector runs on snapshot, compared with `Object.is` |
| `useClassyStore(store)`                                    | Components reading many props, rapid prototyping | `proxy-compare` tracks reads automatically           |
| `useClassyStore(store, selector, {isEqual: shallowEqual})` | Selectors returning new objects/arrays           | Shallow comparison prevents unnecessary re-renders   |
| `useClassyStore(store, selector)`                          | Controlled form fields                           | Always notifies React during the input event turn    |
