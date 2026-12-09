# Findings of the stage 4 reviews, and what was decided

The independent review and the second comparison pass started from
`258e69f`, the last refactor commit. Each finding is decided here like a
stage 3 item: the decision, and why. A fix lands as its own commit, with
its tests, and the commit names the finding (R1 to R8 for the independent
review).

## The independent review

The reviewer read `persist.ts`, `cloneSnapshot.ts`, `history.ts`,
`devtools.ts`, the delivery, transactions and methods of `core.ts`, the
snapshot build and the lost-write check, and `vue.ts`. It did not read the
other adapters, `collections.ts`, `ownership.ts`, `equality.ts` or
`subscribe-key.ts`, nor all of spec sections 3 to 8. A second reviewer
covers what it left (see below). Every defect and gap was reproduced here
with the reviewer's probes before it was decided.

### R1. Defect: the lost-write guard reads the environment on every cached snapshot in production

`!checkedStores.has(internal)` is the cheap test of the guard, but only
the development path fills the set. With `NODE_ENV=production` and no
bundler, as in a Node server, every cached snapshot reads
`process.env.NODE_ENV`: 14.8 ns before T-56, 203 ns after, on Node.

**Decision: fix.** The store is marked as checked in every build, before
the environment is read, so the cheap test is false after the first cached
snapshot of a store in a task, in production too. The comparison stays in
the development branch, which a production bundle drops. The core benchmark
gains rows run with `NODE_ENV=production`, so this path is measured from
now on. Record 0036 states the production cost.

**Why.** A cached snapshot is `getSnapshot` for every React render and the
hottest read of the library. The floor rule of `CONSTRAINTS.md` asks for a
test that is almost always false; this one was always true in production.
Putting the environment test first instead would read the environment on
every cached snapshot in development, about 184 ns on unbundled Node.

### R2. Defect: a jump sent as JSON replaces a nested store with a plain copy

A state from outside never went below the root: every object-valued field
was replaced by a copy. A nested `ClassyStore` lost its arrow methods and
callbacks, and every unchanged row lost its identity.

**Decision: fix.** A restore from outside goes down while both sides are
containers of the same kind: a plain object or array of the state goes into
the live object or array at the same key or index, in place, after the same
check as any other in-place restore, and writes only what differs. Each live
object is entered at most once. No function field is written or deleted at
any depth. Below the root a state from outside may add a field, as the copy
did; the rule that it adds none stays at the root, where `devtools` sends
the values of the root's getters. Where the store has no container of the
same kind, the value is copied as before. Item 3 of the restore list of the
DevTools guide changes.

**Why.** Decision 30 and rule 4 of the spec's history section say the
restore goes down while both sides are containers of the same kind, and
decision 29 says a jump cannot remove the arrow methods or callbacks of a
store. Both held only at the root. Every jump with an allow or deny list,
past `maxAge`, `ROLLBACK` and `IMPORT_STATE` takes this path.

### R3. Defect: with `skipHydration` and `syncTabs`, a storage event acts before `rehydrate()`

A storage event from another tab restored the record into the store and
turned saving on before `rehydrate()` was called.

**Decision: fix.** Before the first `rehydrate()` of a handle made with
`skipHydration`, a storage event changes nothing: no restore, and saving
stays off. `rehydrate()` reads the storage as it is then, so nothing the
event carried is lost.

**Why.** Decision 21 and the persist guide: nothing is saved until
`rehydrate()`. `skipHydration` is the server-rendering pattern, and a
restore before hydration risks a mismatch.

### R4. Defect: `IMPORT_STATE` keeps a nested `__proto__` key

`IMPORT_STATE` passes the imported state to the restore without the parse
that drops `__proto__`.

**Decision: fix.** The shared restore drops an own `__proto__` key at every
depth of every state from outside, in its copies and in its in-place path,
whichever message brought the state.

**Why.** Item 6 of the DevTools guide, and decision 23's rule for
`persist`. The key cannot pollute a prototype, but it lands in the store as
data, and from there in snapshots and in storage.

### R5. Gap: the first read swallows a failure when the store cannot be snapshotted

If `snapshot()` throws at the start of the first automatic read,
`hydrated` settles but nothing is reported, and later `save()` calls reject
with `persist-unread`, which names the wrong cause.

**Decision: fix.** A throw before the storage read, in the first automatic
read or in `rehydrate()`, is reported as a `'read'` failure, through
`onError` or with `console.error` without one, as a storage failure is.

**Why.** Decision 21: nothing `persist` cannot use is skipped in silence.

### R6. Gap: a `persist` restore replaces a nested store with a plain object

By default the field that holds a nested `ClassyStore` is persisted. On
restore it became a plain object: its methods were gone, and it was no
longer the store other code holds.

**Decision: fix, with R2's restore.** Where a restored top-level field holds
a container of the same kind as the stored value, `persist` restores into it
in place, as a state from outside: the data it ends with is what the copy
gave (a field absent from the record is deleted, one present is written or
added), but the object, its class, its function fields and its accessors
stay. A value a transform returned that is not a plain container, such as a
`Date`, is written as before.

**Why.** Decision 11 makes a store that holds stores ordinary, and the
default `properties` persists such a field. After a reload the nested store
had no methods, so the first call threw. Fixing it after 1.0 would change
behaviour.

### R7. Note: a production bundle still pays one set lookup per cached snapshot

**Decision: no change.** Record 0036 states that cost (about 2 ns on Bun,
3.5 on Node). The other order, the environment test first, costs about
184 ns per cached snapshot in development on unbundled Node (R1).

### R8. Note: a jump sent as JSON turns a `Date` into a string and a class instance into a plain object

**Decision: no change.** The guide says so. R2 narrows it: a class instance
that is a store, and so a container in the store, is now entered in place
and keeps its class.
