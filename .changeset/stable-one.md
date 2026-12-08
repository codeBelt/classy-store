---
"@codebelt/classy-store": major
---

Release 1.0.0, the first stable version. The public API and its behavior are now covered by semantic versioning.

**Breaking changes**

- Store methods and array operations are transactions. Synchronous subscribers, including every framework adapter, are notified once when the outermost call returns instead of once per property write. A `sort` or `unshift` on a long list is now one notification and one snapshot.
- `subscribe()` on a nested proxy observes only that proxy's subtree. It no longer fires for sibling changes.
- Each `subscribe()` call is an independent registration; subscribing the same callback twice yields two subscriptions.
- A frozen object held in a store is an immutable value, kept by reference and never proxied. That covers any object you freeze, a snapshot assigned into a store, and one read through React's auto-tracked hook. Reading a nested object through a frozen object no longer throws.
- `persist`: hydration is per field. A stored field is restored unless that same field was edited locally while the read was in flight, and a local edit can no longer overwrite the stored record before it is restored. Stored data whose version differs is ignored unless `migrate` is provided.
- `shallowEqual` returns `false` for values with different prototypes, compares dates by instant and maps and sets one level deep, and no longer treats arbitrary key-less objects as equal.
- `devtools()` returns a handle with `dispose()` instead of a function, and no longer declares anything on the global `Window` type.
- Angular: `injectStore` is renamed `injectClassyStore`.
- Solid: the adapter requires Solid 2 (`solid-js@^2.0.0`).
- Every error message now reads `@codebelt/classy-store [code]: facts`, with a stable code such as `[not-a-store]` or `[getter-cycle]`; the adapters' messages share that prefix. Match on the code, not the text after it. The documentation's "Errors and warnings" page lists every code.
- Which functions are methods. Every function on an object's prototype chain is a method except `constructor`, and so is a function an object holds in its own field when you read it through the store: an arrow function, a shorthand method, a `function`, a generator, an `async` or a bound function. A method is bound to the store that holds it and each call is a transaction. A class, a built-in constructor such as `Date`, a frozen function, a store and a function in an array are read back as themselves, so `indexOf` finds a function in a list, a class keeps its static members, and `store.constructor` is the class. An array method is the same function on every read, and an object has one method per function, named after the key it was first read under. Writing a method back stores the function it wraps, so `store.f = store.f` is no change. A getter that calls a function held in a field sees it replaced. The store never writes a method into your objects or snapshots.
- `Object.defineProperty` on a store is a write. Subscribers hear a definition that changes a value, a getter, the kind of property or whether it is enumerable, and the next snapshot has it. `Object.freeze(store)` still works and notifies no one.
- A class's prototype is read once per key and remembered. Changing a prototype after its first read through a store (hot reloading, test doubles, patching a class) is unspecified; the API reference lists what happens today.
- A plain object from another realm, made in an iframe or a Node `vm` context, is state like any other plain object: writes to it notify, and a snapshot holds a frozen copy of it where it held the object itself.
- A getter must not write to the object it is computed on. An assignment, a `delete` or a definition on the getter's own object while it runs, also through a method the getter calls, throws a `TypeError` with the code `[getter-write]` that names the field, on the live store and on a snapshot, in strict code and in code that is not strict, and nothing is written. A snapshot getter used to drop such a write without a word. While a snapshot getter runs, a write that reaches the live object it was taken from, through a reference to the store or a method called on it, throws the same way, where it used to write the store and notify its subscribers during a render. A getter that filled a cache field on its own store used to work on the store and failed in every adapter; move the write into a method. A write to another store or to a child object, and a store built inside a getter, are allowed.

**Other changes**

- `withHistory`: undo and redo remove top-level fields that the restored entry lacks, `undo()` steps back over an edit made in the same tick, and unchanged fields keep their identity.
- `includes`, `indexOf` and `lastIndexOf` on a list in a store find an object by the object you pushed, its proxy or a snapshot of it, and search the raw list instead of reading every element through the store. A snapshot kept in a list as a value is found only by itself, as in a plain array.
- Snapshot getters that read other getters stay memoized at every level from one snapshot to the next, and a cycle of snapshot getters throws the `[getter-cycle]` error, as on the live store, where it overflowed the stack.
- A live getter that reads a property the object does not have is memoized like any other, instead of running on every read. A getter that reads another getter runs again only when that getter's result changed, so reading a chain of getters from the top runs only the levels whose input changed, and getters arranged as diamonds are checked once each, not once per path. A read of a cached getter costs the same however many properties it read, until something below its object is written.
- A getter that reads another getter which throws records that read, on the live store and on snapshots, so a getter that catches the error leaves its fallback once the cause is gone. Whether an error is cached is unspecified.
- A live getter that asks `key in this` or lists the keys of `this` (`Object.keys`, `Object.entries`, `for...in`, a spread) runs again when a key is added or deleted, or a definition changes whether a key is enumerable, where it kept its first answer. An own-property check inside a getter (`Object.hasOwn`, `hasOwnProperty`, `Object.getOwnPropertyDescriptor`) is still not tracked: use `key in this`.
- A delete of a key the object does not have notifies no one and keeps the snapshot.
- The store keeps your objects in your objects, never its proxies, so a store placed in another by the object it was made from stays connected, and an object inside a container frozen through the store stays reactive.
- Reading an object below a container that has left the store no longer hangs. A subscription on an object that left the store lasts while you hold the store, the object or the unsubscribe function.
- Reactive collections compare keys and values by identity, so a plain object works as a key whether it is given raw, as a store proxy or as a snapshot. Lookups scan the raw backing array.
- `batch(run)` is exported to group direct writes made outside a store method into one synchronous notification.
- `PROXYABLE` is exported so a class can opt into nested reactivity with `static [PROXYABLE] = true`.
- The package declares `engines.node >= 22` and exports `./package.json`.
