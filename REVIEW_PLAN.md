# Pre-1.0 review and refactor plan

Working plan for the deep review of `@codebelt/classy-store` before 1.0.0 is
published. Not part of the published docs; delete it when the work is done.

## Status

Read this first. Whoever finishes a stage updates its row: the state, the
commit it ended on, and where its report is.

| Stage                 | State                                                                        | Ended on  | Report                                                                                                                    |
| --------------------- | ---------------------------------------------------------------------------- | --------- | ------------------------------------------------------------------------------------------------------------------------- |
| Plan                  | Revised 2026-11-18 after a check against the repository at `7540662`         |           |                                                                                                                           |
| 1. Safety net         | Done 2026-11-18                                                              | `5bc4008` | `review/stage-1-report.md`                                                                                                |
| 2. Library comparison | Done 2026-11-19                                                              | `1b426fb` | `review/stage-2-report.md`, with the eleven reports in `review/stage-2/`                                                  |
| 3. Design review      | Done 2026-11-25. Paused from 2026-11-19 to 2026-11-24 at the owner's request | `b080def` | `review/stage-3-report.md`, the decision document `review/stage-3-decisions.md`, the working reports in `review/stage-3/` |
| 4. Refactor           | Done 2026-12-08, with a pause at the owner's request                         | `5c23db3` | `review/stage-4-report.md`, `review/stage-4/`                                                                             |
| 5. Release            | Not started                                                                  |           |                                                                                                                           |

## Where stage 3 ended

Updated 2026-11-25. The owner paused the work on 2026-11-19 and lifted the
pause on 2026-11-24: "The pause is over, carry on with stage 3."

**Done:**

- Step 1, the merge: `review/stage-3/merged.md`. 77 distinct issues (`M1` to
  `M77`), 29 contradictions between reports, and the order the issues depend
  on each other.
- Step 2, our own code: `review/stage-3/own-code.md`.
- Step 3, the spikes. First wave: `spike-traps.md`, `spike-getters.md` and
  `spike-delivery.md`. Second wave: `pinned.md`, `persist-devtools.md`,
  `devbuild.md`, `adapters-collections.md`, `spike-snapshots.md`,
  `spike-classes.md` and `spike-classes-2.md`. All are in `review/stage-3/`.
  `spike-ownership.md` was not given to an agent: the own-code review ran its
  main spikes.
- Steps 4 to 6, the decision document: `review/stage-3-decisions.md`, 46
  decisions, the guarantees of 1.0, the proposals not taken, and the order
  for stage 4.
- The first adversarial review of that document: `adversarial-whole.md`,
  `adversarial-core.md` and `adversarial-edges.md`, 58 objections. The
  section "Objections and answers" of the decision document answers each.
- Three follow-up spikes the review asked for: `spike-functions.md`,
  `spike-combos.md` and `spike-core-2.md`. Nine entries of the decision
  document (1, 5, 6, 10, 11, 12, 27, 30 and 43) were decided again from
  them, and the size ceilings were set again.
- The timings that were open: the trap combination, the ownership patch
  `x2`, the dead-code patch `r5`, the table per prototype and the
  `activeTracker()` ternary. They are in the reports that hold the patches.

- The second adversarial review: `adversarial-2-whole.md` (14 objections, 5
  "wrong") and `adversarial-2-core.md` (16 objections, 6 "wrong").

- The second round is answered in full, in a second table of "Objections
  and answers". Two more spikes were run for it: `spike-functions-2.md` (the
  rule for functions, in a form that never changes the object) and
  `spike-core-3.md` (a snapshot getter that reaches the live store, the
  table per prototype that grew with absent keys, an undo into a container
  that cannot be written). Decisions 1, 10, 11, 12, 29 and 30 were decided
  again from them, and 21 to 24, 4, 27 and 36 from the review itself.

- The third and last adversarial review: `adversarial-3.md`, 17 objections,
  4 "wrong", answered in a third table. Two last spikes were run for it:
  `spike-functions-3.md` (only a class is handed out as data, and a short
  path for a method already handed out) and `spike-persist-2.md` (the
  `persist` rules built once and run through 33 paths). Decision 1 and
  decisions 19 and 21 to 24 were decided again from them.
- **The decision document is decided.** Its last section says which two
  decisions were made after the last round and have not been read by a
  reviewer: 1, and the `persist` rules. The independent review of stage 4
  reads those first.
- The core benchmark's `--only` takes a list of metrics, at the owner's
  request, so a timing of a few metrics takes seconds.

- Step 7, two of three documents: the spec at `review/spec.md` and 46
  decision records with an index under `docs/decisions/`. Both are committed
  as their writers left them and **have not been checked** against the
  decision document. `review/stage-3/step7-open-points.md` holds what the
  writers left open; the spec's 38 open points are in its own section 12.
- A draft of the stage 3 report: `review/stage-3-report.md`.

- Step 7, the third document: the stage 4 task list,
  `review/stage-4-tasks.md`, 59 tasks, committed as its writer left it and
  not yet checked. Its 19 open points are in its own section "Open points".

**The handover happened on 2026-11-25.** The old session on Fable stopped
and writes nothing more to this checkout. A new session on Opus 5.5 at
extra-high effort runs the plan from here, and is the one writer. Its helper
agents run on Opus 5.5 at medium effort (ground rule "Models").

- The check of the three step 7 documents: four read-only agents compared
  them with the decision document (`review/stage-3/check-spec-api.md`,
  `check-spec-rules.md`, `check-records.md`, `check-tasks.md`): 65
  findings and 13 points the decision document left unclear.
- **Every open point is settled**, in the decision document at `944a2f7`:
  its section "Settled when the step 7 documents were checked" indexes them
  (the nineteen error codes, the floor guard, the production-bundle test,
  the benchmark rows before the redundant checks go, and the rest).
- Three helper agents applied the findings and the settled points to the
  spec, the records and the task list, each on its own branch in a
  throwaway worktree. Each diff was read against the decision document and
  brought in as one commit: `737512e` (spec), `da08e4b` (records),
  `b89f479` (task list).
- The stage 3 report is final: `review/stage-3-report.md`, at `b080def`.

## Where stage 4 stands

Updated 2026-12-08. Stage 4 follows `review/stage-4-tasks.md`, one task per
commit. Its working results are in `review/stage-4/`.

**Done:**

- T-01 at `a46cd96`: the per-commit floor guard and its 34 tests
  (`packages/classy-store/tests/floor/`), the ceilings in `budgets.json`,
  `checkSizes()` in the size script and its 7 tests, the new floor of
  `CONSTRAINTS.md`, and its lines in record 0004. (Its commit message says 9
  and 32 tests; the counts are 7 and 34.)
- T-02 at `ae990df`, with a type fix at `09ba1f2`: the floor rule for a
  development-only check, the production-bundle check in `bun run size` with
  `tests/size/developmentOnly.json`, and `productionBundle.test.ts`.
  `ae990df` was pushed with a type error, because the command that ran the
  checks did not stop on it; CI fails on that commit and passes from
  `09ba1f2`.
- Checkpoint 1: every check passes on the head, and the starting core
  timings are in `review/stage-4/` (`README.md` has the ratios).

- `bd50ec4`: a fix to T-01. On a pull request CI checks out a merge of the
  head into `main`, and the per-commit guard failed on that merge commit. The
  guard takes `--head <ref>` now, and `ci.yml` passes the pull request's head.
- T-03 at `dc2f144`: today's six messages carry their codes, built by
  `codedMessage()` in the core, and `website/content/docs/ERRORS.md` lists
  them. The main entry is 12 bytes larger (3,673), under its budget.
- Every change that alters behaviour adds its line to the 1.0 changeset,
  `.changeset/stable-one.md`, in its own commit (decision 34 asks for the
  changelog entry); T-03's line is added after it.

- `5c25a04`: a fix to T-03. The browser suite still matched the old Solid
  message, and CI failed on it in all three browsers. Before a commit that
  changes a message, search `tests/` as well as `src/`; before a commit to
  library source, run the browser suite in Chromium (WebKit and Firefox are
  not installed on this machine; CI runs them).
- T-04 at `0b6b4b3`: the ten dead lines of `core.ts`, `ownership.ts` and
  `snapshot.ts`. The main entry is 3,641 bytes. The list of equivalent
  mutants is 69 entries now; `CONSTRAINTS.md` still says 78 under "Measured,
  not enforced", and T-59 records the final count.

- T-05 at `319a478`: the dead and redundant blocks of `persist.ts`: one
  `cancelPendingSave()` for the five copies, the unreachable disposed check
  in `writeToStorage()` (a new test pins `save()`'s), two redundant guards.
  `if (onError)` and `if (prop.transform)` stay, with reasons in the commit.
  `./utils` adds 2,673 bytes. The list of equivalent mutants is 58 entries.

- T-06 at `3f5f07d`: the redundant checks of `equality.ts` and `history.ts`
  go. The object guard of `indexOfMember` stays, measured: without it the
  new row `collection.has.primitive` is 5.6 times slower on Bun and 5% on
  Node. The list of equivalent mutants is 51 entries.

- T-07 at `06ceaa8`: the two snapshot-cache traps that proxy-compare
  cannot reach are gone, with the one test that reached them through the
  cache. Its commit carries the first `Test-change:` line, and the guard
  accepts it. The React compatibility suite (four versions) and the Compiler
  suite pass.

- Checkpoint 2 passes; `review/stage-4/README.md` has its figures.

- `54ec834`: the checkpoint 2 timings were committed in a layout that lint
  refuses, and are formatted now. Never pipe a check into `tail` inside a
  chain: it hid that failure; give each check its own exit code.
- T-08 at `bdaa479`: the walk to a detached parent is gone, and the read
  that never returned now returns. The traps call a small
  `resumeIfDetached()`: calling the larger `resume()` from them made a read
  on Node 9% slower, because V8 could not inline it. The main entry is
  3,606 bytes.
- A known flake: under the mutation run's eight workers, the persist test
  "clear during storage restore wins until a later local write
  (editAfterClear=false)" can take seconds and fail, which marks a mutant
  killed and its entry stale. Run the file again before you remove an
  entry.

- T-09 at `6052255`: getters are decided from a table per prototype. A
  field read is 11.8 ns on Bun (was 32.4) and 34.9 on Node (was 46.8). The
  main entry is 3,768 bytes and its budget 3,844, with the line in record
  0004. That flaky persist test struck twice more in this task's mutation
  runs; fixing it is the next commit.

- `b5146a2`: the flaky persist test now waits for the write itself. The
  failure did not reproduce in sixteen parallel full runs, so if a mutation
  run still marks an equivalent mutant killed by that test, run the file
  again before you remove its entry.

- T-10 at `ae8ffec`: a delete that removes nothing is no change. The main
  entry is 3,776 bytes, budget 3,852. (Its message says 1,409 tests; the
  run had 1,405.)

- T-11 at `684cedf`: a definition through the store is a write. The main
  entry is 3,847 bytes (71 over the 3,776 before, against an estimate of
  49), budget 3,924. Running total against decision 4: the main entry has
  grown 186 bytes for decisions 2, 3, 8, 12, 20 and the codes, against 172
  estimated for the same set; the ceiling is 5,575.

- The work resumed on 2026-12-07 after a pause; the head passed every check
  and CI was green before T-12.
- T-12 at `1c88bcc`: raw values on write, and a child kept through a
  freeze. The main entry is 3,972 bytes (125 over the 3,847 before, against
  an estimate of 104), budget 4,052. Against decision 4's estimates the main
  entry now runs 23 bytes over for the decisions done so far.
- Playwright's Chromium is no longer installed on this machine, so the
  browser suite cannot run locally until it is downloaded again
  (`bunx playwright install chromium`, in `packages/classy-store`); CI runs
  it on every push.
- **Decided by the owner on 2026-12-08: 1.0 ships the Solid adapter.** Their
  answer to "Should 1.0 ship the Solid adapter?" was "Keep Solid". They had
  raised the question with the old session on 2026-11-25 without deciding
  it. Step 10 keeps Solid and builds T-53 as planned; nothing is open for
  the owner before step 10.

- T-13 at `2a0e127`: the rows `own.method` and `own.fn.read`, with T-14's
  baselines in its message (Bun 132 and 18.0 ns, Node 218 and 32.9).
- T-14 at `6ccbe33`: the rule for functions. A helper agent built it in a
  throwaway worktree from `review/stage-4/briefs/t14.md`. The review kept
  its work and changed two things: `accessorHolder()` tells an own key by
  what it returns (the helper's module variable cost every field read on
  Bun about 0.5 ns), and a method is bound to its node's proxy, not to the
  receiver of its first read. Decision 1 changed in one place, recorded in
  the decision, the spec and the task: the short path asks whether the raw
  object is frozen, not whether it is extensible, because with the
  extensible test `own.fn.read` missed its limit on Node. The two differ
  only behind the store, which is unspecified. The main entry is 4,161
  bytes (189 over the 3,972 before, against an estimate of 228), budget
  4,245; against decision 4's estimates it now runs 16 bytes under for the
  decisions done so far.
- How T-14's timing conditions were judged: against the commit before, run
  in the same session in three alternating rounds. On T-13's recorded Node
  figure for `own.method` (218) the change reads +11%, but the commit
  before itself read 227 to 234 that day; against it the change is +4%. A
  later task with a fixed limit is judged the same way, and its message
  gives both figures.
- The 1.0 changeset had no lines for T-08 to T-12. They are added with
  T-14's line in the commit after it.

- T-15 at `f1799c9`: a list's `includes`, `indexOf` and `lastIndexOf` find
  an object in the store by any of its forms, and a snapshot kept as a value
  by itself. The main entry is 4,354 bytes (193 over the 4,161 before,
  against an estimate of 168), budget 4,442; against decision 4's estimates
  it now runs 9 bytes over for the decisions done so far. Its timing was
  not taken: the Spotlight indexer held the load average between 19 and 85,
  and runs varied fivefold. T-16's timing run compares T-14, T-15 and T-16.
- The guard refuses a `biome-ignore` comment in a test too; build the case
  without it (T-15's hole is made with `delete`).
- `54199e7`: the collector test that failed once in CI at `c00adcc` runs
  its scenario again with fresh objects, up to three times, before it
  fails. A leak still fails it.

- T-16 at `6d7d46a`: a plain object from another realm is state, built
  without the cache per prototype. The main entry is 4,419 bytes (65 over
  the 4,354 before, against an estimate of 81), budget 4,508; against
  decision 4's estimates it now runs 7 bytes under for the decisions done
  so far. Its timing was not taken: other work held the machine at 95% CPU.
- The timings owed by T-15 and T-16 were taken in alternating rounds
  against T-14 and T-15, on a machine still at a load average of 10 to 20
  from other work. Every median of T-16 is inside T-15's spread on both
  engines. On Bun `create.rows` read 7 and 11% above T-15 in two runs;
  T-16 had made `isPlainObject()` larger, which can stop an engine
  inlining it, and `18c55bc` moves the new check into a function of its
  own (+2 bytes, budget 4,510). After it the gap was 4.6%, inside the
  noise of that machine.
- `a0d2f6c`: checkpoint 3's mutation run found a check in `ownership.ts`
  with no test, because the runs since T-08 had covered `core.ts` only. A
  task that changes `core.ts` runs mutation on `ownership.ts` too from now
  on.
- Checkpoint 3 passes at `18c55bc`: `review/stage-4/README.md` has its
  figures. The browser suite runs in CI only.

- Step 4 is built by helper agents in throwaway worktrees, from the brief
  `review/stage-4/briefs/step4.md`, in batches that follow the chain of
  tasks: T-17 and T-18 (branch `stage4/t17-t18`, started), then T-19 alone,
  then T-20 to T-23, then T-24. Each batch reaches this branch only after
  the orchestrating agent has read its diff against decision 10 and run
  every check and timing itself, one commit per task.

- T-17 at `2ab4c6e`: the getter tests that guard the rewrite, all green on
  T-16, with a differential fuzz for getters outside the store.
- T-18 at `fe3a68b`: the snapshot layer keeps the memo map nested getters
  fill, and a snapshot getter cycle throws `getter-cycle`. The main entry is
  4,491 bytes (70 over, against an estimate of about 70), budget 4,581.
  Mutation over `snapshot.ts`, `core.ts` and `ownership.ts`: none
  unexplained. Four survivors on older code of `snapshot.ts` (a check that
  spares a lookup per primitive element) got "Performance only" entries:
  `snapshot.ts` had not been in a mutation run since checkpoint 2.
- Stopped for the night on 2026-12-07 at the owner's request, and resumed
  on 2026-12-08 when the owner said "resume".
- T-19 at `d47b3b0`: one kind of getter dependency, `{prop, value,
  version}`, with a stamp per cache entry. The helper's work (`3e07d5e`)
  was kept after review; the review added the stamp to the flowchart in
  `ARCHITECTURE.md`, the changeset line, and a test that kills the mutant
  `versionOf` -1 -> +1, which the helper had filed as the same behaviour
  (an outer getter would run again when a field it read becomes a getter
  that gives the same value). A write made straight to the raw object is
  not seen at the same version; spec item 20 and the unspecified list
  already say so. Four alternating rounds against `fe3a68b`: a cached
  getter read 25% faster on Bun and 27% on Node, a recompute 11% and 9%
  slower (the `seen` Set; decision 10 accepted 6 to 9%), the 1,000-row
  recompute the same on Bun and up to 3.4% on Node, field reads and writes
  the same. A variant that checks the node before `recordData` builds its
  arguments was timed and not kept (Node -2%, Bun +3.6% on the rows). The
  main entry is 4,541 bytes (+50, against an estimate of about 100),
  budget 4,632. Mutation: none unexplained on `core.ts` or `ownership.ts`.
- T-20 to T-23 at `8dde80b`, `ff0eab3`, `f11c4a7` and `32c49ec`, built by
  one helper and brought in unchanged, each with its budget line, its
  changeset line and a review note. T-20: a getter that reads a getter
  which threw records it, on both layers. T-21: a getter that writes its
  own object throws `getter-write` on the live store, at the top of each
  write trap, so a write that changes nothing throws too. T-22: the same
  on a snapshot, in code that is not strict as well. T-23: while a
  snapshot getter runs, its live node has a frame on the tracker stack,
  so a write that reaches it by another path throws. Spec row 1587 (the
  unspecified table) now names the tests that let a getter write a child
  or a nested getter write the root. The main entry is 4,686 bytes
  (+145 for the four, against estimates of 146), budget 4,780. The batch
  timed against `d47b3b0` in three alternating rounds: every row inside
  the spread on both engines. Mutation on `core.ts`, `ownership.ts` and
  `snapshot.ts` at `32c49ec`: none unexplained. The persist test
  "automatic debounced writes report rejection and recover on the next
  edit" failed once under the runner's load and marked an entry stale;
  applied by hand the mutant passed the suite three times, so the entry
  stays. That test is timing-bound and may do it again.
- T-24 at `9da54c9`: the `has` and `ownKeys` traps (decision 7), in
  decision 10's one shape of dependency. `key in this` is recorded as a
  read of the key; listing the keys records a reserved key whose value is
  a per-node key counter, which the write traps move where they already
  know a key came or went. Own-property checks inside a getter stay
  untracked, and the docs say to use `in`. The helper's work was kept; the
  review added a test and removed two entries of the equivalent list that
  were wrong before this task: a definition of `length` on an object that
  is not an array would have detached a child at a higher index. The main
  entry is 4,785 bytes (+99), budget 4,881. Three alternating rounds
  against `32c49ec`: every range overlaps the commit before on both
  engines; creating a store reads a few percent slower by median (the two
  traps each node's handler carries). Mutation on `core.ts`,
  `ownership.ts` and `snapshot.ts` at `9da54c9`: 1,195 mutants, none
  unexplained, no stale entry. The browser suite passes in Chromium (54
  tests): Playwright's Chromium 1255 is installed on this machine again.
- Step 5 is built by helper agents from the brief
  `review/stage-4/briefs/step5.md`: T-25 alone (branch `stage4/t25`), and
  T-27 at the same time (branch `stage4/t27`), because it touches only
  the collections and the types. Both start from `9da54c9`. T-26 follows
  T-25. They land in the order of the task list: T-25, T-26, T-27.

- Checkpoint 4 passes at `9da54c9`: `review/stage-4/README.md` has its
  figures. It ran while the step 5 helpers loaded the machine (load average
  up to 60), so its Node spreads are wide; every median is inside its
  limit.
- T-25 at `262336c`: a snapshot carries class getters on one derived
  prototype per class (decision 43). The helper's work was kept; the
  review added a test and a row of the spec's unspecified table for an
  assignment to a snapshot, which now reaches a class setter on the
  prototype. The snapshot getter's tracker records `key in this` and the
  key list too, so a getter memoized across snapshots stays correct. The
  main entry is 5,039 bytes (+254, against the spike's 239), budget 5,140.
  Three alternating rounds against `9da54c9`: the first snapshot 14%
  faster on Bun and 10% on Node, the rest the same.
- `a7c254c`: the ceilings of `./svelte` (200 to 225) and `./react/server`
  (175 to 200) get room for drift, in a commit of their own with the
  reason in record 0004. What an entry adds is measured with the main
  entry in one bundle, so it moves when the main entry grows: at T-25 the
  minified code `./svelte` adds stayed 413 bytes while its gzipped share
  went from 187 to 200, its ceiling.
- T-26 at `c8977a6`: a snapshot keeps a cycle (decision 44). Kept as built;
  the helper moved the version check ahead of the build, so a cached
  `snapshot()` allocates nothing: 66% faster on Bun and 47% on Node. A
  snapshot after a write read 6.6% slower on Bun in one quiet set of
  rounds and 4.6% faster in the next, with a probe that ruled out the map
  of unfinished snapshots, so it is noise. The React benchmark in two
  alternating runs against T-25: -0.9% over all cases. The main entry is
  5,062 bytes (+23), budget 5,164; `./utils` 2,715, budget 2,770.
- T-27 at `9e3e728`: a tuple stays a tuple in `Snapshot<T>`, collection
  snapshots have their own types without mutators, and a mutator on a
  frozen collection throws `frozen-collection` (decision 45). Kept as
  built, built in parallel with T-25 from `9da54c9`. `./collections` adds
  755 bytes (+48), budget 771.
- Step 6 has started: the brief `review/stage-4/briefs/step6.md`, and
  T-28's helper built the queue whose first round reads the owners
  (`34ad33d` on `stage4/t28`, from T-26) with the plain queue as a patch.
  Decision 13 chooses between them by a timing on a quiet machine, which
  the orchestrating agent takes itself against T-27.

- T-28's form, chosen by timing on a quiet machine against T-27: the
  variant as first built kept a synchronous write 4% slower on Bun and 8%
  on Node, and the plain queue 56% and 12%. The helper then gave the
  first round a loop of its own and spared an empty round after a method
  nobody hears: the synchronous write is the same as before on Bun (135
  against 136 ns) and 1.8% slower on Node with overlapping ranges over
  eight rounds, and direct and batched writes are 20 to 27% faster. So
  the variant is kept, as decision 13 asks; the plain queue is not taken.
- `cba706e`: the collector tests of `core.noWeakRefMemory.test.ts` retry
  with fresh objects. One failed under load in an unchanged sandbox and
  stopped checkpoint 5's first mutation run.
- Checkpoint 5 passes at `cba706e`: `review/stage-4/README.md` has its
  figures. T-29 to T-31 are being built by one helper on `stage4/t29`
  from T-28's squashed commit.

- T-28 at `b8c12b6`: one delivery queue with a bound (decision 13), the
  helper's three commits squashed into one. The review added a test: a
  loop that starts when a transaction closes counts 100 rounds too. The
  main entry is 5,200 bytes (+138), budget 5,304.
- T-29 to T-31 at `3edf572`, `1b8532b` and `8f7c9aa`: a subscriber's
  error and rejection are reported and the report is guarded (decision
  14), a setter is a transaction (decision 15), and `batch()` refuses a
  promise by its type and an `async` function when it runs (decision 16).
  Kept as built; the review rewrote one type assertion that the floor
  guard did not count. Timed together against T-28: every row within 1.4%
  on both engines. The main entry is 5,276 bytes, budget 5,382.
- Checkpoint 6 passes at `8f7c9aa`, with every framework suite:
  `review/stage-4/README.md` has its figures. The write ratio fell to 1.82
  on Bun and 0.951 on Node.
- Steps 7 and 8 were built by four helpers in their own worktrees, under
  the briefs `review/stage-4/briefs/step7.md` and `step8.md`, and landed in
  task order, each commit with its budget line and a review note:
  - T-32 and T-33 at `8c843ed` and `2349444`: one membership rule for the
    collections, and an index for `has()` and `get()` on a snapshot.
    `./collections` adds 885 bytes, budget 903, ceiling 950.
  - T-34 to T-40 at `690ae20` to `a254c1a`, and `d23b44b`, which kills
    what their mutation run found: the `persist` rules of decisions 19 and
    21 to 25. The fixture line T-36 needs was moved into T-36, so every
    commit is green on its own.
  - T-41 to T-44 at `57444d3` to `70c37a5`: `devtools` named after the
    method through a hook in the core, an exact jump through one restore
    shared with `withHistory`, `enabled` by `NODE_ENV`, and the root
    store's getter values. The hook costs nothing measurable.
  - `ac5ab1f`: the docs site's preferences demo gives up an invalid stored
    record from `onError`, as the persist tutorial says; since T-35 the
    record is kept, and the Docs workflow failed on it at `d23b44b`.
  - T-45 to T-48 at `894ca35` to `33985ca`: the restore in place, the
    same-tick undo, function fields by reference, and `subscribeKey`
    without a snapshot of the whole store. `./utils` adds 3,997 bytes,
    budget 4,077, ceiling 4,350.
- `bun run docs:test` was not reliable on this machine while it served the
  export with Python's `http.server`, which drops connections under load.
  Since `686a571` it serves the export with a small Node server
  (`website/tests/server/staticServer.ts`) and passes 38 of 38. Before
  pushing a change to a demo, run `bun run docs:build` and then `docs:test`.
- Steps 9, 10 and 12 are being built by three helpers at once from
  `33985ca`, under the briefs `step9.md`, `step10.md` and `step12.md`:
  T-49 and T-50 (the base class, `stage4/t49`), T-51 to T-54 (the
  adapters, `stage4/t51`) and T-57 and T-58 (the repository,
  `stage4/t57`). Step 11 (T-55 and T-56) changes the core and follows
  step 9.

- Checkpoints 7 and 8 pass at `33985ca`, taken together:
  `review/stage-4/README.md` has their figures.
- T-57 and T-58 at `fed7f87` and `07698ac`, landed ahead of steps 9 to 11
  because they touch only the workflows and `CONTRIBUTING.md`: `bun audit`
  reports in CI, and every action is pinned to the commit its tag names
  (each checked here, and each major tag points at the same commit today),
  with a Dependabot file that keeps the pins current.

- Steps 9 and 10 landed in task order, each commit with its budget line
  and a review note:
  - T-49 and T-50 at `5cb0f18` and `893387f`: the base class
    `ClassyStore`, exported from the main entry, and the benchmark and
    test rows that need it. The main entry is 5,306 bytes, budget 5,413.
  - T-51 to T-54 at `4a29c1e` to `ad18b3f`: the Vue, Angular and Solid
    adapters build the snapshot at the read; Vue subscribes to nothing on
    the server and returns a read-only ref; Angular updates in
    `untracked()`, takes an injector and checks its context itself; the
    active flags of three adapters go. 1.0 ships the Solid adapter.
- Step 11 at `9aabe3a` and `258e69f`: T-55 adds the row `snapshot.task`,
  one cached snapshot per task; T-56 adds the development-only
  `[lost-write]` report. The check met decision 36's condition on both
  engines (`snapshot.task` 345 ns against `snapshot.afterWrite` 129,525 on
  Bun, 661 against 54,596 on Node), so it ships; record 0036 has the
  figures. The main entry is 5,321 bytes, budget 5,428. Measure such a
  change by calling the runner on two saved builds: `bun run
  benchmark:core` rebuilds from the working tree first.

- Checkpoints 9 to 12 pass at `258e69f`, taken together:
  `review/stage-4/README.md` has their figures. That is the last refactor
  commit.
- The reviews started from it: an independent review, the second
  comparison pass, and a second independent review for what the first left
  unread. Their reports and the decision on every finding are in
  `review/stage-4/` (`review-findings.md`). They found real defects:
  - R1, the lost-write guard read the environment on every cached snapshot
    in production (203 ns on Node, against 15): landed at `6618d72`.
  - R2 to R6, a JSON jump and a `persist` reload replaced a nested store by
    a plain copy, a storage event acted before `rehydrate()`, a nested
    `__proto__` key survived `IMPORT_STATE`, a failed first read was
    silent: landed at `690c8ec` to `e8b73e3`. `./utils` adds 4,180 bytes,
    budget 4,261, ceiling 4,350.
  - C6.1, every development-only check (`lost-write`, the default of
    `devtools()`) is off in a browser development build, because of the
    `typeof process` test. A spike chose the replacement, the inline read
    inside `try`/`catch`; its table is in `briefs/review-fix-c6.md`. Being
    built with C6.2, the pause button of the DevTools panel.
  - S1 to S7, four ways a getter result goes stale (an arrow helper in a
    `ClassyStore` getter is the worst), a definition that keeps a tracking
    proxy, a same-value write to a read-only property: being built.
  - Docs findings: landed at `ad1e451` and `bf0337e`.
- The scratch folder was cleared once during the reviews. Branches
  survived; uncommitted work in the helpers' worktrees did not. Helpers
  now commit as soon as a commit's checks pass.

- S1 to S7 at `35e2ecc` to `aa0bd79`, C6.1 and C6.2 at `6e50012` and
  `2d1e003`: every finding of the reviews is fixed or documented.
- T-59 at `5c23db3`: every budget at its final size plus 2%, the cost limits
  tightened, the baselines recorded again. The validation matrix passed on
  it, and `e6660a5` records the full mutation run.
- T-59 was first pushed as `8694867`, without the line in record 0004 its
  change to `CONSTRAINTS.md` needs, and the floor guard fails on it. The
  corrected commit is local; replacing the pushed one needs a force-push,
  which waits for the owner.
- `review/stage-4-report.md` is the report of the stage.

**Next:** once the force-push is settled and the pull request's CI has
passed on the final commit, stage 5.

The throwaway worktrees of the step 7 fixers are in the scratchpad, on the
branches `step7/fix-spec`, `step7/fix-records` and `step7/fix-tasks`, which
are local only. Run `git worktree prune` if `git worktree list` shows
folders that no longer exist.

## Starting point (read this if you are new to the work)

**The library.** `@codebelt/classy-store` is a class-based reactive store. You
write a plain TypeScript class, wrap it with `createClassyStore()`, and get a
proxy back. Writes go through the proxy; consumers read frozen snapshots with
structural sharing; class getters are memoized. Adapters exist for React, Vue,
Svelte, Solid 2 and Angular. `CLAUDE.md` has the layout, commands and key
technical facts. The core is about 730 lines: `src/core/core.ts`,
`src/core/ownership.ts` and `src/snapshot/snapshot.ts` under
`packages/classy-store/`.

**The owner's goal.** Before 1.0.0 is published, review the core against
comparable libraries, then refactor, clean up and simplify it. The owner is the
only user, so breaking changes and public API changes are welcome. There is no
deadline; the code should be as correct and clear as it can be made.

**State of the repository** (as of 2026-11-18):

- Branch `release/1.0`, pushed, with an open pull request:
  https://github.com/codeBelt/classy-store/pull/45. It is not merged and
  nothing is published; npm `latest` is 0.11.0.
- That branch already holds a full 1.0 preparation pass: transactions and
  `batch()`, subscription scope, per-field persist hydration, stricter
  `shallowEqual`, packaging checks, Solid 2, a rewritten docs site, and a
  `major` changeset in `.changeset/stable-one.md`.
- It also holds the tests produced by a coverage run and a mutation sweep
  (commits `b1d9ad7`, `5f15539`). The sweep's script, its mutation rules and
  its list of equivalent mutants were not committed. Stage 1 extends that
  work; read those commits first so nothing is repeated.
- Work continues on this branch unless the owner says otherwise. The pull
  request stays open and unmerged until stage 4 is done, because merging it
  starts the Changesets release flow.

**Findings already in hand** from a first comparison with Solid 2's store:

- Fixed in `f8a012f`: a frozen object held in a store was proxied, so reading a
  nested object under it threw. Frozen objects are now kept by reference.
- Open, performance: a field read through the proxy costs about 40 ns against
  under 1 ns raw, mostly from a property-descriptor lookup on every `get`.
  Solid caches that answer per prototype.
- Open, diagnostics: writes inside arrow-function methods bypass the proxy and
  notify no one, and writes after an `await` fall outside the transaction.
  Both are silent. Solid reports the equivalents with stable codes in its
  development build; we have no development/production split.
- Open, coverage of proxy traps: the store proxy defines `get`, `set`,
  `defineProperty` and `deleteProperty`. There is no `has` or `ownKeys`. The
  `defineProperty` trap came with `f8a012f` and handles freezing only.
  Reproduced on `7540662`: `Object.defineProperty(store, 'b', {value: 2, ...})`
  sets the live value, notifies no subscriber, and stays out of the snapshot
  until the next ordinary write.
- Open, complexity: the suspend and resume logic in `ownership.ts`, and the
  three kinds of getter dependency (value, version, computed) in `core.ts`,
  are the hardest parts to reason about.

**How to work through this plan.** Do the stages in order. Each stage ends
with a report, which is saved (see "Where the work is written down"), and the
Status table above is updated. Stage 3 is the decision point: every proposed
change gets a written decision there before stage 4 implements anything.
Until 2026-11-19 each stage waited for the owner's go-ahead and the owner
approved each stage 3 change. The owner has since handed those decisions to
the agent running the plan: see the first ground rule. When the Status table
says the work is paused, do nothing until the owner says to start again.

**Commands** (from the repo root; see `CLAUDE.md` for the rest):

```bash
bun install --frozen-lockfile
bun run lint
bun run test
bun run build
bun run typecheck
bun run check:package
bun run test:browser
```

The validation matrix. Each command builds the library first, and the first
two accept React versions as arguments. CI runs all of it on every push to
the pull request (`ci.yml`, `react-compatibility.yml`, `react-next.yml`),
with the benchmark and memory suites at smoke size:

```bash
bun run test:react:compatibility       # React 18.0.0, 18.3.1, 19.0.0, 19.3.1
bun run test:react:compiler            # the same with the React Compiler
bun run test:react:next                # packed Next.js app, Compiler off and on
bun run test:frameworks:compatibility  # packed Vue and Svelte, minimum versions
bun run test:angular:compatibility     # packed Angular 22.0.0 and 22.2.3
bun run test:react:memory              # React memory retention
bun run benchmark:react                # React commit budgets at scale
```

CI also builds two examples after `bun run build`:

```bash
bun run --filter classy-store-solid-example build
bun run --filter classy-store-angular-example build
```

CI's docs job builds the site and runs its browser tests. Stage 1's matrix run
left the second command out, and CI then found a timing bug in a demo:

```bash
bun run docs:build
bun run docs:test
```

The stage 1 tooling. Each has a guide beside it under
`packages/classy-store/tests/` (`mutation`, `size`, `benchmark`):

```bash
bun run test:mutation        # mutation run; add file paths to limit it
bun run size                 # bundle size per entry point, against its budget
bun run benchmark:core       # per-operation timings on Bun (JavaScriptCore)
bun run benchmark:core:node  # the same on Node (V8)
```

Helper agents get their worktrees under `.claude/worktrees/`, inside the
repository. Each holds its own `biome.json`, which would make `bun run lint`
fail in the main checkout, so `.gitignore` lists that folder.

## Ground rules (every agent)

- The agent running the plan makes the decisions, and does not wait for the
  owner's approval or go-ahead. Two things stay the owner's alone: merging
  into `main` and releasing. The owner said on 2026-11-19: "The only
  limitation you have is not to merge into main. You can make all the
  decisions in the world. You're the expert. Do not merge into main or
  release. Those are the two things that you cannot do. Everything else you
  can do. You are the one making the decisions from the research and building
  this library." Every decision is still written down with its reasons, so
  the owner can read why.
- No deadline. Correctness and clarity win over speed.
- Breaking changes and public API changes are allowed. The library has one user.
- Fixed: state is a plain class wrapped in a proxy, consumers read immutable
  snapshots with structural sharing, and one core serves React, Vue, Svelte,
  Solid and Angular. Everything built on that is open to change.
- The owner alone decides when anything is merged into `main` and when to
  release. No agent merges the pull request, merges the Changesets release
  pull request, enables auto-merge, publishes to npm, creates a tag or a
  GitHub release, or runs the release workflow. Finishing a stage, passing
  checks or an earlier approval is not permission; only the owner's explicit
  instruction for that specific action is.
- Do not ask the owner to merge into `main` or to release, and do not suggest
  it is time. Report the state of the work and stop; the owner will say when.
- Committing and pushing to the branch need no further approval. The owner
  said on 2026-11-18: "From now on, you can commit and push anytime you want."
- Merging into any branch other than `main` needs no further approval, for
  example a helper agent's branch into `release/1.0`. The owner said on
  2026-11-19: "You can always merge, just not into main branch." Merging into
  `main` and releasing are unchanged: the first two rules still hold.
- Read the repo's agent instructions first (`AGENTS.md` if present, otherwise
  `CLAUDE.md`). Typecheck with `bun run typecheck`, never `bunx tsc`.
- Use the skills listed for your stage. Load each one before the work it
  covers, not after.
- One writer at a time in this checkout. Read-only agents may run in parallel.
- Read-only means this checkout is not changed. An agent that has to write
  something in order to run it (a test ported to another library, code deleted
  to see what fails, a spike) does that in a scratch folder or a throwaway Git
  worktree, installs nothing here and leaves `bun.lock` alone. The one file a
  read-only agent may create here is its own report under `review/`; the
  agent running the stage commits it.
- **Models, from 2026-11-25.** The session that runs the plan is on Opus
  5.5 at extra-high effort. Every helper agent runs on Opus 5.5 at medium
  effort: pass `model: "opus"` and `effort: "medium"` on every agent call.
  The owner asked for it on 2026-11-25: "Are you able to move all the work
  off this main thread that's using Fable 5.2 to a new session that uses
  Opus 5.5 max, and then from there that session would orchestrate the
  sub-agents using Opus 5.5. medium", and then "change the main session from
  Opus 5.5 Max to Opus 5.5 Extra". Until then the main thread ran on Fable,
  and from 2026-11-24 the helpers on Opus. This replaces the split in "Agent
  models" below, which is kept for the record.
  `.claude/settings.local.json` sets `CLAUDE_CODE_SUBAGENT_MODEL=opus`; it is
  not committed.
- `CONSTRAINTS.md` is the quality bar from the end of stage 1. No agent lowers
  a number in it or weakens a check to make something pass. A number moves
  only through a stage 3 decision with a decision record under
  `docs/decisions/` that states the new value and the reason.
- Report what was verified and what was not. A claim needs a test, a
  reproduction or a measurement behind it.

## Where the work is written down

| What                                                                                                                | Where                                 | Kept after the work |
| ------------------------------------------------------------------------------------------------------------------- | ------------------------------------- | ------------------- |
| This plan                                                                                                           | `REVIEW_PLAN.md`                      | No                  |
| Stage reports                                                                                                       | `review/stage-1-report.md`, and so on | No                  |
| Library, adapter and security reports                                                                               | `review/stage-2/<name>.md`            | No                  |
| Decision document                                                                                                   | `review/stage-3-decisions.md`         | No                  |
| 1.0 public API spec                                                                                                 | `review/spec.md`                      | No                  |
| Decision records                                                                                                    | `docs/decisions/`                     | Yes                 |
| Quality bar                                                                                                         | `CONSTRAINTS.md`                      | Yes                 |
| Mutation runner, bundle-size script and core benchmark, with their saved results and the list of equivalent mutants | `packages/classy-store/tests/`        | Yes                 |

- `review/` is committed with the stage that wrote it, so a later agent with a
  fresh context or its own worktree can read it.
- Stage 3 working reports are in `review/stage-3/`, and the briefs its
  helper agents were given are in `review/stage-3/briefs/`. A brief is
  started with a prompt that names `COMMON.md` and one other file, and gives
  the real paths for the two placeholders below.
- No absolute path of this machine goes into a committed file: the branch is
  public and such a path carries the local account name. Reports write
  `<repo>` for the repository root and `<scratch>` for the agent scratchpad.
  Run `node scripts/scrub-paths.mjs <file>...` on a report before committing
  it. The reports up to 2026-11-19 were committed with real paths and
  scrubbed afterwards, so those paths are still in this branch's history.
- Only one document describes the public API when the work is done. The spec
  is the working contract for stage 4. By the end of stage 4,
  `website/content/docs/API_REFERENCE.md` says everything the spec says, and
  stage 5 deletes the spec with the rest of `review/` and this plan.

## Skills

| Skill                                                               | Stage | Used for                                                                                                                                                                                                                                                                   |
| ------------------------------------------------------------------- | ----- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `constraint-driven-development`                                     | 1     | Write the quality bar into `CONSTRAINTS.md`: coverage and mutation thresholds, bundle-size budget per entry point, strict types, lint rules, no skipped tests. Later stages may not lower it; a number moves only through an approved stage 3 decision (see Ground rules). |
| `test-driven-development`, `mattpocock-skills:tdd`                  | 1, 4  | Stage 1 tests pin existing behaviour. In stage 4 every change starts with a failing test.                                                                                                                                                                                  |
| `source-driven-development`                                         | 2, 4  | Read each library's actual source and official docs. Check every build-tool and framework API against its docs before relying on it.                                                                                                                                       |
| `mattpocock-skills:research`                                        | 2     | Structure each library report and cite the files read.                                                                                                                                                                                                                     |
| `api-and-interface-design`                                          | 2, 3  | Judge the public API: small stable exports, consistent names across the five adapters, defined error behaviour.                                                                                                                                                            |
| `mattpocock-skills:codebase-design`                                 | 3     | Decide module boundaries and seams for the core, so internals stay deep and hidden.                                                                                                                                                                                        |
| `doubt-driven-development`                                          | 3, 4  | A fresh-context adversarial review of each design decision and each risky commit.                                                                                                                                                                                          |
| `spec-driven-development`                                           | 3     | Write the 1.0 public API spec at `review/spec.md` from the approved decisions. The spec is what stage 4 implements.                                                                                                                                                        |
| `documentation-and-adrs`                                            | 3, 4  | One decision record per approved change under `docs/decisions/`, and the API docs kept in step with the code.                                                                                                                                                              |
| `planning-and-task-breakdown`                                       | 3     | Turn the approved decisions into ordered, verifiable tasks.                                                                                                                                                                                                                |
| `mattpocock-skills:prototype`                                       | 3     | Throwaway spikes for proposals whose feasibility, cost or benefit reading cannot settle.                                                                                                                                                                                   |
| `incremental-implementation`                                        | 4     | Thin slices, each tested and committed before the next begins.                                                                                                                                                                                                             |
| `code-simplification`                                               | 4     | Internal simplification that leaves behaviour unchanged.                                                                                                                                                                                                                   |
| `performance-optimization`                                          | 4     | Measure against the stage 1 baselines before and after any performance change.                                                                                                                                                                                             |
| `debugging-and-error-recovery`, `mattpocock-skills:diagnosing-bugs` | all   | When a check fails or a bug appears: find the root cause, do not guess.                                                                                                                                                                                                    |
| `code-review-and-quality`                                           | 4     | The independent review after the last refactor commit.                                                                                                                                                                                                                     |
| `security-and-hardening`                                            | 2, 4  | Stage 2: a read-only audit of dependencies (is each runtime dependency needed), supply-chain risk, and `persist` and `devtools` handling untrusted stored data, so its findings reach the stage 3 decision. Stage 4: the approved fixes.                                   |
| `ci-cd-and-automation`                                              | 1, 4  | Stage 1: add the CI gates that `CONSTRAINTS.md` needs and CI lacks, so the bar holds while the code is refactored. Stage 4: keep the gates in step with approved changes.                                                                                                  |
| `git-workflow-and-versioning`                                       | 4, 5  | Atomic commits, semver, changeset and changelog, release tagging.                                                                                                                                                                                                          |
| `deprecation-and-migration`                                         | 5     | Write the post-1.0 policy for renaming or removing exports. Not needed before 1.0: there are no users to migrate.                                                                                                                                                          |
| `shipping-and-launch`                                               | 5     | The pre-publish checklist for 1.0.0.                                                                                                                                                                                                                                       |

Adapter work only:

- `codebelt-code-style`: the React adapter, the Next.js example and the docs
  site's React code.
- `codebelt-solidjs`: the Solid adapter and the Solid example.

Not for this work: `frontend-ui-engineering`, `frontend-design`, `dataviz`,
`browser-testing-with-devtools`, `next-best-practices`, `caveman`,
`article-writing`, `find-skills`, and the document-format skills.

## Agent models

**Replaced on 2026-11-25** by the ground rule on models: the session that
runs the plan is on Opus 5.5 at extra-high effort, and every helper agent on
Opus 5.5 at medium effort. What follows is how the models were assigned
before that, kept for the record. The session that runs the plan is still
the one writer in stage 4.

The main thread runs Fable, and it is the one writer in stage 4. A helper agent
runs on Fable, on Opus, or on Sonnet at high effort, and never on anything
lower: no Haiku, and no Sonnet below high effort.

| Setting                               | Use it for                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Fable, inherited from the main thread | Work that needs judgement about subtle code, or that feeds a design decision. Mutation triage in `core.ts`, `ownership.ts` and `snapshot.ts`. The stage 2 source reads (Valtio, MobX, Vue reactivity, Solid 2, Svelte 5, Preact Signals and the TC39 proposal, Immer), the adapter agent and the security agent. Stage 3 spikes and adversarial reviews. The independent review and the second comparison pass in stage 4. |
| Opus                                  | Work in between: it needs judgement but does not decide the design. Writing characterisation and type tests through the public API. Mutation triage in the utility files when a survivor is subtle. It may also stand in for Fable when usage is short, except on the three core files.                                                                                                                                    |
| Sonnet at high effort                 | Self-contained work whose result a tool checks, and reading that only summarises. Mutation triage in `persist.ts`, `history.ts`, `equality.ts` and `collections.ts`, where the mutation runner checks the result. The stage 2 reads marked "API read only" (Legend-State, Zustand and Jotai). Running suites and collecting their results.                                                                                 |

When it is unclear which applies, use the higher one.

Running them, as learned on 2026-11-18:

- At most four at once. Six Fable agents in parallel used a five-hour
  allowance in about an hour.
- Every brief tells the agent to commit as soon as a file is in a good state.
  After a session restart the agents could not be resumed, and what survived
  was what they had left in their worktrees.
- Each agent uses a scratch folder of its own. They share one scratchpad, and
  one agent overwrote another's files there.

## Stage 1: Safety net (one agent, tests and tooling, no library source changes)

Skills: `constraint-driven-development`, `test-driven-development`,
`mattpocock-skills:tdd`, `debugging-and-error-recovery`,
`ci-cd-and-automation`.

Goal: any behaviour change in a later stage shows up as a failing test.

1. Tooling first. None of it is in the repo, and the items below and stage 4
   depend on it. Put each tool under `packages/classy-store/tests/` beside the
   existing harnesses, give it a root `package.json` command, and add that
   command to "Commands" above.
   - A mutation runner. The earlier sweep (655 single-line mutants: 595
     killed, 59 judged equivalent, 1 caught only by the Solid browser suite)
     left its tests on the branch but not its script, its mutation rules or
     its list of equivalents. The runner must be repeatable: fixed rules, a
     seed, a way to limit it to named files, and a tracked list of equivalent
     mutants with a reason for each. Its rules must mutate every condition
     (negate it, force it true, force it false), because the mutation run
     stands in for branch coverage. The unit suite takes about 4 seconds, so
     655 mutants take about 45 minutes run one at a time.
   - A bundle-size script: minified and gzipped bytes for each entry point.
     No script measures this today, so the sizes in `CLAUDE.md` cannot be
     checked by a command.
   - A core benchmark: per-operation timings for read, write, snapshot and
     getter. The existing benchmark measures React commits in Chromium, not
     core operations.
2. Line and function coverage for `src/core`, `src/snapshot`,
   `src/collections`, `src/utils`, `src/frameworks`, from `bun test --coverage`.
   Bun 1.4.4 reports no branch coverage, in its table or in its lcov file, so
   branches are covered by the mutation run: a surviving mutant of a condition
   is an untested branch. Every uncovered line gets a test, or a line in the
   report saying why it cannot be reached.
3. Full mutation testing with that runner of `core.ts`, `ownership.ts`,
   `snapshot.ts`, `collections.ts`, `persist.ts`, `history.ts`, `equality.ts`.
   Each surviving mutant is either killed by a new test or added to the
   tracked list of equivalent mutants with a reason. The earlier sweep's 59
   equivalents were never written down, so expect to explain about that many
   again.
4. Characterisation tests for behaviour nobody has written down:
   - notification order across owners and across stores;
   - a listener that throws, subscribes or unsubscribes during delivery;
   - suspended subtrees: detach, mutate while detached, re-attach, shared
     children with several owners, garbage collection of dead owners;
   - getters: nested getters, getters reading children, cycles, getters on
     object literals and on subclasses, setters;
   - proxy invariants: frozen, sealed and non-extensible objects,
     non-configurable and non-writable properties, symbols, `__proto__` keys,
     sparse arrays, array `length` writes, `Object.defineProperty` on a store;
   - identity: the same raw object in two stores, a store inside a store,
     a proxy assigned into another store, cycles.
5. Pair every test of internal state with a test of public behaviour. Tests
   read internal state through `getInternal`, `getVersion`, `identityOf` and
   `unwrap`, which the public entry does not export. For each such assertion,
   add a test of the same fact through the public API (a notification, a
   snapshot, a getter result, or a dropped object being collected), or say in
   the report why nothing public can observe it. List these tests in the
   report; stage 4 may rewrite those and no others. Two groups stand out:
   - `core.ownership.test.ts` and `core.memory.test.ts` assert on
     `getInternal(x).parents`, `.childInternals` and `.reference`, the
     structures in `ownership.ts` that stage 3 may decide to reshape.
   - The adapter tests, `history.test.ts` and the Solid browser fixtures read
     the listener sets `syncListeners` and `batchedListeners`.
6. Extend the seeded differential fuzz test to getters, shared children,
   reactive collections, `batch()`, deletes and array methods. A plain-object
   model is the oracle.
7. Type tests for every public export and overload.
8. Save baselines: performance and memory suites at full size, bundle sizes
   per entry point, and per-operation timings (read, write, snapshot, getter).
   - Run the per-operation timings in both Bun (JavaScriptCore) and Node
     (V8). The 40 ns figure under "Findings already in hand" does not say
     which engine it came from.
   - Run each suite at least five times and record the spread. Stage 4 treats
     a difference inside that spread as noise and one outside it as a change.
   - Record the machine, the OS, and the Bun, Node and browser versions.
   - Save the results where Git tracks them, next to each harness. The
     existing harnesses write their JSON to `test-results/`, which is ignored.
9. Record the quality bar in `CONSTRAINTS.md` from the numbers measured above.
   - Write performance limits as ratios measured in one run (a store read
     against a raw property read, for example), not as absolute times, so
     they hold on another machine and in CI.
   - The rule on skipped tests is no unconditional `skip`, `todo` or `only`.
     The one skip in the package today is conditional and stays: clipboard
     permissions outside Chromium, in `tests/browser/updates.spec.ts`.
   - Record the type and lint suppressions that exist today as the ceiling.
10. Add the CI gates that `CONSTRAINTS.md` needs and CI lacks: coverage,
    bundle size, skipped or focused tests, and new suppressions. CI gates
    lint, types, tests, build and the packed-package checks already. The
    mutation run is too slow for every push and stays a local command.

Gate: all existing checks pass, the validation matrix included, so a later
failure can be traced to a later change; mutation survivors are zero or
explained; and the tooling, the baselines, `CONSTRAINTS.md` and the new CI
gates are committed. Report any bug found; do not fix it in this stage unless
the fix is one line and the owner agrees.

## Stage 2: Library comparison (one read-only agent per library, plus adapters and security, parallel)

Skills: `source-driven-development`, `mattpocock-skills:research`,
`api-and-interface-design`. The security agent adds `security-and-hardening`.

Each library agent reads source, not documentation, at the files listed, and
records the package version or commit it read. Each also ports five to ten of
our edge-case tests to the other library and records how it behaves. The ports
are written and run in a scratch folder with that library installed there,
and the ported code goes in the report. Each agent writes one file,
`review/stage-2/<name>.md`, and changes nothing else in this checkout.

| Library                                      | Files to read                                                                                                                                              | Focus                                                                                                                                                                                                                               |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Valtio                                       | `vanilla.ts`, `react.ts`, `vanilla/utils/*`, `proxy-compare`                                                                                               | Closest relative. Where are we more complicated for the same result? Version and snapshot caching, `ref()`, `proxyMap`/`proxySet`, `subscribeKey`, `devtools`, `useSnapshot` sync option.                                           |
| MobX                                         | `core/` (atom, derivation, computedvalue, action, reaction, transaction), `types/observableobject.ts`, `types/observablearray.ts`, `api/makeObservable.ts` | Getter memoization and dependency validation, transactions and `runInAction`, strict mode, `autoBind`, subclassing rules, how `this` and arrow functions are handled.                                                               |
| Vue reactivity                               | `reactive.ts`, `baseHandlers.ts`, `collectionHandlers.ts`, `arrayInstrumentations.ts`, `dep.ts`, `effect.ts`, `computed.ts`                                | The most thorough proxy handlers. `has`, `ownKeys`, `deleteProperty`, array method instrumentation, native Map/Set reactivity, `markRaw`, `toRaw`, `shallowReactive`, readonly proxies.                                             |
| Solid 2                                      | `@solidjs/signals` `store/store.ts`, `store/types.ts`, `store/reconcile.ts`, `store/utils.ts`, dev diagnostics                                             | Wrappability rules, per-prototype caching, `reconcile`, `snapshot` and `deep`, diagnostic codes and how the dev build is split from production. A first pass is summarised under "Findings already in hand"; go deeper than it did. |
| Svelte 5                                     | `svelte` `src/internal/client/proxy.js`, `src/reactivity/map.js`, `src/reactivity/set.js` (version 5.57.3 is installed in this repo)                       | The `$state` proxy: which values it wraps and which it leaves alone, class instances and class fields, and why `SvelteMap` and `SvelteSet` are separate classes that extend the native ones. Bears on API questions 5 and 6.        |
| Preact Signals and the TC39 Signals proposal | `signals-core/src/index.ts`, the proposal's polyfill                                                                                                       | Computed invalidation algorithm (push-pull, version checks), glitch freedom, cycle detection, batching. Compare only with our getter memoization.                                                                                   |
| Immer                                        | `core/proxy.ts`, `core/finalize.ts`, `utils/common.ts`                                                                                                     | Structural sharing, auto-freezing, handling of frozen and non-configurable input, class instances (`immerable`), Map/Set drafts.                                                                                                    |
| Legend-State                                 | `ObservableObject.ts`, `batching.ts`, persist plugins                                                                                                      | Persistence and sync design, batching. API read only.                                                                                                                                                                               |
| Zustand and Jotai                            | middleware (`persist`, `devtools`, `subscribeWithSelector`), public hooks                                                                                  | API read only: what React users expect from a store, persist and devtools options, SSR and hydration story.                                                                                                                         |

Report format, one entry per finding:

- **What they do**, with file and function.
- **What we do**, with `file:line`.
- **Difference in behaviour**, with a runnable reproduction where there is one.
- **Proposal**: adopt, adapt, or reject, and why.
- **Kind**: bug, simplification, performance, API design, diagnostics, docs.
- **Cost**: files touched, breaking or not, risk.

Every library agent also answers these API questions from its library's point
of view, and writes "no position" where the library has none (Immer has no
subscriptions, for example):

1. Should synchronous notification be the default for `subscribe()`?
2. Should writes outside a store method be allowed, warned about, or grouped
   automatically? Does `batch()` belong in the API?
3. Should snapshot getters stay enumerable own accessors?
4. Can arrow-function methods and `#private` fields be made to work, for
   example with a base class or a constructor that returns the proxy?
5. Should native `Map` and `Set` be reactive directly, replacing
   `reactiveMap` and `reactiveSet`?
6. Is opt-in (`PROXYABLE`) or opt-out (`markRaw`, `ref`, freezing) the better
   default for nested class instances?
7. Are the entry points, export names and adapter names consistent across the
   five frameworks?
8. What development-only diagnostics would catch our silent failure modes?

Two more read-only agents run alongside the library agents. They use the same
report format and write to the same folder:

- **Adapters.** Reads our five adapters, and each framework's official
  guidance for binding an external store: React (`useSyncExternalStore`,
  server snapshots, the React Compiler), Vue (refs and effect scopes), Svelte
  (the store contract the adapter targets, and what Svelte 5 offers for
  binding an external store to runes), Solid 2 and Angular (signals,
  `DestroyRef`). It also reads the public API of Pinia and NgRx SignalStore,
  because Zustand and Jotai show only what React users expect. It answers API
  question 7, and says for each adapter whether its name, return type and
  cleanup are what that framework's users would expect.
- **Security.** Audits the dependencies and the supply chain (`proxy-compare`
  is the only runtime dependency; publishing uses npm provenance), and how
  `persist` and `devtools` treat data they did not write: stored JSON with
  `__proto__` or `constructor` keys, version and migration input, cross-tab
  storage events, and DevTools messages that set state. Each finding is a
  proposal for stage 3, so it is decided with the rest.

## Stage 3: Design review (one agent: read and experiment, decide, then write)

1. Merge the stage 2 reports and remove duplicates.
2. Review our own code independently of other libraries: every function in
   `core.ts`, `ownership.ts` and `snapshot.ts` must have a stated reason to
   exist. Flag code that a test does not require (delete it in a throwaway
   worktree and see what fails), duplicated logic, and names that no longer
   match behaviour.
3. Spike what reading cannot settle. Where a proposal's feasibility, cost or
   benefit is uncertain, build a throwaway spike in a scratch worktree and
   measure it against the stage 1 baselines: which tests fail, bundle size,
   per-operation timings. Likely candidates: arrow-function methods through a
   base class or a constructor that returns the proxy, native `Map` and `Set`
   reactivity, per-prototype descriptor caching, `has` and `ownKeys` traps,
   and a development build. Spike code is never committed to the branch;
   stage 4 writes the approved change again, test first.
4. Produce one decision document, `review/stage-3-decisions.md`, grouped by:
   bugs, internal simplification, public API, diagnostics, performance. Each
   proposed change has options, a recommendation, the tests it affects, its
   cost, any number it would move in `CONSTRAINTS.md`, and one of two labels:
   - **Before 1.0**: it changes the public API or documented behaviour, so
     after 1.0 it would be a breaking change.
   - **Can follow 1.0**: it could ship in a 1.x release without breaking a
     consumer. Internal simplification, performance and diagnostics are
     usually this kind.
5. In the same document, list every behaviour that stage 1 pinned and the
   docs do not promise: notification order across owners, for example.
   Recommend for each either **guaranteed** (documented, and changing it is a
   breaking change) or **unspecified** (it may change in a minor release).
   Without this, the stage 1 tests make every incidental behaviour part of
   the 1.0 contract.
6. The agent running the stage decides each item and writes the decision and
   its reason into the document. Before the decisions stand, a fresh agent
   that took no part in the spikes reviews the document as an adversary and
   its objections are answered in writing. Nothing is implemented before
   that. The owner approved each item here until 2026-11-19 and has since
   handed the decisions over (first ground rule).
7. From the approved items, write the 1.0 public API spec at `review/spec.md`
   and one decision record per change under `docs/decisions/`, then an ordered
   task list for stage 4. The spec lists guaranteed and unspecified behaviour
   separately.

Skills: `api-and-interface-design`, `mattpocock-skills:codebase-design`,
`mattpocock-skills:prototype`, `doubt-driven-development`,
`spec-driven-development`, `documentation-and-adrs`,
`planning-and-task-breakdown`.

## Stage 4: Refactor (one writer, one change per commit)

Skills: `incremental-implementation`, `test-driven-development`,
`mattpocock-skills:tdd`, `code-simplification`, `performance-optimization`,
`source-driven-development`, `security-and-hardening`, `ci-cd-and-automation`,
`documentation-and-adrs`, `git-workflow-and-versioning`,
`code-review-and-quality`, `doubt-driven-development`.

- Order: bugs, then API removals, then internal simplification, then the
  remaining API changes, then diagnostics, then performance. Removals come
  before simplification so nothing is simplified and then deleted. The
  stage 3 task list may reorder where one change depends on another.
- Each commit: the change, its tests, updated docs and examples, all checks,
  the mutation run on touched files, and a comparison with the stage 1
  baselines. A regression in performance, memory or bundle size is reported
  with numbers, not absorbed; a difference inside the spread recorded in
  stage 1 is noise. If the approved decision moves a number in
  `CONSTRAINTS.md`, the same commit edits that file and names the decision.
- A test of public behaviour may be changed only when the behaviour change
  was approved in stage 3; the commit message names the decision.
- A test of internal state, from the list stage 1 made, may be rewritten or
  removed when the internals it reads change. The commit message names the
  public-behaviour test that covers the same fact.
- After the last refactor commit, in this order:
  1. An independent review by an agent that took no part in the refactor.
  2. A second library-comparison pass limited to the areas that changed.
  3. Their findings are decided like any stage 3 item, and written into the
     stage report. An approved fix is committed under the same rules as any
     other change.
  4. Last, on the final commit: the full validation matrix (browsers, React
     versions with and without the compiler, Node versions, Vue, Svelte,
     Angular, Next.js, packed-consumer checks). The stage report names the
     commit it passed on. Any later commit that changes code, tests or build
     configuration means running it again.

## Stage 5: Release

Skills: `shipping-and-launch`, `git-workflow-and-versioning`,
`deprecation-and-migration`.

- Write the pre-publish checklist and the post-1.0 deprecation policy.
- Check that `website/content/docs/API_REFERENCE.md` says everything the spec
  says, then delete `review/` and this plan in one commit. Decision records,
  `CONSTRAINTS.md` and the stage 1 tooling stay.
- There is no release candidate and no soak period.
- The agent's work ends with a report that the branch is ready and what was
  verified. The merge and the 1.0.0 release happen only when the owner
  decides, and the owner gives that instruction or does it themselves.
