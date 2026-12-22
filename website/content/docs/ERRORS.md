---
title: "Errors and warnings"
description: "Every code the library puts in an error or a report, what it means, and what to do."
---

Every error the library throws, and every report it logs, starts with the same
prefix and a code:

```text
@codebelt/classy-store [getter-cycle]: total → subtotal → total
```

The code is stable: a code is never renamed or reused, so a test or a log
filter can match on it. The text after the code gives the names from your
own code that the error is about, and it may change in any release. There is
no error subclass and no `code` property; match on the message.

## `getter-cycle`

Two or more getters read each other in a cycle, on the store or on a
snapshot. The text is the path, for example `total → subtotal → total`. The
getters in the cycle throw; every other getter keeps working.

Break the cycle: compute one of the values from fields, not from the other
getter.

## `getter-write`

A getter wrote to the object it is computed on while it ran, on the store or
on a snapshot: an assignment, a `delete` or a definition through `this`, or a
method the getter called that writes that object. It is a `TypeError`, and
the text is the field. Nothing is written and no subscriber is told.

A getter computes a value; it must not change the store it reads. Move the
write into a method, and call that method before you read the getter. To
cache work across reads, rely on the getter's own memoization instead of a
cache field. A write to another store, and building a store inside a getter,
are allowed.

## `frozen-collection`

`set()`, `add()`, `delete()` or `clear()` was called on a reactive collection
that is frozen: a collection read from a snapshot, the same read through the
tracking proxy of the React hook, or a collection you froze with
`Object.freeze()` and placed in a store. It is a `TypeError`, and the text is
the method. It is thrown even when the call would change nothing, such as
`delete()` of a missing key. Nothing is written and no subscriber is told.

Call the method on the collection in the store, for example
`store.tags.add('urgent')`, not on `snapshot(store).tags` or the value a hook
returned. A collection you froze yourself stays read-only: replace the field
with a new collection to change it.

## `not-a-store`

A function that needs a store was given something else: `snapshot()`,
`subscribe()`, `subscribeKey()`, `prepareStoreForHydration()`, a hook of
`createStoreHook()`, and every framework adapter, as well as `persist()`,
`withHistory()` and `devtools()`, which call `snapshot()` or `subscribe()`.

Pass the proxy that `createClassyStore()` returned, or a nested object read
from it, not the object you passed to `createClassyStore()` or a snapshot.

## `delivery-loop`

Logged once with `console.error`, where a subscriber's error is logged, when
delivery to subscribers reached 100 rounds: a subscriber wrote to the store
each time it was called, or subscribers of two stores wrote to each other. A
write made inside a subscriber is delivered in a round after the one that is
running, so a loop never ends on its own. The store keeps every write. The
subscribers that were waiting are called at the next write, and nothing is
thrown to the code that wrote.

Make the subscriber stop writing once the state is right, for example
`if (store.copy !== store.source) store.copy = store.source`. A subscriber
hears of its own write once, so the loop ends at the first call that writes
nothing. For a value that follows other fields, a getter is often simpler.

## `batch-async`

`batch()` was given a native `async` function. It is a `TypeError`, thrown
before the function is called, so nothing is written. `batch()` groups only
the writes made before its callback returns, and an `async` function returns
at its first `await`: the writes after it would each notify on their own,
after `batch()` returned. An `async` method read from a store is refused the
same way. TypeScript refuses such a callback already; this check catches one
held under a type that hides it, such as `() => void`, or passed from
JavaScript.

Make the writes in two synchronous steps, and await between them:

```ts
batch(() => {
  store.loading = true;
});
const data = await load();
batch(() => {
  store.data = data;
  store.loading = false;
});
```

A store method does the same: an `async` method is a transaction up to its
first `await`.

## `restore-locked`

`undo()` or `redo()` of `withHistory()`, or a DevTools time-travel jump, would
have to make a write the store itself refuses: a key to add when the store was
made non-extensible, a read-only key whose value differs, or a key that cannot
be deleted, for example after `Object.freeze(store)`. It is a `TypeError`,
thrown before anything is written; the history does not move, and no
subscriber is told. `devtools()` logs it with `console.error` instead of
throwing.

A nested object locked the same way does not cause it: it is replaced by an
unlocked copy. Lock the store after you stop using history on it, or keep the
locked data in a nested object.

## `vue-no-scope`

The Vue `useClassyStore()` was called with no active effect scope, so its
listener could never be removed.

Call it inside `setup()`, or inside `effectScope().run()` and stop that scope
when you are done.

## `vue-readonly`

A value was written to the ref that the Vue `useClassyStore()` returned. It is
a `TypeError`. The ref holds a frozen snapshot of the store, so a write to it
could change nothing.

Change the store through its methods; the ref shows the change at its next
read.

## `solid-no-owner`

The Solid `useClassyStore()` was called with no live owner, so its listener
could never be removed.

Call it inside a component, or inside `createRoot()`.

## `angular-no-context`

`injectClassyStore()` was called outside an injection context without an
`injector` option, or found an injection context or an injector that is
already destroyed. It is thrown in development and production builds alike.

Call it in a constructor, a field initializer or a factory that runs in a
live injection context, or pass a live injector:
`injectClassyStore(store, {injector})`.

## `persist-disposed`

`save()`, `clear()` or `rehydrate()` was called on a `persist()` handle after
`dispose()`. The text is the handle's storage key. A disposed handle reads,
writes and schedules nothing.

Call `persist()` again for a new handle.

## `persist-option`

`persist()` was called with an option it cannot honour, and threw a
`TypeError` before reading or writing anything. The text names the option or
the key:

- a key in `properties` that is `__proto__`, `constructor` or `prototype`,
  a getter or setter, or a method; or an entry that is not a string key;
- a transform in `properties` without both `serialize` and `deserialize`
  functions (the text is `properties`);
- a `version` that is not a finite number of 0 or more;
- a `migrate` that is a native `async` function.

List data fields only; for a getter and setter pair, list the field the
setter writes. Give `version` a number such as `0`, `1` or `1.1`. Make
`migrate` synchronous and return a plain object.

## `persist-failed`

Logged with `console.error`, in every build, for each report of a `persist()`
handle that has no `onError`. The first argument reads
`@codebelt/classy-store [persist-failed]: <operation> "<key>"`, where the
operation is `'read'`, `'write'`, `'remove'` or `'parse'`; the second is the
error, which may carry one of the codes below or be the value your storage
or callback threw.

Pass `onError` to handle reports yourself; it replaces this default. It
receives the handle as its third argument, so it can call `clear()`.

## `persist-invalid`

A stored record that parses but holds nothing a release could use: an
envelope that is not an object, a `state` that is not a plain object, a
`version` that is not a finite number of 0 or more, an `expiresAt` that is
neither a number, `null` nor missing, or a record whose restore was rolled
back: nested too deep for the engine to copy or snapshot, or one whose write
threw. It is an `Error` reported as
`'parse'`; the text is the storage key. The store keeps its state, and the
next save replaces the record.

Nothing needs to be done unless the record should have been readable: check
what wrote it.

## `persist-newer`

A stored record has a version above the handle's `version`: a newer build of
the application wrote it, in another tab or before a rollback. It is an
`Error` reported as `'parse'`; the text is the storage key. `migrate` is not
called, and the handle does not write while the record is there, so the
newer build's data is kept. `save()` rejects with the same error.

The handle writes again after `clear()`, after a `rehydrate()` that restores
a record or finds none, and when another tab replaces or removes the record.
To give up the newer data, call `handle.clear()` from `onError`.

## `persist-not-plain`

`migrate` or `merge` returned a promise or another thenable, or a value that
is not a plain object. It is an `Error` reported as `'parse'`; the text is
the storage key. A rejection of the returned promise is handled, so none is
left unhandled. The handle does not write while the record is there, so a
corrected release can still read it.

Return a plain object, synchronously. `migrate` cannot be `async`: do the
asynchronous work before `persist()` is called.

## `persist-unread`

`save()` was called on a `persist()` handle before its first read had
settled: with `skipHydration` before the first `rehydrate()`, or while the
first read of a storage that returns a promise is in flight. A handle writes
only after it has read, so that it never replaces a record nobody has looked
at. It is an `Error` reported as `'write'`, and `save()` rejects with it; the
text is the storage key. Nothing is written.

Call `rehydrate()` first, or wait for `handle.hydrated`. Edits made before
the read are kept in the store and saved after it. `clear()` works at any
time.

## `lost-write`

Logged once with `console.warn`, in development only: where
`process.env.NODE_ENV` is not `'production'`, read by Node or Bun or replaced
by a bundler. A page with no `process`, in which nothing replaced the
expression, counts as production. A snapshot was asked for, and a field of
the object behind the store had changed or been added without a write
through the store, so no subscriber was told and the snapshot does not show
the change. The text is the field. A field deleted around the store is not
reported. It is logged once for each object, and
the fields are compared at most once per task for a store.

The write went around the store. The usual causes:

- An arrow function in a class field, such as `increment = () => {
  this.count++; }`. Its `this` is the object, not the store.
- A method bound in the constructor, such as
  `this.save = this.save.bind(this)`, for the same reason.
- A timer or a callback that the constructor started, which holds `this`.
- A reference to the object you passed to `createClassyStore()`, kept and
  written to.

Write the function as a method, extend `ClassyStore`, or write through the
store. Only the store's own fields are compared, and an array by its length:
a write further down, such as `this.rows[0].done = true` from an arrow
function, is not reported, and a store whose root is an array is not
compared.

## What 1.0 does not catch

These mistakes are silent in 1.0. Each one is described in the guides; a
warning for some of them can arrive in a later 1.x release.

- A native `Map` or `Set` in a store. It is kept as a value, so a write
  through `Map.prototype.set` or `Set.prototype.add` notifies no one. Use
  `reactiveMap()` and `reactiveSet()`.
- A class instance nested in a store whose class has no
  `static [PROXYABLE] = true`. It is kept as a value, and a write to it
  notifies no one.
- A `Date` changed in place, for example with `setFullYear()`. Assign a new
  `Date` instead.
- A getter that reads another store or a static field. It is not
  recomputed when that value changes. Hold the other store as a field.
- A result of a getter that is changed in place. The getter's cached result
  is not frozen, and the change is not seen. Return a new value instead.
- A named property on an array, such as `list.label = 'x'`. It stays on the
  live array and is left out of every snapshot.
- An own-property check inside a getter: `Object.hasOwn(this, key)`,
  `this.hasOwnProperty(key)` or `Object.getOwnPropertyDescriptor(this, key)`.
  It is not tracked, so the getter does not see a key that is added or
  deleted later. Use `key in this`.
- A `#private` field. It is never state: a write to it notifies no one, no
  snapshot has it, and a getter that reads it is not recomputed. Use a
  TypeScript `private` field.
- A function with properties of its own, such as `cancel()` on a debounced
  function, read through the store. The store hands out a method, which has
  none of them. Freeze the function, or read it from a snapshot.
- A prototype changed after its first read through a store.
