# Findings of the stage 4 reviews, and what was decided

The independent review and the second comparison pass started from
`258e69f`, the last refactor commit. Their reports are
`independent-review.md` and `comparison-pass.md` beside this file. Each finding is decided here like a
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

## The second comparison pass

The pass compared the areas that stage 4 changed with MobX, Vue, Preact
Signals, Solid 2, Valtio, Immer, Zustand, Legend-State and others, reading
their published packages without running them. It found nothing undecided
in snapshots (decisions 43 to 45) or the adapters (decisions 37 to 39), and
that delivery matches MobX's bound and error handling. Its findings that
need an answer, numbered by area:

### C6.1. Defect: development-only code never runs in a browser development build

The guard `typeof process !== 'undefined' && process.env.NODE_ENV !==
'production'` is false in a browser: Vite, webpack 5 and Bun replace
`process.env.NODE_ENV` but leave `typeof process`, and a browser has no
`process`. So `devtools()` connects nothing by default in a Vite, webpack 5
or Bun development build, where the DevTools guide says it is on, and the
`lost-write` check never runs there.

**Decision: fix.** The development-only form changes so that it runs where
a bundler replaced `process.env.NODE_ENV` with anything but `'production'`,
is dropped from a production bundle, and never throws where `process` is
missing and nothing replaced it (where it counts as production, as now).
The candidate is the inline read inside `try`/`catch` in place of the
`typeof` test. The form is chosen by bundling it with the bundlers the
repository installs (Bun, esbuild, Vite 8, Next.js) for development and for
production, and a test that runs the development bundle without `process`
keeps it. `devtools()`'s default and the `lost-write` check both take the
new form. The floor rule of `CONSTRAINTS.md` names the new form, with a line
in record 0036.

**Why.** A default cannot change after 1.0, and a development check that
runs in no browser build checks nothing. Decision 27 expected bundlers to
turn it on; they do not.

### C6.2. Gap: the panel's pause button does nothing

**Decision: fix.** `devtools()` handles `PAUSE_RECORDING`: while the panel
is paused, no entry is sent; jumps and the other messages still work.

**Why.** A few bytes, and the button otherwise shows a state that is not
true. Zustand handles it.

### C6.4. Gap: what `pause()` in `withHistory` does to undo

An edit made while paused is not an entry, so an undo past the entry it
followed reverts it, and an `undo()` while paused discards it for good.

**Decision: keep the behaviour, and document it.** `HISTORY_TUTORIAL.md`
says what `pause()` does to undo and redo, and that a history scoped to a
nested object, `withHistory(store.doc)`, keeps the rest of the store, such
as UI state, out of it.

**Why.** History is a stack of snapshots. Folding paused edits into the
entry before them would keep them from the next undo only, not from older
entries, which is not what a user who paused expects either. Scoping the
history is the clear answer to state that must never be undone.

### C5.1. Docs: the type comments of `version` and `migrate`

They say `migrate` runs whenever the stored version differs, which is
Zustand's rule. Decision 21: only for a lower version; a higher one is
reported as `persist-newer` and not written over.

**Decision: fix the comments**, which ship in the `.d.ts`.

### C1.1, C4.2, C5.4, C6.3. Docs

- **C1.1.** A getter that builds a new array or object returns a new one
  whenever something it read changed, even when the result is equal, so
  every reader renders again. The getters guide says so and names a
  selector with `shallowEqual` for such a case. An `equals` option can be
  added after 1.0 without breaking anyone.
- **C4.2.** The reference says that each write in a generator method is a
  write of its own, and names `batch()` for a step that makes several.
- **C5.4.** The persist guide gains a short example of a transform that
  leaves a secret nested field out of storage.
- **C6.3.** The DevTools guide says that writes after the first `await` of
  an `async` method are sent as `STORE_UPDATE`.

**Decision: fix all four** in the docs.

### C3.2. Note: a subscriber's error is logged as it was thrown

**Decision: no change for 1.0.** The error is the caller's own, and the
log shows it as thrown, as MobX does with a prefix. A prefix can be added
later; the text of a log is not part of the API.

## The second independent review

The first reviewer left most of the library unread, so a second reviewer,
who also took no part in the refactor, read the rest: the React, Angular,
Solid and Svelte adapters, `collections.ts`, `ownership.ts`,
`equality.ts`, `subscribe-key.ts`, the traps and getters of `core.ts`,
the snapshot layer, spec sections 3 to 8 and the reference. Its report is
`independent-review-2.md`. Every defect and gap was reproduced here with
its probes.

### S1. Defect: a `ClassyStore` getter that calls an arrow helper is stale on every later snapshot

`get total() { return this.sum(); }` with `sum = () => …` in a class that
extends `ClassyStore`: the arrow's `this` is the live store, so a snapshot
getter computed through it reads live state, records only the field `sum`,
and the result is reused on every later snapshot. React keeps rendering
the first total.

**Decision: fix.** A read through a live store made while a snapshot getter
runs marks that computation, and a marked result is not reused on a later
snapshot: each snapshot computes it once. The result is what the live store
held when that snapshot's getter first ran, which for the snapshot a
component reads is that snapshot's own state. The reference says so.

**Why.** Arrow fields are what the base class is for, and every adapter
reads snapshots. A snapshot getter cannot rebind an arrow's `this`, so
exactness for an old snapshot read late is not reachable; correctness for
the current one is.

### S2. Defect: a snapshot getter whose result keeps `this` is reused on later snapshots

A getter that read nothing while it ran recorded no dependency, so its
result, such as `this` or a function closing over it, was reused on later
snapshots and read the first one.

**Decision: fix.** A snapshot getter's result is reused on a later snapshot
only when its run recorded at least one read. A getter that read nothing
runs once per snapshot.

**Why.** The changeset and decision 43 say a getter that returns `this`
answers as it does on the store. A getter that reads nothing costs nothing
to run again.

### S3. Defect: an own getter redefined through the store keeps its old result on snapshots

**Decision: fix.** The snapshot memo of a getter is kept with the getter
function it ran and reused only for the same function.

**Why.** Spec 3.1 rule 13: a definition through the store updates
snapshots. The live store already clears its cache.

### S4. Defect: a live getter stays stale after an own field shadows a prototype method it called

**Decision: fix.** While a live getter runs, a read of an inherited
function is recorded, so an own field that later shadows it runs the getter
again. Nothing changes outside a running getter.

**Why.** Rule 24: a getter is right after anything it read through `this`
changed. Its snapshot was already right, so the two disagreed.

### S5. Gap: a definition with a React tracking proxy as its value keeps the tracking proxy

**Decision: fix.** A definition unwraps a tracking proxy as an assignment
does.

**Why.** Rule 13 makes a definition a write; it must store what a write
stores.

### S6. Gap: a same-value write to a read-only property through the store is accepted

**Decision: fix.** A write to a property the raw object would refuse is
refused through the store too, also when the value is the same: it throws
in strict code and `Reflect.set` returns `false`. The test of writability
runs only on the no-change path, and only for a store that holds a
read-only property.

**Why.** Guarantees 8.3 and 8.4: a write the raw object refuses throws in
strict code and makes `Reflect.set` return `false`.

### S7. Gap: an array subclass is proxied whatever its marker, and its snapshot is a plain array

**Decision: document and pin.** The reference says that an instance of a
subclass of `Array` is stored and snapshotted as an array, whatever its
`PROXYABLE` marker: its snapshot is a plain frozen array without its class.
A test pins it.

**Why.** Spec 3.1 rule 7 says an array carries its indices and `length`
only. Changing it costs a branch in `canProxy` and the snapshot build for a
rare case.

### S8 and S9. Docs

- **S8.** The tutorial's "Snapshots" section says a class snapshot
  "preserves its prototype". Since decision 43 it is an instance of the
  class whose prototype is derived; the sentence points to the section that
  says so.
- **S9.** The page of codes says `lost-write` reports a field that changed
  or was added; a field deleted around the store is not reported.

**Decision: fix both.**

### S10. Note: `createClassyStore()` on a nested proxy marks that node as a store root

**Decision: no change.** A node passed to `createClassyStore()` is treated
as a store by its caller, so it is not suspended when it leaves its parent.
The cost is memory while it is held, and no behaviour changes.
