# 0004. The size budgets move once, to a ceiling set for the whole set of 1.0 changes

- **Status:** Accepted
- **Date:** 2026-11-25
- **Kind:** constraint
- **Label:** Before 1.0
- **Changes documented behaviour:** no

## Context

`CONSTRAINTS.md` holds a gzipped size budget for each entry point. Before
1.0, each budget was the measured size plus two to three percent: room for a
fix of a few lines, not for a feature. The main entry measured 3,661 bytes
against a budget of 3,750.

The changes decided for 1.0 in records 0001 to 0046 do not fit those
budgets, and no subset worth shipping does. Before 1.0, the floor guard
(`bun run check:floor`) read only `CONSTRAINTS.md`, saw one difference for
the whole branch, and left its own file out of its scope. One decision
record anywhere on the branch would have switched it off for every later
change.

This record is the one `CONSTRAINTS.md` points to for every size budget.

## Decision

Each budget gets a **ceiling**, set here once for the whole set of changes.

| Entry                 | Before 1.0 | Budget before 1.0 | Estimate | Ceiling | What moves it                                                    |
| --------------------- | ---------: | ----------------: | -------: | ------: | ---------------------------------------------------------------- |
| `.` (the main entry)  |      3,661 |             3,750 |    5,375 |   5,650 | The first table below                                            |
| `./utils` adds        |      2,686 |             2,750 |    4,216 |   4,650 | The second table below                                           |
| `./collections` adds  |        727 |               750 |      911 |     950 | The snapshot index, the membership rule, the mutator check       |
| `./react` adds        |      1,662 |             1,700 |    1,693 |   1,750 | The guard for a cyclic snapshot                                  |
| `./vue` adds          |        280 |               300 |      369 |     400 | The read-time ref, the server path, the setter that throws       |
| `./angular` adds      |        271 |               300 |      381 |     425 | The read-time signal, `untracked()`, the injector, its own check |
| `./solid` adds        |        312 |               335 |      346 |     375 | The read-time accessor                                           |
| `./svelte` adds       |        182 |               200 |      182 |     225 | Nothing of its own; the main entry, below                        |
| `./react/server` adds |        153 |               175 |      153 |     200 | Nothing of its own; the main entry, below                        |

All figures are gzipped bytes. An entry other than the main one is measured
together with the main entry and held to what it adds.

**How a ceiling is set.** The estimate, plus an allowance for what was
decided and never built, plus the 2% every budget carries, rounded up to the
next 25 bytes. The allowances: 80 bytes on the main entry, because two built
combinations came out above the sum of their parts; 30 on `./utils` for
three parts of records 0021 and 0024 that no prototype holds; 20 on `./vue`
for the setter that throws; 30 on `./angular` for its own context check.

**Two ceilings raised for drift, 2026-12-08.** `./svelte` from 200 to 225,
and `./react/server` from 175 to 200. No decision changes either entry, so
their ceilings had no allowance. But what an entry adds is measured with the
main entry in the same bundle, and it moves when the main entry grows while
the entry's own code stays the same. At the commit "feat(snapshot): carry
class getters on one derived prototype per class" the main entry grew by
254 bytes. The minified code `./svelte` adds stayed at 413 bytes, but its
gzipped share went from 187 to 200 bytes, its ceiling. `./react/server` went
from 160 to 168 bytes the same way. At the start of stage 4 they measured
182 and 153, and no decision plans a change to either. The main entry may
still grow about
535 bytes before its own ceiling. So each of the two gets an allowance of 25
bytes for this drift, set the way the other ceilings were: the starting
figure plus 25, plus 2%, rounded up to the next 25 bytes. The other entries
already have that much room under their ceilings.

**Two ceilings raised for defects, 2026-12-22.** The main entry from 5,575
to 5,650, and `./utils` from 4,350 to 4,650. An independent review of the
finished work found defects that lose or corrupt a user's data, or show a
component the state of an older snapshot. The two ceilings were estimates of the
changes decided before that review, so they have no room for the repairs.
Record 0050 and the smaller repairs beside it bring the main entry to 5,519
bytes. Record 0049 brings what `./utils` adds to 4,554 bytes. Each new ceiling
is the measured size plus 2%, rounded up to the next 25 bytes. Leaving the
defects in 1.0 to keep an estimate was the alternative, and no dead code was
left to pay for them. The sizes are measured with the Bun version that CI
pins, 1.4.4: Bun 1.5.0 gives figures about 45 bytes lower for the same build.

**The main entry, change by change.**

| Change                                                                | Record       |  Bytes |
| --------------------------------------------------------------------- | ------------ | -----: |
| The rule for functions                                                | 0001         |   +228 |
| `defineProperty` as a write                                           | 0002         |    +49 |
| The walk to a detached parent removed                                 | 0003         |    −36 |
| Raw values on write, and a child kept when its container is frozen    | 0005         |   +104 |
| Searches that find the object the caller holds                        | 0006         |   +168 |
| `has` and `ownKeys` traps, a missing property as a value              | 0007         |   +156 |
| A delete that removes nothing                                         | 0008         |    +11 |
| A plain object from another realm                                     | 0009         |    +81 |
| Getters: one kind of dependency, errors, a getter that writes         | 0010         |   +281 |
| The base class                                                        | 0011         |    +13 |
| A table per prototype in place of a descriptor lookup                 | 0012         |   +180 |
| The delivery queue with its bound, setters, the rejection handler     | 0013 to 0015 |   +219 |
| The check for an `async` function in `batch()`                        | 0016         |    +50 |
| Dead lines removed                                                    | 0020         |    −32 |
| The hook through which `devtools` names a method                      | 0027         |    +12 |
| Class getters on a derived prototype, and `this` in a snapshot getter | 0043         |   +239 |
| A snapshot keeps a cycle                                              | 0044         |     −9 |
| Sum                                                                   |              | +1,714 |

Measured on top of another change, not alone: record 0001 (on the strict
rule, record 0002 and the base class; the row is the three together, 3,951
bytes, less the other two), the later parts of records 0005, 0006, 0010 and
0012 (each on the part before it), and record 0027 (on the first form of its
entries). Every other row is one change measured alone against the code
before 1.0. The sum puts the main entry near 5,375 bytes, 47% above its size
before 1.0. The messages were measured as the prototypes wrote them; the
codes of record 0035 shorten them, by about 100 bytes for the first set and
an unmeasured amount for the rest.

**What `./utils` adds, change by change.**

| Change                                                           | Record             |  Bytes |
| ---------------------------------------------------------------- | ------------------ | -----: |
| `persist`, `history` and `devtools` as one build                 | 0019 to 0025, 0027 |   +710 |
| The `persist` rules of records 0021 to 0024, in their final form | 0021 to 0024       |   +245 |
| The naming moved out of the core into `devtools.ts`              | 0027               |    +57 |
| The root store's getter values in what `devtools` sends          | 0027, 0043         |    +95 |
| Restore in place                                                 | 0030               |   +113 |
| Each object entered once per restore                             | 0030               |    +16 |
| A container that would refuse the restore is replaced            | 0030               |   +211 |
| `cloneSnapshot` made safe for a cycle                            | 0044               |    +21 |
| `subscribeKey` without a snapshot of the whole store             | 0031               |    +62 |
| Sum                                                              |                    | +1,530 |

The sum is 4,216 bytes. The first row is the first combined build of the
`persist`, `history` and `devtools` changes; the second is what the rules of
records 0021 to 0024 add to it in their final form, without a write-back
after a migration. Three small parts of those records are in neither build,
and the ceiling has 30 bytes for them.

The +57 for the naming is what `./utils` adds on top of the main entry, as
every row of this table counts. Record 0027 gives 403 bytes for its entries
and 452 with the hook form, a difference of 49. The two figures differ by 8
bytes because the main entry is 8 bytes smaller with the hook.

**How a budget moves, and what enforces it.**

- The first commit of the work is tooling only. `budgets.json` gets a
  `ceiling` beside each budget, and the size script fails when a budget is
  above its ceiling or a measured size is above its budget.
- **A ceiling does not move with the work.** The floor guard refuses a
  commit that changes an existing ceiling together with anything else. The
  first commit, which adds the ceilings, is the one exception, because there
  is none before it. A ceiling changes only in a commit that holds the new
  number and this record's reason for it, and nothing more, so it cannot
  ride along with the change that needs it.
- **A budget moves with a line in this record.** The floor guard reads
  `budgets.json` and `limits.json` as well as `CONSTRAINTS.md`, and blocks a
  budget or a cost limit that rises unless the same commit adds a line to
  this record: a budget or a cost limit that rises needs its line here. A
  rule of `CONSTRAINTS.md` that is loosened needs a line in any record.
- **The guard checks every commit, itself included.** It walks the commits
  from its start to the head and judges each against its parent. Its start
  is the merge base with `main`, or, while `main` does not hold
  `CONSTRAINTS.md`, the commit that added that file: the commits before it
  were made with no bar. The branch is kept linear, and the guard fails on a
  merge commit in its range rather than judge one. Last, it judges the
  working tree (staged, unstaged and untracked files) against the head, so
  that it is useful before a commit too. CI runs it on the pull request, and
  it is run before each push.
- **Bar files.** Three files hold a part of the bar outside
  `CONSTRAINTS.md`: the guard's own file `scripts/floor-guard.mjs`, the
  coverage settings in `packages/classy-store/bunfig.toml`, and the list of
  target files in `packages/classy-store/tests/mutation/runMutation.ts`.
  The guard cannot read a loosened rule out of its own regular expressions,
  so every change to one of these files counts as a change to the bar: the
  commit passes only if it adds a line to a record under `docs/decisions/`
  that says what changed and why. A change that tightens needs the line
  too; it is one line. The guard does not scan its own file for its own
  patterns, and the fixtures of its tests are put together when a test
  runs, so that no file in the repository holds a line the guard would
  flag. The first commit passes this rule like any other, with its lines in
  the section "Changes to the tooling" below.
- **A test made smaller is named in the commit message.** The floor forbids
  a deleted test file and a test file left with fewer assertions. Judged
  per commit, that rule would also block two changes the work allows: a
  test of public behaviour that a decision changes, and a test of internal
  state rewritten when the internals change. Such a commit passes only if
  its message has a line `Test-change: <path>: <reason>` for each such
  file, and the reason names a decision (`decision N`) or the test of
  public behaviour that covers the same fact (a path to a test file). In
  the working tree, where no message exists yet, the guard reports it as a
  note.
- **Where the numbers live.** `budgets.json` holds each entry as
  `{"budget": …, "ceiling": …}`. An entry with no ceiling fails the size
  script, as one with no budget does. The size rows of `CONSTRAINTS.md`
  stop repeating the numbers and name `budgets.json`, so that a budget that
  moves changes one file and the two cannot drift apart.
- **Each rule has a test.** The first commit adds tests for the size
  script's two failures and for each rule of the guard, run on throwaway
  repositories made by the test.
- A commit that grows an entry sets that entry's budget to its new measured
  size plus 2%, adds a line with the measured size to the section "Measured
  sizes" below, and stays under the ceiling.
- When the 1.0 work ends, before the release, every budget is the final measured size plus 2%.
- **A ceiling is an estimate and a tripwire, not a measurement.** A change
  that would pass a ceiling is not committed, and the question goes back to a
  decision.
- **The cost limits** of `CONSTRAINTS.md` are expected to hold; the whole set
  was never timed. When the work ends, the baselines are recorded again. A
  limit that can be tightened is tightened to the highest new run times 1.2.
  A limit that would have to rise needs a line in this record, like a
  budget.
- The owner delegated these decisions on 2026-11-19, except merging into
  `main` and releasing, and this record is approved under that delegation.
  The two sentences of `CONSTRAINTS.md` that say a record is one "that the
  owner approved" and that "the owner has not reviewed it yet" are brought in
  line with that in the first commit.

## Alternatives considered

### Keep the budgets from before 1.0

No subset of the decided changes worth shipping fits them.

### Let a ceiling rise under the same condition as a budget

A ceiling that moves with a line in the record is a sentence, not a check.

### Ceilings below their own estimate plus 2%

An earlier set had this for `./react`, `./vue` and `./angular`, so the last
step of the work would have failed on its own estimates. Every ceiling now
follows the one rule above.

### What was cut to keep the size down

Long error messages; refusals in the `defineProperty` trap (160 bytes,
record 0002); recording reads outside a getter's own node (124, record
0010); cached getter errors (73, record 0010); the changed-keys rebuild of a
snapshot (270, record 0046); an index beside live collections (339, record
0042); and every development warning but one (record 0036).

## Consequences

- What the larger items buy:
  - 239 bytes (0043): a snapshot lists the store's keys, a snapshot of a
    class with getters is four times faster to make, and `this` in a
    snapshot getter is right.
  - 219 bytes (0013 to 0015): no stack overflow and no hung event loop when
    a subscriber writes, and faster ordinary writes.
  - 281 bytes (0010): five getter defects removed, a cached getter read a
    quarter faster, and a getter that writes its own store is told so on
    both layers.
  - 168 bytes (0006): `includes()` and `indexOf()` find the object the
    caller holds, in about 1% of the time they took before 1.0.
  - 228 bytes (0001): one rule for every function a store holds, a method
    in an object literal that stays a transaction, and arrow-function
    methods that work.
  - 156 bytes (0007): getters that use `in` or `Object.keys(this)` stop
    going stale. It serves fewer users than the others.
  - 180 bytes (0012): a field read 2.7 times faster on JavaScriptCore and a
    fifth faster on V8.
  - 81 bytes (0009): a rare case, taken because it cannot be added later.
- The decided set was never built as one. Two built combinations came out
  above the sum of their parts (the trap changes 650 bytes against 617, the
  snapshot changes 243 against 230) and one below it (raw values, the
  searches, the freeze, `defineProperty` and the table per prototype, 465
  against 486).
- Only `CLAUDE.md` gives a size figure: "about 3.7 KB", and "about 4.9 KB
  with the React hooks". The README gives none. Both figures in `CLAUDE.md`
  change to the measured figures when the work ends, before the release.
- Open again when a change cannot be made under its ceiling.

## Measured sizes

One line per commit that grows an entry. A commit cannot name its own hash,
so the first column of both tables holds the commit's subject.

| Commit                                                                                                           | Entry           | Measured bytes | New budget |
| ---------------------------------------------------------------------------------------------------------------- | --------------- | -------------: | ---------: |
| perf: decide getters from a table per prototype, not a descriptor walk                                           | `.`             |          3,768 |      3,844 |
| fix: make a delete that removes nothing no change                                                                | `.`             |          3,776 |      3,852 |
| fix: make a definition through the store a write                                                                 | `.`             |          3,847 |      3,924 |
| fix: store raw values on write, and keep a child through a freeze                                                | `.`             |          3,972 |      4,052 |
| feat(core): make a function in a field a method when it is read through the store                                | `.`             |          4,161 |      4,245 |
| fix: make the searches of a list find the object the caller holds                                                | `.`             |          4,354 |      4,442 |
| fix: treat a plain object from another realm as state                                                            | `.`             |          4,419 |      4,508 |
| perf(internal): keep isPlainObject small enough to inline                                                        | `.`             |          4,421 |      4,510 |
| fix(snapshot): keep the memo map nested getters fill, and report a snapshot getter cycle                         | `.`             |          4,491 |      4,581 |
| fix(core): use one kind of getter dependency, stamped with its node's version                                    | `.`             |          4,541 |      4,632 |
| fix(getters): record a dependency on a getter that threw, on both layers                                         | `.`             |          4,573 |      4,665 |
| feat(getters): throw when a getter writes the object it is computed on, on the live store                        | `.`             |          4,615 |      4,708 |
| feat(getters): throw when a snapshot getter writes `this`, in any code                                           | `.`             |          4,645 |      4,738 |
| feat(getters): count the live object as running while its snapshot getter runs                                   | `.`             |          4,686 |      4,780 |
| fix(getters): track `key in this` and the keys of `this` on the live store                                       | `.`             |          4,785 |      4,881 |
| feat(snapshot): carry class getters on one derived prototype per class                                           | `.`             |          5,039 |      5,140 |
| feat(snapshot): keep a cycle in a snapshot                                                                       | `.`             |          5,062 |      5,164 |
| feat(snapshot): keep a cycle in a snapshot                                                                       | `./utils`       |          2,715 |      2,770 |
| feat(types): keep a tuple a tuple, and give collection snapshots no mutators                                     | `./collections` |            755 |        771 |
| feat(core): deliver through one queue, with a bound                                                              | `.`             |          5,200 |      5,304 |
| feat(core): guard the report of a subscriber's error, and catch a rejection                                      | `.`             |          5,228 |      5,333 |
| feat(core): make a setter a transaction                                                                          | `.`             |          5,247 |      5,352 |
| feat(core): refuse a promise in batch() by its type, and an async function when it runs                          | `.`             |          5,276 |      5,382 |
| feat(collections): give reactive collections one membership rule                                                 | `./collections` |            790 |        806 |
| feat(collections): answer `has()` and `get()` on a collection snapshot from an index                             | `./collections` |            885 |        903 |
| feat(persist): restore before persist() returns when the storage is synchronous                                  | `./utils`       |          2,720 |      2,775 |
| feat(persist): report every stored record persist cannot use, and keep what it could not restore                 | `./utils`       |          2,949 |      3,008 |
| feat(persist): let a handle write only after it has read                                                         | `./utils`       |          3,002 |      3,063 |
| feat(persist): validate the options of persist() when it is called                                               | `./utils`       |          3,104 |      3,167 |
| feat(persist): make a restore all or nothing                                                                     | `./utils`       |          3,111 |      3,174 |
| feat(persist): flush a pending save on pagehide, and write back only an expiry stamp                             | `./utils`       |          3,163 |      3,227 |
| feat(persist): ignore a storage event from another storage area                                                  | `./utils`       |          3,183 |      3,247 |
| feat(devtools): name entries after the method, through a hook in the core                                        | `.`             |          5,291 |      5,397 |
| feat(devtools): name entries after the method, through a hook in the core                                        | `./utils`       |          3,295 |      3,361 |
| feat(devtools): make a jump exact, through one restore shared with withHistory                                   | `./utils`       |          3,545 |      3,616 |
| feat(devtools): turn it on by default only where NODE_ENV says development                                       | `./utils`       |          3,555 |      3,627 |
| feat(devtools): send the root store's class getter values                                                        | `./utils`       |          3,656 |      3,730 |
| feat(history): restore a nested object in place on undo and time travel                                          | `./utils`       |          3,974 |      4,054 |
| perf(subscribeKey): read the live value, without a snapshot of the whole store                                   | `./utils`       |          3,997 |      4,077 |
| feat(core): add the base class ClassyStore                                                                       | `.`             |          5,306 |      5,413 |
| feat(vue): build the snapshot at the read, subscribe to nothing on the server, and return a read-only ref        | `./vue`         |            346 |        353 |
| feat(angular): build the snapshot at the read, update in untracked(), take an injector, check the context itself | `./angular`     |            349 |        356 |
| feat(snapshot): report a lost write once, in development only                                                    | `.`             |          5,321 |      5,428 |
| fix(snapshot): mark a store as checked in every build, so production reads the environment once per task (R1)    | `.`             |          5,341 |      5,448 |
| fix(persist): restore a stored object or array into the live container, in place                                 | `./utils`       |          4,177 |      4,261 |
| fix: run development-only code where a bundler replaced NODE_ENV (C6.1)                                          | `.`             |          5,346 |      5,453 |
| fix: run development-only code where a bundler replaced NODE_ENV (C6.1)                                          | `./utils`       |          4,189 |      4,273 |
| fix(devtools): handle the panel's pause button (C6.2)                                                            | `./utils`       |          4,220 |      4,305 |
| fix(snapshot): reuse a getter's memo on a later snapshot only for the same getter                                | `.`             |          5,359 |      5,467 |
| fix(snapshot): reuse a getter's memo on a later snapshot only for the same getter                                | `./utils`       |          4,221 |      4,306 |
| fix(snapshot): run a getter that read nothing once per snapshot                                                  | `.`             |          5,363 |      5,471 |
| fix(snapshot): run a getter that read nothing once per snapshot                                                  | `./utils`       |          4,222 |      4,307 |
| fix(snapshot): run a snapshot getter that read a live store once per snapshot                                    | `.`             |          5,388 |      5,496 |
| fix(core): store the snapshot behind a tracking proxy given to a definition                                      | `./utils`       |          4,231 |      4,316 |
| fix(core): refuse a same-value write to a property the raw object would refuse                                   | `.`             |          5,415 |      5,524 |
| fix(devtools): follow what the real Redux DevTools extension does with pause, maxAge and filters                 | `./utils`       |          4,204 |      4,307 |
| fix(snapshot): run a getter once per snapshot when its result can read `this` later                              | `.`             |          5,519 |      5,630 |
| fix(persist): replace the data a restore brings, and enter only objects with a life of their own                 | `./utils`       |          4,554 |      4,646 |

## Changes to the tooling

One line per commit that changes a bar file (`scripts/floor-guard.mjs`,
`packages/classy-store/bunfig.toml` or
`packages/classy-store/tests/mutation/runMutation.ts`), or that loosens or
removes a rule of `CONSTRAINTS.md`.

| Commit                                                                                                           | File                      | What changed                                                                                                                                                                                                                                                                                                         | Why                                                                                                                                            |
| ---------------------------------------------------------------------------------------------------------------- | ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| build: add the size ceilings and make the floor guard judge every commit                                         | `scripts/floor-guard.mjs` | Judges each commit against its parent, from the merge base with `main` or the commit that added `CONSTRAINTS.md`, then the working tree; fails on a merge commit; reads `budgets.json` and `limits.json`; the ceiling rule; the three bar files; a record line in place of a touched record; the `Test-change:` line | This decision. The guard saw one difference for the whole branch, one record anywhere switched it off, and it left its own file out            |
| build: add the size ceilings and make the floor guard judge every commit                                         | `CONSTRAINTS.md`          | The nine size rows become one that names `budgets.json`. The floor's rule on a smaller test admits a `Test-change:` line, and its rule on a loosened rule asks for a line in a record. Three floor rules are added: the bar files, budgets and limits, ceilings                                                      | This decision. A budget has one place, and judged per commit the floor allows the test changes a decision makes                                |
| fix(floor): judge a pull request's head, not the merge CI checks out                                             | `scripts/floor-guard.mjs` | A `--head <ref>` option: the walk ends at that commit, and the working tree is not judged. CI passes the pull request's head                                                                                                                                                                                         | On a pull request, CI checks out a merge of the head into `main`, and the guard failed on that merge commit, which is not part of the branch   |
| chore: set every budget to its final size plus 2%, tighten the cost limits and record the baselines again (T-59) | `CONSTRAINTS.md`          | The eight cost limits are tightened to the highest of the new runs times 1.2, rounded up to two significant figures, and the note on cost says so and that they were set again here. The measured list of equivalent mutants is 68 entries, 9 of them dead code (was 78 and 25)                                      | Decision 4, T-59: after the fixes of the stage 4 reviews, a limit that can be tightened is tightened, and the count is what the lists hold now |
