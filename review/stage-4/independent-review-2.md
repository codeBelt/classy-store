# Second independent review of stage 4

Commit reviewed: `f95a9dd` on `release/1.0` (library code of `258e69f`).
Worktree: `<scratch>/wt`. Probes: `<scratch>/probes/` (run with `bun <file>`
from that folder; `react-arrow-getter.test.tsx` was run as a test file copied
into `packages/classy-store/src/` of the worktree, then removed).
Baseline: `bun test src` in the worktree passes, 1998 tests, 0 failures.

R1 to R8 are not repeated here.

## Summary

- 4 defects, 3 gaps, 1 docs, 2 notes.

The three that matter most:

1. **S1.** In a class that extends `ClassyStore`, a getter that calls an
   arrow-function helper is right on the live store but frozen at its first
   value on every later snapshot. React, with or without a selector, keeps
   showing the old total. Arrow fields are what the base class is for, so
   this will be common.
2. **S2.** A snapshot getter whose result keeps `this` (it returns `this`, or a
   function or object that closes over it) is reused on later snapshots
   whenever its body read nothing. The result then reads the first snapshot.
   The changeset says such a getter answers as it does on the store.
3. **S3.** An own getter redefined through the store, or deleted and added
   again, still gives the old getter's result on snapshots. The live store is
   right.

All four defects come from the snapshot getter memo, or the live getter memo,
not seeing something the result depends on.

## Defects

### S1. Defect: a `ClassyStore` getter that calls an arrow helper is stale on every later snapshot

**Where.** `snapshot/snapshot.ts`, `evaluateSnapshotGetter` and
`computeWithTracking` (lines 207-353). The getter runs with `this` as the
tracker, but an arrow field's `this` is the store (or, without the base class,
the raw object). Its reads skip the tracker. Only the field (`sum`) is
recorded. The function never changes, so the memo from the first snapshot is
reused for ever.

**Evidence.** `probes/p13.ts`:

```ts
class Cart extends ClassyStore {
  items: number[] = [1, 2];
  sum = () => this.items.reduce((a, b) => a + b, 0);
  get total() {
    return this.sum();
  }
  add = (n: number) => {
    this.items.push(n);
  };
}
```

```
s1.total 3
after add: live 13 s2.total 3 s2.items 3
old snapshot first read after write 8 (old items sum is 3)
```

The new snapshot's total disagrees with its own items. An old snapshot read
for the first time after a write gives live data instead. The live store is
right, because there the arrow's reads go through the store proxy and are
recorded. The React probe (`probes/react-arrow-getter.test.tsx`) mounts
`useClassyStore(cart, (s) => s.total)` and `useClassyStore(cart).total`, then
calls `cart.add(10)`:

```
selector rendered 3 live total 13
auto rendered 3 live total 13
```

The same happens with `createClassyStore(new Cart())` and a prototype `add`
(`probes/p14.ts`). There the live getter is stale too, because the arrow reads
the raw object. That is the documented arrow-field limit. With the base class
it is not documented. API reference: "Inside a snapshot getter `this` is the
frozen snapshot". Decision 11 says nothing about reads made by arrow fields
in getters.

**What I would do.** While a snapshot getter runs, have the store's `get`
trap mark the running computation when it reads the live node the snapshot
was taken from. The frame is already on `trackerStack` as `SNAPSHOT_GETTER`.
Then do not reuse a marked result across snapshots, or key it on the node's
version. Add a test with a `ClassyStore` subclass whose getter calls an arrow
field, checked on two snapshots and in each adapter.

### S2. Defect: a snapshot getter whose result keeps `this` is reused on later snapshots

**Where.** `snapshot/snapshot.ts`, lines 257-259 and 331-338. A getter that
reads nothing while it runs records no dependency. `areMemoizedDepsValid([])`
is true, so the next snapshot reuses the old result. If that result is the
old snapshot, or holds the old tracker, it shows old data. Reads made later
through an escaped tracker are also pushed into the finished entry's `deps`,
so whether the result is reused depends on whether the caller has used it yet.

**Evidence.** `probes/p6.ts` (a getter that returns `this`):

```
s1.self===s1 true
s2.self===s2 false s2.self.n 1
```

`probes/p10.ts` (a getter that returns a lookup function, a common pattern):

```ts
get byId() { return (id: number) => this.items.find((i) => i.id === id)?.title; }
```

```
A: s2.byId(1) a (store has b) same fn as s1: true
```

In case A, `byId` was read on the first snapshot but not called before the
write. A React selector `(s) => s.byId` keeps the same function after the
write, so there is no re-render. A later render that calls it reads the first
snapshot. `snapshot.classGetters.test.ts` checks `self` on one snapshot only.
The changeset says: "so `Object.keys(this)`, `key in this` and a getter that
returns `this` answer as they do on the store".

**What I would do.** Do not reuse a result across snapshots when it is the
tracker or the old snapshot. More generally, do not reuse one whose run
recorded no dependency, or record `this` itself as a dependency when the
tracker escapes. Add a two-snapshot test for `self` and for a getter that
returns a closure.

### S3. Defect: an own getter redefined through the store keeps its old result on snapshots

**Where.** `snapshot/snapshot.ts`, `crossSnapshotMemo`, keyed by the raw
object and the key only (lines 156-159, 321-338). An own accessor redefined
through `Object.defineProperty` gets a new memoizing accessor in the next
snapshot. But the memo entry for that key still holds the old getter's
result, and its dependencies are unchanged. The live store clears its cache
(`core.ts` line 1016). The snapshot memo is never cleared.

**Evidence.** `probes/p5.ts`:

```
live old1 snap old1
after redefine: live new1 snap old1
redefine no deps: live 2 snap 1
re-added: live 100 snap 1
```

The last line is a getter deleted, then added again as a different getter.
Spec 3.1, `createClassyStore`, rule 13 and "Changed from 0.11": a definition
through a store "notifies and updates snapshots". The snapshot is rebuilt,
but the getter's value is not.

**What I would do.** Store the user's getter function in the memo entry and
reuse the entry only when it is the same function. The derived-prototype
accessors of class getters pass a stable `run`, so they keep their memo.

### S4. Defect: a live getter stays stale after an own field shadows a prototype method it called

**Where.** `core/core.ts`, `get` trap, lines 917-922. A function found on the
prototype chain is returned as a method before anything is recorded. Only an
own function field calls `recordDep` (line 925). A getter that calls
`this.fmt()` does not depend on `fmt`. When an own field `fmt` is added, the
getter keeps its old answer.

**Evidence.** `probes/p2.ts`:

```
before A1 A1
after own override: live A1 expected B1; snapshot B1
```

The live store and its own snapshot disagree. Stubbing a method on a store in
a test (`store.format = mockFn`) is a realistic way to reach this. Spec rule
24 and guarantee 4.3: a getter returns a correct result after anything it
read through `this` changed.

**What I would do.** In a running getter, record an inherited function read
like a data read (value and -1). It is only paid while a getter runs. Or
record the key set (`KEYS`) when a prototype function is read. Add the probe
as a test.

## Gaps

### S5. Gap: a definition with a React tracking proxy as its value keeps the tracking proxy

**Where.** `core/core.ts`, `defineProperty` trap, line 974. `rawOf` strips a
store proxy but not a tracking proxy. The `set` trap strips both (lines
845-847).

**Evidence.** `probes/p9.ts` takes a row from `createProxy(snapshot(store),
…)` with the hook's two caches, then:

```
set stores snapshot true true
define stores something else frozen? false
write threw Proxy object's 'set' trap returned falsy value for property 'id'
```

`store.sel = row` stores the frozen snapshot, as documented.
`Object.defineProperty(store, 'sel2', {value: row, …})` makes a store node
over the tracking proxy, and a write through it fails with an engine error.
Spec 3.1 rule 13 makes a definition a write.

**What I would do.** Unwrap a tracking proxy in `defineProperty` as `set`
does (`trackedSnapshots.get`), with a test beside the `set` one.

### S6. Gap: a same-value write to a read-only property through the store is accepted

**Where.** `core/core.ts`, `set` trap, lines 857-863. The no-change return
comes before the raw object is asked.

**Evidence.** `probes/p8.ts`, in strict code, after `Object.freeze(store)`:

```
store: same-value write to frozen accepted
store changed threw
raw: same-value write throws TypeError
```

`probes/p7.ts`: `Reflect.set(frozenStore, 'cfg', frozenStore.cfg)` is `true`,
and on a frozen plain object it is `false`. Guarantees 8.3 and 8.4 say a
write the raw object refuses throws in strict code and makes `Reflect.set`
return `false`. 8.5 names only "a changed value". The tutorial says a frozen
object passed to `createClassyStore()` gives a store "whose writes throw".
Nobody decided the same-value case, and no test reaches it.

**What I would do.** Decide it. Either list it in section 6 as unspecified,
or return what `Reflect.set` returns when the property is not writable. That
only costs on the no-change path.

### S7. Gap: an array subclass is proxied whatever its marker, and its snapshot is a plain array

**Where.** `utils/internal/internal.ts` `canProxy` (line 93: arrays first), and
`snapshot.ts` line 436 (`new Array(target.length)`).

**Evidence.** `probes/p15.ts`, a `class MyList extends Array` with
`static [PROXYABLE] = true` and a getter `first`:

```
live instanceof true live first 1
snap instanceof MyList false snap.first undefined
```

PROXYABLE rule 2 says a snapshot of such an instance is an instance of the
class. Rule 3 and spec 3.1 rule 4 say `static [PROXYABLE] = false` keeps
instances opaque. An array subclass is proxied in both cases. Spec 3.1 rule 7
("an array carries its indices and `length` only") may be meant to cover
this, but no page or test says so.

**What I would do.** Say in the reference that an array subclass is stored
and snapshotted as a plain array, and add a test that pins it. Changing it is
not worth the cost before 1.0.

## Docs

### S8. Docs: the tutorial still says a class snapshot "preserves its prototype"

**Where.** `website/content/docs/TUTORIAL.md`, line 247, "Snapshots": "A
snapshot of an ordinary class instance preserves its prototype."

**Evidence.** Since decision 43, `Object.getPrototypeOf(snapshot)` is the
derived object for a class with a getter (`probes/p4.ts` prints `true` for
`Object.getPrototypeOf(ss) !== Sub.prototype`). The API reference (line 371)
and the same tutorial (line 759) say so. Also, "ordinary class instance"
elsewhere means a nested opaque instance, which is not copied at all.

**What I would do.** Replace the sentence with: "A snapshot of a class
instance is an instance of the class; see [Snapshots carry data, getters stay
on the class](#snapshots-carry-data-getters-stay-on-the-class)."

## Notes

### S9. Note: `lost-write` does not report a field deleted around the store

**Where.** `snapshot/snapshot.ts`, `reportLostWrite`, line 532: only the raw
object's current keys are compared.

**Evidence.** `probes/p16.ts`: after `delete raw.b`, the snapshot still has
`b: 2` and nothing is logged. A changed field is reported. `ERRORS.md` says
"a field of the object behind the store had changed".

**What I would do.** Nothing in code before 1.0. Optionally say "changed or
added" on the errors page.

### S10. Note: `createClassyStore()` on a nested proxy marks that node as a store root for good

**Where.** `core/core.ts` lines 1104-1108, and `ownership.ts` `canSuspend`.
`createClassyStore(store.rows[0])` returns the nested proxy (rule 6.5), but it
also sets `isStoreRoot` on that node. Once the row leaves its list, it is
never suspended, so it keeps its children connected. This is a memory cost
only, and I found no behaviour change. Evidence is from the code, not a probe.

**What I would do.** Set `isStoreRoot` only when `createNode` made a new node,
or leave it and accept the cost.

## What I checked and found right

ClassyStore basics (arrow fields are one transaction, `instanceof` on store
and snapshot, nesting, `createClassyStore(new X())`). Getter tracking of `in`
and `Object.keys`. Reactive collections: identity across raw, proxy and
snapshot, `-0`, `NaN`, the snapshot index, `[frozen-collection]`, values read
back reactive. Snapshot cycles and structural sharing next to a cycle. The
derived prototype (keys, JSON, spread, `for…in`, parent getters).
`Object.freeze(store)` with children (rule 10). A frozen root. A read-only
definition (rule 11). Other-realm and null-prototype objects. `subscribeKey`
with a getter key, a nested store and an object key. The nineteen error codes
match the errors page. The React hooks, `server.ts`, the tracking caches and
the Angular, Solid and Svelte adapters, read against spec 3.4 to 3.9. No
probe failed there except through S1.

## What I did not read or run

- Not read: `persist.ts`, `cloneSnapshot.ts`, `history.ts`, `devtools.ts`,
  `vue.ts`, and the delivery part of `core.ts` (the first reviewer's scope).
  I did not read `review/stage-3-decisions.md` in full, only decisions 1, 11
  and 43 where my findings touched them. I did not read `stage-4-tasks.md`,
  `REVIEW_PLAN.md` or the stage 4 commit notes.
- Docs read: `API_REFERENCE.md`, `ERRORS.md`, `.changeset/stable-one.md`, and
  parts of `TUTORIAL.md`, `SUBSCRIBE_KEY_TUTORIAL.md`,
  `REACTIVE_COLLECTIONS_TUTORIAL.md` and `SVELTE.md`. Not read: the Angular,
  Solid, React SSR, scoping, Next, persist, history, devtools and architecture
  pages.
- Not run: benchmarks, `bun run size`, typecheck, mutation tests, browser and
  React Compiler matrices, and the Angular and Solid adapters under their real
  frameworks (only their unit tests, as part of `bun test src`). The other
  adapters' behaviour under S1 is inferred: they all read snapshots.
- I did not read the 106 test files for tests that pin unspecified behaviour.
  I looked only at the ones my findings touched.
