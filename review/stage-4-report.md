# Stage 4 report: the refactor

Stage 4 of the pre-1.0 review of `@codebelt/classy-store`. It ran from
2026-11-25 to 2026-12-08 on `release/1.0`, with one pause at the owner's
request. It built the 46 decisions of stage 3 as the 59 tasks of
`review/stage-4-tasks.md`, one change per commit, test first, then had the
result reviewed by agents that took no part in it and fixed what they
found. This report says what was built, what the reviews found, what it
costs, and what stage 5 has to know.

## Summary

| Question                    | Answer                                                                                                                                                                                                                                                                       |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| What was built?             | All 59 tasks. T-56, the development-only `lost-write` check, met the condition of decision 36 and ships. 1.0 ships the Solid adapter                                                                                                                                         |
| How?                        | More than 130 commits after `c47b050`, 75 of them to library source. Each task commit carries a review note, its budget line and its changeset line. Helpers built in their own worktrees; the agent running the plan reviewed and landed every commit                       |
| Was it reviewed?            | Twice independently and once against other libraries, from `258e69f`. 27 findings, every one reproduced before it was decided: 9 defects, 7 gaps, 6 docs findings and 5 notes. Every defect and gap is fixed, or documented and pinned by a test where that was the decision |
| What does it cost in size?  | The main entry is 5,415 bytes gzipped, 48% more than the 3,661 of stage 1; stage 3 estimated 5,375. `./utils` adds 4,222 (estimate 4,216). Every entry is under its ceiling                                                                                                  |
| What does it cost in speed? | Every cost ratio fell, and the limits were tightened to fit. A field read is 2.7 times faster on Bun and a fifth faster on Node than at the start                                                                                                                            |
| Is it tested?               | 2,077 unit tests, 100% of lines and functions, 2,516 mutants with none unexplained, and every suite of the validation matrix on the final commit                                                                                                                             |
| What was not verified?      | The real Redux DevTools extension, a real second tab, WebKit and Firefox on this machine (CI runs them), and some bundlers. "What was not verified" below has the list                                                                                                       |
| What comes next?            | Stage 5: the pre-publish checklist, the deprecation policy, the check that the reference says everything the spec says, and the removal of `review/` and `REVIEW_PLAN.md`. No merge into `main` and no release: those stay the owner's                                       |

## What was built

The twelve steps of the task list, in order, each followed by a checkpoint
whose figures are in `review/stage-4/README.md`:

| Steps    | Tasks        | What                                                                                                                                                |
| -------- | ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1        | T-01 to T-03 | The floor guard per commit, the size ceilings, the production-bundle check, coded error messages                                                    |
| 2        | T-04 to T-07 | Dead and redundant code out of the core, `persist`, `equality` and `history`                                                                        |
| 3        | T-08 to T-13 | The core: a read that hung, getters decided per prototype, deletes and definitions as writes                                                        |
| 4        | T-14 to T-24 | The rule for functions (decision 1) and the getter memos of decision 10                                                                             |
| 5        | T-25 to T-27 | Snapshots: class getters on a derived prototype, cycles, the tuple and collection types                                                             |
| 6        | T-28 to T-31 | Delivery: one queue with a bound, errors caught and logged, setters as transactions, `batch()`                                                      |
| 7 and 8  | T-32 to T-48 | One membership rule for the collections; the `persist` rules; `devtools` named entries and exact jumps; the shared restore in place; `subscribeKey` |
| 9 and 10 | T-49 to T-54 | The base class `ClassyStore`; the Vue, Angular and Solid adapters build the snapshot at the read                                                    |
| 11       | T-55, T-56   | The benchmark row for a check once per task, and the `lost-write` report                                                                            |
| 12       | T-57, T-58   | `bun audit` in CI, every action pinned to a commit                                                                                                  |
| last     | T-59         | Every budget at its final size plus 2%, the cost limits tightened, the baselines recorded again                                                     |

The 1.0 changeset, `.changeset/stable-one.md`, has a line for every change a
user can see.

## What the reviews found

The plan asked for an independent review and a second comparison pass after
the last refactor commit, `258e69f`. The first reviewer read only part of
the library, so a second reviewer read the rest. Their reports, and the
decision on each finding with its reasons, are in `review/stage-4/`
(`independent-review.md`, `independent-review-2.md`, `comparison-pass.md`,
`review-findings.md`).

The ones that mattered most:

- **A cached snapshot was 14 times slower in production on Node** (R1). The
  `lost-write` guard read the environment on every cached snapshot when
  `NODE_ENV` was `production`: 203 ns against 15. Fixed: the store is marked
  before the environment is read, in every build.
- **No development-only code ran in a browser** (C6.1). The `typeof process`
  guard of decision 36 is false in a Vite, webpack, Bun or Angular build for
  the browser, so `devtools()` connected nothing by default and `lost-write`
  never ran, where the guide said both did. A spike bundled five forms with
  every installed bundler; the inline read inside `try`/`catch` is the one
  that runs in every development build, is dropped from every production
  bundle and never throws. The floor rule of `CONSTRAINTS.md` names it now.
- **A getter of a `ClassyStore` subclass that calls an arrow helper was
  frozen at its first value on every snapshot** (S1), so every adapter kept
  rendering it. Three more ways a getter result went stale (S2 to S4) were
  fixed with it.
- **A JSON jump and a `persist` reload replaced a nested store with a plain
  copy** (R2, R6), so its methods were gone. Both now restore into the live
  objects in place.
- Smaller defects: a storage event acting before `rehydrate()` (R3), a
  nested `__proto__` key surviving `IMPORT_STATE` (R4), a failed first read
  reported nowhere (R5), a definition keeping a React tracking proxy (S5), a
  same-value write accepted where the raw object refuses it (S6), the
  DevTools pause button ignored (C6.2).
- Docs: the type comments of `persist`'s `version` and `migrate` described
  Zustand's rule; the guides now say what `pause()` does to undo, that a
  getter does not compare its results, how generator steps are batched, and
  more.

What the reviews say about the process: the defects sat where two decisions
met (the guard of decision 36 and the bundlers; the restore of decision 30
and states from outside; the base class of decision 11 and the snapshot
memo of decision 10). Every task had passed its own tests, timings and
mutation run.

## Size

Gzipped bytes; the main entry by itself, every other entry by what it adds
to it. Each budget is the final size plus 2% (T-59).

| Entry            | Stage 1 | Final | Budget | Ceiling |
| ---------------- | ------: | ----: | -----: | ------: |
| `.`              |   3,661 | 5,415 |  5,524 |   5,575 |
| `./utils`        |   2,686 | 4,222 |  4,307 |   4,350 |
| `./collections`  |     727 |   876 |    894 |     950 |
| `./react`        |   1,662 | 1,657 |  1,691 |   1,750 |
| `./react/server` |     153 |   154 |    158 |     200 |
| `./vue`          |     280 |   335 |    342 |     400 |
| `./svelte`       |     182 |   170 |    174 |     225 |
| `./angular`      |     271 |   343 |    350 |     425 |
| `./solid`        |     312 |   310 |    317 |     375 |

The reviews' fixes added 94 bytes to the main entry (5,321 at `258e69f`) and 223 to what `./utils` adds (3,999 there), most of it the restore in place of R2 and R6.
`CLAUDE.md` still says "about 3.7 KB"; stage 5 updates it (about 5.3 KB, and
about 6.9 KB with the React hooks).

## Speed

The four cost ratios of `CONSTRAINTS.md`, the median of five runs, against a
Proxy that only forwards:

| Ratio           | Bun at the start | Bun final | Node at the start | Node final |
| --------------- | ---------------: | --------: | ----------------: | ---------: |
| read            |             14.3 |      5.80 |              2.04 |       1.55 |
| write           |              2.6 |      1.76 |              1.33 |      0.947 |
| cached getter   |             26.1 |      13.0 |              3.65 |       2.41 |
| cached snapshot |             7.28 |      3.75 |              1.36 |      0.810 |

Every limit could be tightened, and T-59 tightened each to the highest new
run times 1.2: on Bun 7.2, 2.2, 17 and 4.8; on Node 1.9, 1.2, 3.0 and 1.1.
The limits on Bun are now close to the noise of `proxy.read`, which moved
by up to a quarter between checkpoints; a run on a busy machine can cross
one, and the remedy is a quiet machine, not a higher limit.

## The final commit

The validation matrix ran on the commit of T-59: lint (4 warnings),
typecheck, coverage, the floor guard, `bun run size`, `check:package`, both
fuzz files at 600 seeds, the production-bundle tests, the browser suite in
Chromium, the React compatibility, Compiler, Next.js, memory and commit
suites, the packed Vue, Svelte and Angular suites, both example builds,
`docs:build` and `docs:test` (38 of 38), both core benchmarks with
`--check`, and the full mutation run. Every one passed. A first mutation run
marked one listed mutant of `ownership.ts` as killed; applied by hand, the
whole suite passes with it, and a second full run agreed.

T-59 was first pushed without the line in record 0004 that its change to
`CONSTRAINTS.md` needs, and the floor guard, which judges every commit,
fails on it. The corrected commit is on the local branch; replacing the
pushed one needs a force-push, which waits for the owner. The pull
request's CI has not yet run on the final commit.

## What was not verified

- The real Redux DevTools extension: every `devtools` test uses a fake one.
  Its pause button, the ids it sends back and `IMPORT_STATE` follow the
  extension's documented messages.
- A real second browser tab for `syncTabs`: events are dispatched.
- WebKit and Firefox: not installed here; CI runs the browser suite in
  both.
- The bundler claims of C6.1 for Rspack, Parcel, `next build --webpack` and
  `ng serve`: not installed or not run. The Vite dev server's output ran in
  a `node:vm` context, not a browser.
- A snapshot read for the first time long after a write, with a getter that
  reads the live store (S1), gives what the store holds then, not what it
  held when the snapshot was taken. The reference says so; no fix is
  possible without rebinding an arrow function.
- The reviewers' coverage: together they read every source file, but not
  every test file for tests that pin unspecified behaviour.

## What stage 5 has to know

- The final commit is the T-59 commit and the mutation record after it,
  once the force-push is settled. A later commit that changes code, tests or
  build configuration means running the validation matrix again.
- `review/spec.md` is what the reference must say. Stage 5 checks
  `website/content/docs/API_REFERENCE.md` against it, then deletes
  `review/` and `REVIEW_PLAN.md` in one commit.
- The size figures of `CLAUDE.md` and the README change in stage 5.
- Merging into `main` and releasing stay the owner's.
