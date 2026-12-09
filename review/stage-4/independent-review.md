# Independent review of stage 4, at `258e69f`

## Summary

Four defects, two gaps, two notes.

The three that matter most:

1. **A cached snapshot is about 14 times slower in production on unbundled
   Node** (finding 1). The lost-write check reads `process.env.NODE_ENV`
   on every cached `snapshot()` when `NODE_ENV` is `production`, because
   its "cheap" first test is always true there. 14.8 ns becomes 204 ns.
2. **A DevTools jump sent as JSON removes the methods and callbacks of a
   nested store** and replaces every unchanged object field with a copy
   (finding 2). This breaks decision 29 and item 5 of the DevTools guide.
3. **With `skipHydration` and `syncTabs`, a storage event from another tab
   restores into the store and turns writing on before `rehydrate()`**
   (finding 3). Decision 21 and the persist guide both say nothing is saved
   until `rehydrate()`.

The full unit suite passes at the commit: 1,998 tests, 0 failures. Every
probe below lives in `<scratch>/probes/` and runs against the worktree at
`<scratch>/wt`.

---

## 1. Defect: the lost-write guard reads the environment on every cached snapshot in production

**Where.** `packages/classy-store/src/snapshot/snapshot.ts`, lines 494 to 504
(`snapshot()`).

**What is wrong.** Decision 36 says a development-only check must sit
"after a test that is cheap and almost always false". Here that test is
`!checkedStores.has(internal)`. Only `reportLostWrite()` fills
`checkedStores`, and that function never runs in production. So in
production the test is always true. Every cache hit then evaluates
`typeof process` and reads `process.env.NODE_ENV`. On Node, reading
`process.env` is slow. Decision 36 itself says an inline read cost 184 ns
on a write path of unbundled Node.

This hits code that runs on Node without a bundler replacing the
expression: server rendering, a server-side store, and tests run with
`NODE_ENV=production`. The cached snapshot is the hottest read. It is
`getSnapshot` for every React render.

The commit's benchmark could not see this. It measures only with
`NODE_ENV` unset. On that path the set is full after the first call, so
the test is false.

**Evidence.** `<scratch>/probes/bench-cached.mjs` calls `snapshot()` 5
million times on a cached 1,000-row store, using the built `dist`. It
reports the median of 7 runs, in ns per call:

| Build              | Node, `NODE_ENV` unset | Node, `NODE_ENV=production` | Bun, `production` | Bun, unset |
| ------------------ | ---------------------- | --------------------------- | ----------------- | ---------- |
| `9aabe3a` (before) | 14.81                  | 14.79                       | n/a               | n/a        |
| `258e69f` (at)     | 18.99                  | **203.68**                  | 5.09              | 7.02       |

To get the "before" row, I checked out `snapshot.ts` from `9aabe3a` in the
worktree, rebuilt, and restored it afterwards.

**What I would do.** Make the first test false in production as well. One
way is to set a module flag in `reportLostWrite`'s path. Another is to read
the environment once per task, behind the same microtask mark: in
production, mark the store as checked and skip the comparison. Then add a
`snapshot.cached` row run with `NODE_ENV=production` to the core benchmark
so this stays visible.

## 2. Defect: a JSON jump replaces a nested store with a plain copy, dropping its arrow methods and callbacks

**Where.** `packages/classy-store/src/utils/cloneSnapshot/cloneSnapshot.ts`.
In `restoreValue` (lines 138 to 154), a recorded value that is not a
snapshot is always copied. `restoreInto` (line 187) compares a live
snapshot with parsed JSON by `Object.is`, so they never match.

**What disagrees.**

- Decision 29: "the shared restore neither deletes nor writes a function
  field for such a state, so a jump cannot remove the arrow methods or the
  callbacks of a store."
- `DEVTOOLS_TUTORIAL.md`, restore item 5: "a jump sent as JSON … neither
  writes nor deletes a function field, and the arrow methods and callbacks
  of a store stay."
- Item 2 of the same list: "A field that still holds the same snapshot is
  left alone".

All of these hold only at the root. Any object-valued field is replaced
whole by a plain copy, even when its data is unchanged. A nested
`ClassyStore` becomes a plain object. Its arrow methods and callbacks are
gone, and it is detached from the object other code holds. Every unchanged
row also loses its identity.

This path is not rare. It is every jump when `actionsDenylist` or
`actionsAllowlist` is set, every jump past `maxAge`, `ROLLBACK`, and
`IMPORT_STATE`. Decision 11 makes stores that hold stores ordinary.

**Evidence.** `<scratch>/probes/probe2.test.ts` jumps with `{title:'b',
child:{count:5}, rows:[{id:1},{id:2}]}` on a store that holds a `Counter
extends ClassyStore` with an arrow method `inc` and a callback `onDone`:

```
title b | child is same store: false | child instanceof Counter: false | child.inc type: undefined | child.onDone type: undefined | unchanged row kept identity: false
```

**What I would do.** For a state from outside, go down into a live
container while both sides are containers of the same kind. In practice:
when the live value is a store node and the recorded value is a plain
object or array, call `restoreInto(liveChild, recorded, clones, true)`.
Copy only where the live side is not a container. Add a test with a nested
store and an unchanged row.

## 3. Defect: with `skipHydration` and `syncTabs`, a storage event restores and enables writes before `rehydrate()`

**Where.** `packages/classy-store/src/utils/persist/persist.ts`, line 573
(`onStorageEvent` sets `hasRead = true`), and line 575 (it applies the
record).

**What disagrees.**

- Decision 21: "Until its first read has settled, a handle saves nothing:
  with `skipHydration` that is until the first `rehydrate()`."
- `PERSIST_TUTORIAL.md`: "nothing is saved until `rehydrate()` has been
  called, and a `save()` before it rejects."

`skipHydration` is the server-rendering pattern. An event that arrives
before the client calls `rehydrate()` changes the store before hydration,
which risks a mismatch, and it turns saving on. No test covers
`skipHydration` together with a storage event that is delivered. The three
tests in `persist.tabs.test.ts` that use both only check listener cleanup
and a disposed handle.

**Evidence.** `<scratch>/probes/probe1.test.ts`, second test:

```
after event, before rehydrate: a = 9 isHydrated false
stored after an edit, before rehydrate(): {"version":0,"state":{"a":9,"b":2}}
```

**What I would do.** Before `rehydrate()` has been called on a
`skipHydration` handle, have `onStorageEvent` do nothing except clear
`blocked` on a removal. If the intent is otherwise, record it as a decision
and fix the guide. Add a test either way.

## 4. Defect: `IMPORT_STATE` keeps a nested `__proto__` key

**Where.** `packages/classy-store/src/utils/devtools/devtools.ts`, line
279. `IMPORT_STATE` passes `computedStates[last].state` to `restore()`
without going through `parse()`. Only `parse()` drops `__proto__`.

**What disagrees.** `DEVTOOLS_TUTORIAL.md`, restore item 6: "JSON from the
extension … a `__proto__` key is dropped at every depth." Decision 23
applies the same rule to `persist`. A file imported into the extension is
parsed JSON, so it can carry an own `__proto__` key. The key cannot pollute
a prototype, because it is copied with `defineProperty`. But it lands in
the store as data, and from there in snapshots and in `persist`.

**Evidence.** `<scratch>/probes/probe1.test.ts`, first test:

```
IMPORT own __proto__ key in store: true polluted read: undefined
JUMP own __proto__ key in store: false
```

**What I would do.** In `restoreState`, when `fromOutside` is set, copy
with `untrusted` set (`cloneSnapshotValue(…, clones, true)` in the copy
path). Then every outside path drops the key, whichever message brought
it.

## 5. Gap: the first read swallows a failure in silence when the store cannot be snapshotted

**Where.** `persist.ts`, line 479 (`baseline = snapshot(proxyStore)` inside
`hydrateFromStorage`), and line 670 (`.catch(() => {})`).

**What happens.** If `snapshot()` throws at the start of the first
automatic read, `hydrated` settles, as decision 19 asks. But there is no
`onError` call and no `console.error`, and `hasRead` stays false. From then
on the handle saves nothing, and `save()` rejects with `persist-unread`,
which points the user at the wrong cause. Decision 21's title is "Nothing
`persist` cannot use is skipped in silence".

**Evidence.** `<scratch>/probes/probe1.test.ts`, third test. The store is
20,000 levels deep, with `properties: ['a']`:

```
persist threw: undefined onError calls: 0 console.error calls: 0 hydrated: true
```

**What I would do.** Report a throw that happens before the storage read
as `'read'`, the same way a storage failure is reported. Add a test.

## 6. Gap: a `persist` restore replaces a nested store or class instance with a plain object

**Where.** `persist.ts`, line 424 (`cloneSnapshotValue(merged[key], …)` for
each top-level field).

**What happens.** By default the field holding a nested `ClassyStore` is
persisted. On restore it becomes a plain object: its methods are gone, and
it is no longer the store other code holds. Decision 11 makes a store that
holds stores ordinary. No decision covers this case, and the persist guide
mentions transforms only for `Date` and collections.

**Evidence.** `<scratch>/probes/probe3.test.ts`:

```
count 3 | prefs same store: false | prefs instanceof Prefs: false | toggle: undefined
```

**What I would do.** Decide it. One option is to restore into a live store
node in place, which reuses the fix for finding 2. The other is to say in
the guide that a nested store or class instance needs a transform or must
be left out of `properties`.

## 7. Note: in a bundled production build the guard still costs a set lookup per cached snapshot

**Where.** `snapshot.ts`, line 499. The commit message says so ("the set
lookup stays in production"), and its own table shows `snapshot.cached`
going from 4.97 to 7.09 ns on Bun. Putting the environment test first would
let a minifier drop the whole block. Weigh that against the cost in
development when you fix finding 1.

## 8. Note: a JSON jump turns a `Date` into a string and a class instance into a plain object

This is documented, so it is not a defect. It is the same mechanism as
finding 2, and fixing that finding narrows it. It is listed here so the
decision on finding 2 covers both.

---

## What I did not read or run

- I did not read `review/spec.md` sections 3 to 8 in full. I read the
  devtools part of 3.3 and the unspecified list in 6. I skimmed the
  persist, history and core parts of the spec only through the decisions.
- I did not read the decisions outside 1, 19 to 31 and 36, nor
  `review/stage-4-tasks.md`, `review/stage-4/README.md` or `REVIEW_PLAN.md`.
  Of the 104 stage 4 commit messages, I read only the one for `258e69f`.
- Of the code, I read in full: `persist.ts`, `cloneSnapshot.ts`,
  `history.ts`, `devtools.ts`, the delivery, transaction and method parts
  of `core.ts`, the snapshot build and the lost-write check, and
  `vue.ts`. I did not read the React hook, the Angular, Solid and Svelte
  adapters, `collections.ts`, `ownership.ts`, `equality.ts` or
  `subscribe-key.ts`.
- Of the docs, I read only the parts of the devtools tutorial, the persist
  tutorial and `ERRORS.md` quoted above, plus a search of the changeset.
- I did not run: lint, typecheck, the browser suites, mutation, size, or
  the full core benchmark. The only timing is the micro-benchmark in
  finding 1.
