# 0036. One build, and one development-only check in 1.0

- **Status:** Accepted
- **Date:** 2026-11-25
- **Kind:** diagnostics
- **Label:** Before 1.0 for the guard's rule and the default of `devtools`;
  the check can follow 1.0
- **Changes documented behaviour:** no

## Context

Several silent failures stay in 1.0. The first is an arrow-function method
that writes to the raw instance. The base class of record 0011 removes it
only for a class that is changed to extend it; `createClassyStore(new X())`
stays documented, and a class that extends something else has no other way.
The same failure comes from a constructor that starts a timer, and from a
write through the raw object.

A development-only check must cost production nothing, and must not break
the cost limits of `CONSTRAINTS.md`.

## Decision

- 1.0 ships one build. Export conditions are not used.
- It has one check that runs in development only: **the report of a lost
  write.** When a snapshot is asked for and a field of the raw object has
  changed without a write through the store, the library logs it once, with
  the code `lost-write` and the name of the field. The comparison runs at
  most once per task for a store, however often its snapshot is asked for in
  that task.
- **The cost limits come first.** The core benchmark loads the built file as
  it is, with `NODE_ENV` not set, so it measures the development path, and it
  keeps doing so. The limits have to hold there with the check in.
- **The benchmark has to see it.** Each sample of the benchmark is one loop
  in one task, so a check that runs once per task costs a sample one
  comparison. So a row is first added to the benchmark that takes one cached
  snapshot per task of the 1,000-row store, and it is recorded without the
  check. The check lands only if that row with the check in stays below the
  benchmark's `snapshot.afterWrite` for the same store, on both engines. The
  figure goes into this record as the stated cost of the development path.
  If the check cannot meet that, it does not ship in 1.0; it is a report and
  can arrive in any release.
- **The row awaits between two snapshots.** It awaits a resolved promise
  between two snapshots, so each snapshot is taken after the microtasks
  queued before it have run, and the await is part of its time. "Once per
  task" therefore means: the check marks the store as checked, and a
  microtask it queues clears the mark.
- **The guard form.** A development-only check is guarded by an inline read
  of `process.env.NODE_ENV` at its call site, after a test that is cheap and
  almost always false, and behind `typeof process`; stage 4 replaced the
  `typeof` test with a `try` around the read (finding C6.1, below). That
  form becomes a floor
  rule of `CONSTRAINTS.md`, held by a test that bundles the built file for
  production and asserts that no development text and no `console.warn` is
  left in it. The default of `devtools({enabled})` reads the environment the
  same way (record 0027).
- **How the test knows development text.** A development-only report is
  written with `console.warn`, and nothing else in the library calls
  `console.warn`. Its code is listed in
  `packages/classy-store/tests/size/developmentOnly.json`, which is empty
  until the check of this record lands. `bun run size` already bundles every
  entry for production, with `NODE_ENV` set to `production`; it fails when
  such a bundle holds `console.warn` or a listed code. A unit test bundles a
  fixture written in the guard form, once for production and once for
  development, and asserts that its marker text and its `console.warn` are
  gone from the first and present in the second. So the form is held from
  the first commit, before any check exists, and the floor rule names both.
- **What 1.0 still does not catch** is listed on the page of error codes
  (record 0035): a native `Map` or `Set` in a store, an unmarked nested class
  instance, a `Date` changed in place, a getter that reads another store or a
  static, a result of a getter that is mutated, a named property on an
  array, an own-property check inside a getter, and a prototype changed after
  its first read through a store.
- Other warnings follow in a 1.x release.

## Alternatives considered

### Export conditions (`development` and `production`)

Plain Node, `bun test` and an unminified bundle would load the production
build in silence, the published files double, and `check:package` does not
check the second branch.

### The check on every cached snapshot

As first built, the check compares the fields every time a cached snapshot
is handed out. That is eleven to thirteen times dearer and would put the
cached-snapshot ratio far above its limit on both engines.

### The check always on

It is 168 to 309 bytes. Behind the guard it costs production a few bytes.

### Four more development warnings

Five development warnings were built. The fifth, the report of a lost
write, ships in the better form described above. The other four are not
ready: a warning that fires for correct code and cannot be silenced is worse
than none. The one for an unmarked class instance fires for seven kinds of
object that are no mistake, and one for a write after an `await` would fire
for the ordinary `async` method.

### A module-level constant for the environment

It leaked 218 bytes into the production bundle, where an inline read cost 6.

## Consequences

- The check found six of seven lost writes in a prototype and reported
  nothing that was not one.
- An inline read on the path of a write cost 184 nanoseconds on unbundled
  Node, which is why the guard reads the environment after a cheap test.
- The once-per-task form was built in stage 4 (T-56), behind the guard, and
  met the condition below on both engines.
- A cached `snapshot()` now asks a set whether its store was checked in this
  task, in every build, because a bundler cannot drop that call: about 2
  nanoseconds on Bun and 3.5 on Node, inside the cost limit on both. A
  production bundle of the main entry grows by 15 bytes gzipped.
- The store is marked as checked in every build, before the environment is
  read (finding R1 of the stage 4 review). Where only development marked it,
  every cached snapshot read `process.env.NODE_ENV` in production on
  unbundled Node, about 200 nanoseconds each. The cost in production is
  stated below.
- An application takes about one snapshot per store per task and pays for
  the comparison each time in development.

## Measured cost of the development path

Measured in stage 4 with the core benchmark, which loads the built file with
`NODE_ENV` not set: every figure is on the development path. The
row `snapshot.task` (T-55) takes one cached snapshot per task of the
1,000-row store of `snapshot.afterWrite`, so the comparison runs at every
snapshot of it. Three rounds, alternating the commit of T-55 (without the
check) and T-56 (with it), five runs each, on an Apple M1 Max with no other
agent at work: the median of the three round medians, in nanoseconds per
operation, and in brackets the lowest and highest run of all three rounds.

| Commit | Row                   | Engine |         Without the check |            With the check |
| ------ | --------------------- | ------ | ------------------------: | ------------------------: |
| T-56   | `snapshot.task`       | Bun    |          28.6 (28.3–33.9) |             345 (338–498) |
| T-56   | `snapshot.afterWrite` | Bun    | 130,521 (127,653–134,661) | 129,525 (127,754–131,443) |
| T-56   | `snapshot.task`       | Node   |          50.9 (48.5–55.5) |             661 (646–676) |
| T-56   | `snapshot.afterWrite` | Node   |    55,145 (53,495–60,120) |    54,596 (52,679–57,187) |
| T-56   | `snapshot.cached`     | Bun    |          4.97 (4.72–5.63) |          7.09 (6.96–7.75) |
| T-56   | `snapshot.cached`     | Node   |          14.9 (14.6–16.8) |          18.3 (17.8–19.2) |

**The condition holds.** With the check in, `snapshot.task` stays below
`snapshot.afterWrite` on both engines: about 1/375 of it on Bun and 1/80 on
Node. **The stated cost of the development path** is about 320 nanoseconds
on Bun and 610 on Node for each store, each task, in which a cached snapshot
is asked for: the read of the environment, the comparison of the store's own
fields, and the microtask that clears the mark. The snapshot ratio of
`CONSTRAINTS.md` stays inside its limit: 3.2 against 10 on Bun, 0.82
against 1.8 on Node (2.5 and 0.67 without the check).

## Measured cost in production

Two rows of the core benchmark, `snapshot.cached.production` and
`snapshot.task.production`, are the twins of `snapshot.cached` and
`snapshot.task` run with `NODE_ENV` set to `production`, the path of a Node
server with no bundler. Measured in stage 4 for finding R1: three rounds,
alternating the commit before the fix and the fix, five runs each, with
other agents at work on the machine. The median of the three round medians,
in nanoseconds per operation, and in brackets the lowest and highest run of
all three rounds.

| Row                          | Engine |            Before the fix |              With the fix |
| ---------------------------- | ------ | ------------------------: | ------------------------: |
| `snapshot.cached.production` | Bun    |           10.4 (9.4–22.6) |              13 (10–20.4) |
| `snapshot.cached.production` | Node   |             210 (203–212) |            19 (18.1–29.4) |
| `snapshot.task.production`   | Bun    |          31.4 (30.1–50.7) |           99.6 (91.3–232) |
| `snapshot.task.production`   | Node   |             242 (236–252) |             304 (291–499) |
| `snapshot.cached`            | Bun    |            7.56 (7.06–13) |          7.78 (7.22–10.3) |
| `snapshot.cached`            | Node   |            18.7 (18–19.6) |          18.5 (17.9–26.3) |
| `snapshot.task`              | Bun    |             359 (341–534) |             348 (342–637) |
| `snapshot.task`              | Node   |             669 (653–686) |           682 (657–1,006) |
| `snapshot.afterWrite`        | Bun    | 131,597 (125,117–215,906) | 128,113 (126,005–218,411) |
| `snapshot.afterWrite`        | Node   |    55,360 (53,760–56,990) |    55,900 (53,096–81,140) |

**What production pays.** On every cached snapshot, the set lookup. Once per
store per task in which a cached snapshot is asked for: the mark, and on
unbundled Node one read of the environment. Once per task: the microtask
that clears the marks. On Node a cached snapshot in production costs what it
costs in development, about 19 nanoseconds, not 210. A store's first cached
snapshot of a task costs about 70 nanoseconds more on Bun and 60 more on
Node than before the fix, the mark and the microtask; that is the price of
not reading the environment on every other one. A production bundle drops
the read and the comparison and keeps the mark: the main entry is 5,341
bytes gzipped, 20 more than before the fix. The development path is
unchanged: `snapshot.cached` and `snapshot.task` stay inside the spread of
the commit before, and `snapshot.task` stays below `snapshot.afterWrite` on
both engines.

## The form after finding C6.1

The `typeof process` test made the check dead in every browser development
build: Vite, webpack 5, Bun and esbuild replace `process.env.NODE_ENV` but
leave `typeof process`, and a page has no `process`. So `devtools()`
connected nothing by default there, and `lost-write` never ran. Stage 4
replaced the test with the inline read inside `try`, the check inside the
`if` (form B):

```ts
try {
  if (process.env.NODE_ENV !== 'production') {
    // the development-only check
  }
} catch {
  // No `process`, and nothing replaced the read: production.
}
```

A spike bundled each form with every bundler the repository installs, for
development and for production, and ran the output without `process`. "yes"
or "no" says whether the marker text and `console.warn` were in the output;
"warn", "silent" and "throws" say what running it without `process` did.
Form A is the `typeof` test, C sets a `let` inside `try` and tests it
after, D is the bare read.

| Bundler, build                                         | A           | B                     | C         | D         |
| ------------------------------------------------------ | ----------- | --------------------- | --------- | --------- |
| Unbundled page, no `process`                           | silent      | silent                | silent    | throws    |
| Unbundled Node or Bun, `NODE_ENV` unset or development | warn        | warn                  | warn      | warn      |
| Unbundled Node or Bun, `NODE_ENV=production`           | silent      | silent                | silent    | silent    |
| `Bun.build`, development                               | yes, silent | yes, warn             | yes, warn | yes, warn |
| `Bun.build`, production, minified                      | no          | no (empty `try` left) | yes       | no        |
| esbuild 0.28, development                              | yes, silent | yes, warn             | yes, warn | yes, warn |
| esbuild, production, minified                          | no          | no                    | yes       | no        |
| Vite 8 build with `NODE_ENV=development`               | yes, silent | yes, warn             | yes, warn | yes, warn |
| Vite build, `--mode production`                        | no          | no                    | yes       | no        |
| Vite dev server (dependency and linked package)        | silent      | warn                  | warn      | warn      |
| webpack 5, development                                 | yes, silent | yes, warn             | yes, warn | yes, warn |
| webpack 5, production                                  | no          | no                    | yes       | no        |
| Next.js 16 `next dev` (Turbopack supplies `process`)   | runs        | runs                  | runs      | runs      |
| Next.js 16 `next build`                                | no          | no                    | no        | no        |
| `@angular/build` 22, development                       | yes, silent | yes, warn             | yes, warn | yes, warn |
| `@angular/build` 22, production                        | no          | no                    | yes       | no        |

**Why B.** It is the only form that runs wherever a bundler set `NODE_ENV`
to anything but `production`, is dropped from every production bundle, and
never throws. Its costs: `Bun.build` leaves an empty `try {} catch {}` in
production, and the `catch` also hides an error the check itself throws, so
a test of a check asserts that its report appears, not only that nothing
throws. `productionBundle.test.ts` runs the development bundle of the form
in a `node:vm` context without `process` and sees the report, and runs the
unbundled form there and sees none and no error. A Vite build with
`--mode development` keeps `NODE_ENV` at `production` unless the shell or
`.env.development` sets it; Angular's builder never defines it, and
esbuild's own default applies: `production` when it minifies.
