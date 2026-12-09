# The second library-comparison pass

Commit compared: `258e69f` on `release/1.0`, checked out as a detached
worktree at `<scratch>/wt`, installed with `bun install --frozen-lockfile`
and built with `bun run build`. Nothing in `<repo>` was changed.

The stage 2 copies of the other libraries were not on this machine any more,
so each library was installed with `npm install --ignore-scripts` into its own
folder under `<scratch>/libs/`. Their files were read only; none of their code
was run. Versions: MobX 7.1.8, `@vue/reactivity` from Vue 3.5.47,
`@preact/signals-core` 1.14.5, `solid-js` 2.0.0-rc.23 and `@solidjs/web`
(next), Valtio 2.3.2, `valtio-history`, Immer 11.2.14, Svelte 5.60.2,
`@legendapp/state` 3.0.0-beta.48, Zustand 5.1.0, `zundo`, `mobx-state-tree`
9.0.4 with `mst-middlewares`, `mobx-vue-lite` 0.4.3, `mobx-angular` 4.8.0.

Probes of our library are small scripts in `<scratch>/probes/`, run with Bun
against the built `dist/` of the worktree. Paths below that start with
`src/` are under `<wt>/packages/classy-store/`.

The four findings that need an answer before 1.0:

1. **`devtools()` is off by default in a Vite, webpack 5 or Bun development
   build**, while the guide says it is on (area 6, finding 6.1). The
   development-only `lost-write` check (decision 36) uses the same guard, so
   it never runs in those builds either.
2. **The JSDoc of `version` and `migrate` describes Zustand's rule, not
   ours** (area 5, finding 5.1). Editors show that text on hover.
3. **`withHistory` undoes edits made while it was paused, and an `undo()`
   while paused loses them for good.** No decision covers this (area 6,
   finding 6.4).
4. **A getter that rebuilds an equal array still returns a new object**, so
   every component that reads it renders again on any change to what the
   getter reads. Every compared library has a way to prevent this; we have
   none, and the docs do not say so (area 1, finding 1.1).

---

## 1. Getters and their memoization (decisions 7 and 10)

### 1.1 No way to keep a result's identity when it is equal

- **Others.** MobX: `computed(fn, {equals})`, for example
  `comparer.structural` (`mobx/src/core/computedvalue.ts:45`, `:114`).
  Solid 2: an `equals` option on every memo
  (`@solidjs/signals/dist/types/core/types.d.ts:27`). Vue: the getter gets
  its previous value as its argument, and dependants are not told when the
  new value is `Object.is` the old one
  (`@vue/reactivity/dist/reactivity.esm-bundler.js:422-427`).
- **Ours.** A getter that runs again stores what it returns, on both layers
  (`src/core/core.ts:296`, `src/snapshot/snapshot.ts:338`). Probe
  `getter-equal.mjs`: `get open()` filters a list. A change to the text of a
  row that is done leaves the open list equal, yet the snapshot getter and
  the live getter both hand out a new array (`false`, `false`). An
  auto-tracked React component that reads `snap.open` renders again.
- **Decision.** None. Stage 2 noted MobX's `equals` (MobX report, row 40),
  and decision 10 does not mention it.
- **What I would do.** Nothing in the code for 1.0. Add one sentence to the
  getter section: a getter that returns a new object or array makes every
  reader render again whenever anything it reads changes; read it through a
  selector with `shallowEqual` where that matters. An `equals`-style option
  can be added later.

### 1.2 Only reads of the getter's own object are tracked

- **Others.** All four track every reactive read made while a computed runs,
  through one global tracker.
- **Ours.** Only reads through `this` are recorded.
- **Decision.** Decision 10, under "Not taken". `API_REFERENCE.md:107` and
  `TUTORIAL.md:657` say so and give the fix: hold the other store as a
  field.
- **What I would do.** Nothing.

### 1.3 A getter that throws

- **Others.** MobX and Preact cache the error until a dependency changes.
  Vue does not cache it: a second read with nothing changed returns the last
  good value, because the global version stamp is set before the getter
  runs (`reactivity.esm-bundler.js:407-410`, `:428-431`).
- **Ours.** It runs again and throws again.
- **Decision.** Decision 10 leaves whether errors are cached unspecified.
- **What I would do.** Nothing. The spec already leaves it open.

### 1.4 A getter that writes

- **Others.** MobX warns, in development only and only for observed state
  (`mobx/src/core/derivation.ts:133-151`). Vue warns in development. Preact
  1.14 no longer checks.
- **Ours.** It throws `getter-write` on the store and on a snapshot, in every
  build.
- **Decision.** Decision 10. No compared library makes this guarantee.
  `API_REFERENCE.md:107` states it plainly.
- **What I would do.** Nothing.

## 2. Snapshots (decisions 43 to 45)

### 2.1 The prototype of a class snapshot

- **Others.** Valtio builds a snapshot with
  `Object.create(Object.getPrototypeOf(target))` (`valtio/esm/vanilla.mjs`,
  `createSnapshotDefault`). Immer's strict copy uses
  `O.create(getPrototypeOf(base), …)` (`immer/src/utils/common.ts:268`).
  Both keep `Class.prototype`.
- **Ours.** The prototype is a derived object, one per class.
- **Decision.** Decision 43, which also names the cost. A check such as
  `Object.getPrototypeOf(snap) === Foo.prototype` now fails, while
  `instanceof` still passes.
- **What I would do.** Nothing more. The changelog entry should quote that
  check as the one that changes.

### 2.2 A getter of an object literal

- **Others.** Valtio reads it once, against the raw object, and stores the
  value as a data property (`vanilla.mjs`, `Reflect.get(target, key)`).
  Immer does the same in its strict copy (`common.ts:260-266`).
- **Ours.** It stays an accessor, memoized, and no getter runs while the
  snapshot is taken (guarantee 5).
- **Decision.** Decision 43, which keeps it as an own key (finding 70).
- **What I would do.** Nothing.

### 2.3 Cycles

- **Others.** Valtio stores its unfinished snapshot in its cache before it
  fills it, so a cycle works, but its snapshot is not frozen. Immer refuses
  a cycle: "Immer forbids circular references"
  (`immer/src/utils/errors.ts:21`).
- **Ours.** A frozen snapshot that keeps the cycle.
- **Decision.** Decision 44. None of the others gives a frozen snapshot with
  a cycle in it. The docs name the cost: no structural sharing for what the
  cycle connects.
- **What I would do.** Nothing.

### 2.4 A class cannot name its snapshot type

- **Others.** Valtio's `Snapshot<T>` first checks for a
  `$$valtioSnapshot` brand, so a class can say what its snapshot type is
  (`valtio/esm/vanilla.d.mts`, type `Snapshot`).
- **Ours.** `Snapshot<T>` maps every object that is not a leaf or a reactive
  collection (`src/types.ts`). So a nested class instance without
  `PROXYABLE` is typed as a read-only copy, but at run time it is the live,
  mutable instance (guarantee 5).
- **Decision.** Decision 45 makes a way to name the snapshot type an
  addition after 1.0. It does not mention the unmarked instance.
- **What I would do.** When the addition is made, model it on Valtio's
  brand. Its first use could be to type an opaque class instance as itself.
  Not for 1.0.

### 2.5 Collection snapshots have no mutators

- **Others.** Immer's `freeze` replaces `set`, `add`, `delete` and `clear` on
  a frozen `Map` or `Set` with a function that throws
  (`immer/src/utils/common.ts:290-296`).
- **Ours.** The same, with a code (decision 45).
- **What I would do.** Nothing. The two agree.

## 3. Delivery (decisions 13 to 16)

### 3.1 The bound on rounds

- **Others.** MobX stops after 100 iterations, logs with `console.error` and
  drops the reactions that were waiting
  (`mobx/src/core/reaction.ts:274-302`). Preact throws `Cycle detected` to
  the code that wrote (`signals-core/src/index.ts:464`). Vue checks only in
  development. Svelte 5 throws after 1,000.
- **Ours.** The same as MobX: 100 rounds, one report, and the writes are
  kept (`src/core/core.ts:690`).
- **Decision.** Decision 13.
- **What I would do.** Nothing.

### 3.2 A subscriber's error is logged with nothing to say where it came from

- **Others.** Preact runs every effect, then throws the first error to the
  code that wrote (`signals-core/src/index.ts:41-80`). MobX logs it with a
  `[mobx]` prefix and has `onReactionError` (`reaction.ts:192-206`).
- **Ours.** `console.error(error)` with the bare error
  (`src/core/core.ts:717`). Nothing in the log says that a store subscriber
  threw, or which store.
- **Decision.** Decision 14 chooses to log and not to throw, and leaves the
  place of the report unspecified.
- **What I would do.** Can follow 1.0: log
  `codedMessage('subscriber-failed')` as the first argument and the error as
  the second, as `persist` already does. A reporter the application can
  replace is already listed as an addition.

### 3.3 Setters and `batch()`

- **Others.** MobX makes a lone setter an action (`autoannotation.ts`,
  `make_`). Preact's `batch` and MobX's `runInAction` accept a callback that
  returns a promise, and group only the writes before the first `await`.
- **Ours.** A setter is a transaction (decision 15). `batch()` refuses a
  promise by its type, and refuses a native `async` function when it runs
  (decision 16).
- **What I would do.** Nothing. No compared library refuses an `async`
  callback. The reference says so.

## 4. Functions and the base class (decisions 1 and 11)

### 4.1 Which functions become methods

- **Others.** With `makeAutoObservable`, MobX wraps a prototype function as
  an `autoAction` (`mobx/src/types/autoannotation.ts:77-83`). An own field
  that holds a function becomes observable, and the deep enhancer stores it
  wrapped as an `autoAction` (`mobx/src/types/modifiers.ts:49-53`). That
  includes a function in an array and a class held as a value. Valtio hands
  out the stored function as it is, unbound. Legend-State reads a function
  with no parameters as a lazy computed (`@legendapp/state/index.mjs:2197`)
  and binds any other function to the raw value (`:1689`).
- **Ours.** A method for a function in a field, read through the store. A
  function in a list and a class are handed out as they are.
- **Decision.** Decision 1 chose each row. `store.cb === cb` is false here,
  as it is in MobX. It is true in Valtio.
- **What I would do.** Nothing. A Legend-State user who writes
  `total: () => …` expecting a computed gets a method. Our docs use getters,
  so I would not add anything for that.

### 4.2 Generator methods

- **Others.** MobX turns a generator method into a `flow`, so each step
  between two `yield`s is one action (`autoannotation.ts:77-80`).
- **Ours.** Each write in a generator body is a write of its own
  (guarantee 2).
- **Decision.** Guarantee 2 states it.
- **What I would do.** In the reference, name `batch()` for a step that makes
  several writes.

### 4.3 The base class and `#private` fields

- **Others.** MobX's `makeAutoObservable` refuses a class that has a
  superclass (`mobx/src/api/makeObservable.ts:46-49`). In Valtio, an
  arrow-function field of a class writes the raw instance, which is the
  failure `ClassyStore` removes. MobX makes no proxy for a class, so
  `#private` fields work there.
- **Ours.** Probe `private-getter.mjs`: a `ClassyStore` getter that reads a
  `#private` field works on the live store, and throws a `TypeError` on a
  snapshot. With `createClassyStore(new X())` it throws on the live store
  too. Valtio behaves the same way.
- **Decision.** Decision 11. `TUTORIAL.md:629-631` and `API_REFERENCE.md:147`
  say so.
- **What I would do.** Nothing.

## 5. `persist` (decisions 19 and 21 to 25)

### 5.1 The JSDoc of `version` and `migrate` is out of date

- **Others.** Zustand calls `migrate` whenever the stored version is not the
  configured one, higher versions included
  (`zustand/esm/middleware.mjs:560`).
- **Ours.** `migrate` is called only for a lower version, and a higher one
  is refused (`src/utils/persist/persist.ts:378-383`). That is decision 21,
  and `PERSIST_TUTORIAL.md:480-486` describes it correctly. But the option
  types say "When the stored version differs from this value, `migrate` is
  called" (`src/utils/persist/persist.types.ts:68`) and "Called when the
  stored version does not match `version`" (`:74`). This text ships in the
  `.d.ts` and shows on hover. It describes Zustand's rule, which is exactly
  what a Zustand user already expects.
- **Decision.** Decision 21 chose the behaviour. The comment was not
  updated.
- **What I would do.** Before 1.0, change both comments to "only for a
  record of a lower version; a record of a higher version is reported as
  `persist-newer` and not written over".

### 5.2 `async` `migrate` and writing back at load

- **Others.** Zustand awaits a `migrate` that returns a promise
  (`middleware.mjs:566`) and writes the migrated record back at once
  (`:590`).
- **Ours.** An `async` `migrate` is refused when `persist()` is called, and
  the migrated record is not written back.
- **Decision.** Decisions 21, 22 and 24, with reasons. The tutorial says
  so, and the type of `migrate` does not accept a promise.
- **What I would do.** Nothing.

### 5.3 Writes before the first read

- **Others.** Zustand saves on every `set`, also before hydration and with
  `skipHydration` (the `api.setState` wrapper at the top of `persistImpl`,
  `middleware.mjs:498` and on).
- **Ours.** Nothing is written until the first read (guarantee 10).
- **Decision.** Decision 21. No compared library makes this guarantee. The
  guide states it, and states that `skipHydration` without `rehydrate()`
  never saves.
- **What I would do.** Nothing.

### 5.4 Leaving out a nested field

- **Others.** Zustand's `partialize` is a function, so it can drop
  `user.token` (`middleware.mjs:501`). Legend-State saves changes by path.
- **Ours.** `properties` names top-level keys only. To drop a nested field
  you write a transform for its parent.
- **Decision.** Decision 26 keeps the options as they are.
- **What I would do.** Add a short example to the tutorial: a transform
  whose `serialize` leaves out a secret nested field. Keeping secrets out of
  storage is the common reason people reach for `partialize`.

## 6. `devtools` and `withHistory` (decisions 27 to 30)

### 6.1 `devtools()` is off by default in the usual development builds

- **Others.** Zustand is on unless `import.meta.env.MODE` is `'production'`
  (`zustand/esm/middleware.mjs:64`).
- **Ours.** The default is
  `typeof process !== 'undefined' && process.env.NODE_ENV !== 'production'`
  (`src/utils/devtools/devtools.ts:115`). A browser has no `process`.
  - Vite replaces only `process.env`, `process.env.NODE_ENV` and the same
    keys under `global` and `globalThis`. It never replaces `process` itself
    or `typeof process`. I read this in the copy of Vite 8.3.8 that the
    repository installs (`node_modules/.bun/vite@8.3.8…/vite/dist/node/chunks/node.js`,
    `definePlugin` at lines 17044-17057, and the client `process.env.NODE_ENV`
    replacement at 17206-17211).
  - I bundled the guard form with `Bun.build`, for the browser, with
    `NODE_ENV` defined as `development` (probe `run-guard.ts`). The output
    keeps `typeof process !== "undefined" && true`, and in a context without
    `process` the check is skipped.
  - Webpack 5 does not provide `process` either.

  So in a Vite, webpack 5 or Bun development build, `devtools()` connects
  nothing unless `enabled: true` is passed. `DEVTOOLS_TUTORIAL.md:152` says
  that in exactly these builds it is on. The `lost-write` check of decision
  36 uses the same guard (`src/snapshot/snapshot.ts:500`), so it never runs
  in them either. The floor test only checks that the text of the check is
  still in a development bundle (`tests/size/productionBundle.test.ts`), not
  that the check runs.
- **Decision.** Decision 27 chose "off where there is no `process`" and
  expected bundlers to turn it on. They do not. The guide contradicts the
  code.
- **What I would do.** Decide before 1.0, because a default cannot change
  after it.
  - One option: keep the inline `process.env.NODE_ENV` read, which bundlers
    replace, but guard it with `try`/`catch` instead of `typeof process`. A
    page with no bundler then still gets `false`.
  - The `CONSTRAINTS.md` floor names the `typeof` form, so changing it needs
    a decision record.
  - Whichever form is chosen, test it in a real Vite development page from
    the browser suite. I did not run a browser or Vite.
  - Next.js may provide a `process` polyfill on the client. I did not check.

### 6.2 The panel's pause button does nothing

- **Others.** Zustand handles `PAUSE_RECORDING` by toggling its recording
  flag (`middleware.mjs:297-298`), and also handles `ACTION`.
- **Ours.** `RESET`, `COMMIT`, `ROLLBACK`, `IMPORT_STATE` and the two jumps
  (`src/utils/devtools/devtools.ts:257-289`). `PAUSE_RECORDING` is ignored,
  so entries keep arriving while the panel shows recording as paused.
- **Decision.** Stage 2 listed it (Zustand and Jotai report, section 7).
  Decision 27 names the four messages it handles and says nothing about this
  one.
- **What I would do.** Add it, which is a few bytes. Or write in the guide
  that the pause button is not supported. Can follow 1.0.

### 6.3 Writes after an `await` in a method are entered as `STORE_UPDATE`

- **Others.** Zustand names an entry by the third argument of `set`, so an
  async action keeps its name after an `await`.
- **Ours.** A method is a transaction up to its first `await` (guarantee
  2), so later writes are sent as `STORE_UPDATE`. `DEVTOOLS_TUTORIAL.md`
  does not say this.
- **Decision.** Follows from decision 16 and guarantee 2. Not stated for
  `devtools`.
- **What I would do.** Add one sentence to the guide.

### 6.4 `pause()` in `withHistory` does not keep edits out of the history

- **Others.**
  - MobX-State-Tree's `UndoManager` records patches. A change made inside
    `withoutUndo` is never undone (`mst-middlewares/dist/undo-manager.d.ts`).
  - zundo restores only the fields `partialize` keeps
    (`zundo/dist/index.d.ts`).
  - `valtio-history` records only the `value` field it wraps
    (`valtio-history/src/index.js`).
- **Ours.** Undo restores a whole snapshot. Three probes
  (`history-pause.mjs`):
  - An edit made while paused, followed by a recorded edit, is undone
    together with that edit: `{"doc":"b","loaded":false}`, where the user
    paused in order to keep `loaded: true`.
  - `undo()` while paused discards the paused edit, and `redo()` does not
    bring it back: `{"doc":"b","sel":0}`.
  - `resume()` and then `undo()` treats the paused edit as a step of its
    own.

  `HISTORY_TUTORIAL.md:283` says only that `pause()` "skips history
  recording". A probe (`history-nested.mjs`) shows that `withHistory`
  accepts a nested proxy, such as `withHistory(store.doc)`, and then leaves
  a sibling `ui` field alone. That is the answer to `partialize`, but no
  document mentions it.
- **Decision.** None. Spec section 3.3, `withHistory`, is silent on pause,
  and decisions 28 to 30 do not cover it.
- **What I would do.** Before 1.0, at least document it:
  - what `pause()` does to undo;
  - that `undo()` while paused discards the paused edits;
  - that a history can be scoped to a nested object, to keep UI state out.

  Whether `pause()` should instead fold the paused edits into the entry it
  restores to is a behaviour choice. It needs a decision now, because
  changing it later would break code that relies on the current behaviour.

### 6.5 Undo restores in place

- **Others.** `valtio-history` replaces `value` with a deep clone of the
  entry on every undo (`src/index.js`, `undo`).
- **Ours.** Restored in place (decision 30). Unchanged rows keep their
  identity.
- **What I would do.** Nothing. Ours does better here.

## 7. The adapters (decisions 37 to 39)

### 7.1 Who has bindings at all

Valtio ships `vanilla`, `react` and `utils` only. Zustand ships `vanilla`,
`react` and `middleware`. Neither has a Vue, Angular or Solid binding in the
package. MobX has `mobx-vue-lite` and `mobx-angular`, which are separate
packages, and Solid 2 exports `enableExternalSource` for libraries like MobX
(`solid-js/dist/server.js:2`).

### 7.2 Vue

- **Others.** `mobx-vue-lite`'s `useLocalObservable`:
  - runs a reaction over `toJS` of the whole state on every change, which
    is a deep copy per write;
  - cleans up with `tryOnScopeDispose`, which does nothing outside a scope,
    so it is silent there;
  - returns `readonly(shallowRef)`, so a write warns in development and is
    dropped;
  - subscribes in `setup`, so on the server it leaves a listener, like
    M64.

  Its `Observer` component subscribes in `mounted`
  (`mobx-vue-lite/dist/index.mjs`).
- **Ours.**
  - The snapshot is taken when it is read (decision 37).
  - Outside a scope the adapter throws `vue-no-scope`.
  - A write throws `vue-readonly` (decision 38).
  - On the server it does not subscribe.
- **Decision.** Decisions 37 and 38. A Vue user expects a warning from a
  read-only ref and gets a `TypeError`; decision 38 chose that on purpose.
- **What I would do.** Nothing.

### 7.3 Solid on the server

- **Others.** Not applicable.
- **Ours.** The adapter cleans up in `onCleanup`. I checked by reading that
  Solid 2's `renderToString` disposes its root in a `finally`
  (`@solidjs/web/dist/server.js:1773-1808`), so a server render leaves no
  listener, unlike the old Vue case. Read, not run.
- **What I would do.** Nothing. A packed-app test that counts listeners
  after a Solid server render would pin it.

### 7.4 Angular

- **Others.** `mobx-angular` uses a structural directive whose `autorun`
  calls `detectChanges()` (`mobx-angular/fesm2022/mobx-angular.mjs:36-39`).
  It has no signals.
- **Ours.** A signal from `computed()`, updated inside `untracked()`, with
  an `{injector}` option (decision 39).
- **What I would do.** Nothing.

### 7.5 Every write wakes every reader

- **Others.** MobX through `enableExternalSource` in Solid, and through
  `Observer` in Vue, tracks each property read.
- **Ours.** The Vue ref, the Angular signal and the Solid accessor each
  change on every write to the store. A `computed` or `createMemo` that
  reads one field runs again and then stops, because its value is equal.
- **Decision.** No decision is needed: this is the design, and decision 37
  removed the costly part.
- **What I would do.** Nothing for 1.0.

## What I did not read

- Angular's own source, including `toSignal` and its `manualCleanup`
  option. Angular was not installed, so I make no claim about it.
- Svelte 5's effect scheduler in detail. Only its update-depth limit, from
  what I knew of it, is quoted above.
- Vue's `scheduler.ts` and its error handling.
- The Solid 2 client runtime, past `createSignal`'s options.
- `@legendapp/state`'s sync engine, past the local-storage plugin and the
  proxy's handling of functions. I read nothing of its React bindings.
- The internals of `mst-middlewares`' undo manager. I read only its type
  declarations.
- Immer's `finalize`, patches and `current`.
- Next.js's client `process` polyfill, which decides finding 6.1 for Next.
- From this repository: `cloneSnapshot.ts`, `collections.ts`,
  `ownership.ts`, the React and Svelte adapters, the full spec (I read
  sections 3.3 and 5 in part), and `ARCHITECTURE.md`.
- No test suite of this repository was run. Only the six probes in
  `<scratch>/probes/` were run, with Bun, against the built `dist/`.
