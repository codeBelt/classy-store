# Stage 4 working results

Results of stage 4 that later commits are compared with. They are deleted
with the rest of `review/` in stage 5.

## Checkpoint 1: the starting figures

`core-bun-start.json` and `core-node-start.json` are the core benchmark at
`a46cd96`, five fresh processes per engine, on the machine stage 4 runs on
(Apple M1 Max; Bun 1.4.5 and Node 24). No library source has changed since
stage 1, so they measure the same code as `tests/benchmark/baseline.json`.
Every row is inside the stage 1 spread or within a few percent of it, and
every ratio is inside its limit:

| Ratio           |  Bun | Limit | Node | Limit |
| --------------- | ---: | ----: | ---: | ----: |
| read            | 12.8 |    20 | 2.07 |   2.5 |
| write           | 2.62 |   3.2 | 1.34 |   1.7 |
| cached getter   | 27.3 |    41 | 3.55 |   5.3 |
| cached snapshot | 6.32 |    10 | 1.39 |   1.8 |

Checkpoint 1 also passed: `bun run checkall`, `bun run test:coverage`
(1,387 tests, every source file at 100% of lines and functions), `bun run
size` with every budget under its ceiling, and `bun run check:floor` on all
88 commits after the commit that added `CONSTRAINTS.md`.

## Checkpoint 2: after the dead code went

`core-bun-checkpoint-2.json` and `core-node-checkpoint-2.json` are the full
core benchmark at `7737d15`, after T-03 to T-07. Every row's range overlaps
its range at checkpoint 1, and every ratio is inside its limit:

| Ratio           |  Bun | Limit | Node | Limit |
| --------------- | ---: | ----: | ---: | ----: |
| read            | 14.7 |    20 | 2.08 |   2.5 |
| write           | 2.61 |   3.2 | 1.35 |   1.7 |
| cached getter   |   27 |    41 | 3.57 |   5.3 |
| cached snapshot | 6.98 |    10 | 1.41 |   1.8 |

The mutation run over all seven target files: 1,736 mutants, none
unexplained. The list of equivalent mutants went from 78 entries to 51 in
step 2. `bun run test:coverage` (1,388 tests, every file at 100%), the
typecheck, `bun run size` and `bun run check:floor` pass.

The two collection rows depend on what else runs in the process: in this
full run `collection.has.primitive` is 1,383 ns on Bun, and 593 when it runs
alone with `--only`, on the same code. Compare that row only with a run of
the same kind.

## Checkpoint 3: after the core fixes of step 3

`core-bun-checkpoint-3.json` and `core-node-checkpoint-3.json` are the full
core benchmark at `18c55bc`, after T-08 to T-16. Every ratio is inside its
limit (the median, with the limit beside it):

| Ratio           |  Bun | Limit | Node | Limit |
| --------------- | ---: | ----: | ---: | ----: |
| read            | 5.45 |    20 | 1.57 |   2.5 |
| write           | 2.38 |   3.2 |  1.3 |   1.7 |
| cached getter   | 12.8 |    41 | 3.35 |   5.3 |
| cached snapshot | 7.04 |    10 | 1.42 |   1.8 |

The read and cached-getter ratios fell with the table per prototype (T-09).
The machine ran at a load average of 10 to 20 from other work during this
run, so the spreads are wider than at checkpoint 2; compare its rows with a
run on a quiet machine only by their ranges.

The mutation run over `core.ts` and `ownership.ts`: 765 and 148 mutants,
none unexplained. It found that the runs since T-08 had covered `core.ts`
only, and that a check in `ownership.ts` had no test (`a0d2f6c`). The React
compatibility suite passes on its four versions. `bun run test:coverage`
(1,541 tests, every file at 100%), the typecheck, `bun run size` (the main
entry 4,421 bytes, budget 4,510, ceiling 5,575) and `bun run check:floor`
pass. The browser suite runs in CI only: Playwright's Chromium is not
installed on this machine.

## Checkpoint 4: after the getters of step 4

`core-bun-checkpoint-4.json` and `core-node-checkpoint-4.json` are the full
core benchmark at `9da54c9`, after T-17 to T-24. Every ratio is inside its
limit (the median, with the limit beside it):

| Ratio           |  Bun | Limit | Node | Limit |
| --------------- | ---: | ----: | ---: | ----: |
| read            | 4.14 |    20 | 1.59 |   2.5 |
| write           | 2.24 |   3.2 | 1.31 |   1.7 |
| cached getter   | 9.33 |    41 | 2.36 |   5.3 |
| cached snapshot |  5.5 |    10 | 1.36 |   1.8 |

The cached-getter ratio fell again with the stamp of T-19: a cached getter
read is about a quarter faster on both engines than at checkpoint 3. Two
helper agents were building step 5 during this run, and the load average
reached 60, so the spreads are wide: on Node the write ratio ranged up to
2.07 and the snapshot ratio up to 1.88, above their limits, with medians
inside them. Compare these rows with a run on a quiet machine only by their
medians.

The mutation run over `core.ts`, `ownership.ts` and `snapshot.ts`: 854, 148
and 193 mutants, none unexplained and no stale entry. The equivalent entries
of the rewritten getter functions (`readRaw`, `evaluateComputed` and the
snapshot getter's tracker) were read again against the code: each reason
still holds. T-24's review removed two entries of `defineProperty` that were
wrong. `bun run test:coverage` (1,630 tests, every file at 100%), the
typecheck, `bun run size` (the main entry 4,785 bytes, budget 4,881,
ceiling 5,575), `bun run check:floor`, both fuzz files with 600 seeds, the
React compatibility suite on its four versions, and the browser suite in
Chromium (54 tests) pass. Playwright's Chromium 1255 is installed on this
machine again; WebKit and Firefox run in CI only.

## Checkpoint 5: after the snapshots of step 5

`core-bun-checkpoint-5.json` and `core-node-checkpoint-5.json` are the full
core benchmark at `90df55b`, after T-25 to T-27. Every ratio is inside its
limit (the median, with the limit beside it):

| Ratio           |  Bun | Limit |  Node | Limit |
| --------------- | ---: | ----: | ----: | ----: |
| read            | 4.65 |    20 |  1.58 |   2.5 |
| write           | 2.25 |   3.2 |   1.3 |   1.7 |
| cached getter   | 10.4 |    41 |  2.39 |   5.3 |
| cached snapshot | 2.15 |    10 | 0.677 |   1.8 |

The cached-snapshot ratio fell by more than half on both engines: since
T-26 a cached `snapshot()` checks the version before it builds anything.
The first snapshot of the 1,000-row store is 22% under the stage 1
baseline on Bun (T-25's derived prototype per class). The run was taken
with no helper agent working, at a load average of 4 to 10.

`bun run test` (the repository's whole suite), `bun run test:coverage`
(1,728 tests, every file at 100%), the typecheck, `bun run size` (the main
entry 5,062 bytes, budget 5,164, ceiling 5,575), `bun run check:floor`,
`bun run check:package`, both fuzz files with 600 seeds, the React
compatibility suite on its four versions, `bun run test:react:compiler`,
`bun run test:react:memory`, `bun run benchmark:react` and the browser
suite in Chromium (54 tests) pass.

The first mutation run stopped before it mutated anything: the garbage
collection test "a list that was replaced is collected while a row it held
lives on in the store" failed once under load in an unchanged sandbox.
`cba706e` gives the three collection tests of that file the retry with
fresh objects that `core.characterisation.detached.test.ts` already had.
The run again at `cba706e`, over `snapshot.ts`, `core.ts`, `history.ts`
and `collections.ts`: 245, 855, 166 and 208 mutants, none unexplained and no stale entry. The 18 that time out on `collections.ts` are loops in its iterators that a mutant makes endless.

## Checkpoint 6: after the delivery of step 6

`core-bun-checkpoint-6.json` and `core-node-checkpoint-6.json` are the full
core benchmark at `8f7c9aa`, after T-28 to T-31. Every ratio is inside its
limit (the median, with the limit beside it):

| Ratio           |  Bun | Limit |  Node | Limit |
| --------------- | ---: | ----: | ----: | ----: |
| read            | 4.66 |    20 |  1.57 |   2.5 |
| write           | 1.82 |   3.2 | 0.951 |   1.7 |
| cached getter   | 10.8 |    41 |  2.37 |   5.3 |
| cached snapshot | 2.34 |    10 | 0.706 |   1.8 |

The write ratio fell, as decision 13 said it would: 2.25 to 1.82 on Bun and
1.3 to 0.951 on Node since checkpoint 5 (the spike measured 2.69 to 2.21
and 1.4 to 1.06). A direct write is about a quarter faster on both
engines. Three helper agents were building steps 7 and 8 during this run,
at a load average of 5 to 10: `store.write.sync` read 250 ns on Node in
it, against 234 in the stage 1 baseline, while the alternating rounds on
a quiet machine that chose T-28's form put it level with the commit
before.

The mutation run over `core.ts` and `ownership.ts` at the same code
(T-31's review): 926 and 148 mutants, none unexplained.
`bun run test` (the repository's whole suite), `bun run test:coverage`
(1,760 tests, every file at 100%), the typecheck, `bun run size` (the main
entry 5,276 bytes, budget 5,382, ceiling 5,575), `bun run check:floor`,
both fuzz files with 600 seeds, and every framework suite pass: the browser
suite in Chromium (54 tests), `test:react:compatibility`,
`test:frameworks:compatibility` (Vue, Svelte and Solid),
`test:angular:compatibility` and `test:react:next`. WebKit and Firefox run
in CI only.

## Checkpoints 7 and 8: after the collections and the utilities

The two checkpoints were taken together at `33985ca`, after T-32 to T-48:
the collections of step 7 have not changed since T-33, and every check of
checkpoint 7 is also one of checkpoint 8. `core-bun-checkpoint-8.json` and
`core-node-checkpoint-8.json` are the full core benchmark there. Every ratio
is inside its limit (the median, with the limit beside it):

| Ratio           |  Bun | Limit |  Node | Limit |
| --------------- | ---: | ----: | ----: | ----: |
| read            | 4.64 |    20 |  1.54 |   2.5 |
| write           | 1.81 |   3.2 | 0.954 |   1.7 |
| cached getter   | 10.3 |    41 |  2.39 |   5.3 |
| cached snapshot |  2.5 |    10 | 0.681 |   1.8 |

The ratios are those of checkpoint 6: steps 7 and 8 left the core's paths
alone, and the `devtools` hook of T-41 timed level with the commit before
it. The collections' lookups, timed again on a quiet machine on Node at
T-33 against the commit before: `collection.has.primitive` -0.6% and
`collection.has.object` -1.0%.

Mutation, none unexplained: `collections.ts` at T-33 (245 mutants),
`core.ts` at T-44 (931), `cloneSnapshot.ts`, `history.ts`, `devtools.ts`
and `subscribe-key.ts` at T-48 (584), and `persist.ts` again here, after
the restore it uses changed (605). The full suite (1,911 tests), the
typecheck, coverage, `bun run size` (the main entry 5,291 bytes, budget
5,397; `./utils` adds 3,997, budget 4,077, ceiling 4,350;
`./collections` adds 885, budget 903, ceiling 950), `bun run check:floor`,
`bun run check:package`, the fuzz at 600 seeds, the React compatibility
suite, the browser suite in Chromium (57 tests, the persistence spec among
them) and `bun run docs:build` pass at T-48. `bun run docs:test` passes
there for every demo the utilities changed; its other failures change from
run to run with the local server (see `REVIEW_PLAN.md`), and CI runs it.

## Checkpoints 9 to 12: after the base class, the adapters, the lost-write check and the repository

The four checkpoints were taken together at `258e69f`, after T-49 to T-58:
step 12 (T-57, T-58) touched only the workflows and `CONTRIBUTING.md`, and
every check of checkpoints 9 to 11 is also one of checkpoint 12.
`core-bun-checkpoint-12.json` and `core-node-checkpoint-12.json` are the
full core benchmark there, loaded with `NODE_ENV` not set, so on the
development path of the `lost-write` check. Both pass `--check`. Every
ratio is inside its limit (the median, with the limit beside it):

| Ratio           |  Bun | Limit |  Node | Limit |
| --------------- | ---: | ----: | ----: | ----: |
| read            | 5.92 |    20 |  1.63 |   2.5 |
| write           | 1.77 |   3.2 | 0.959 |   1.7 |
| cached getter   | 13.5 |    41 |   2.4 |   5.3 |
| cached snapshot | 3.86 |    10 | 0.824 |   1.8 |

- On Bun the read and getter ratios rose because their divisor,
  `proxy.read`, measured 2.0 ns against 2.59 at checkpoint 8, with
  overlapping ranges; `store.read` (11.6 ns) and `getter.cached` (26.6 ns)
  did not move.
- `snapshot.cached` rose from 5.74 to 7.55 ns on Bun and from 15.4 to 18.5
  on Node: the set lookup of the `lost-write` check, which stays in
  production builds. Record 0036 states that cost (about 2 ns on Bun and
  3.5 on Node).
- The new row `snapshot.task` is 342 ns on Bun and 666 on Node, against
  `snapshot.afterWrite` at 124,224 and 50,044: the condition of decision 36
  still holds.
- `collection.has.object` fell from 14,246 to 7,912 ns on Bun, with ranges
  apart. `collections.ts` did not change since checkpoint 8; not
  investigated, since it is faster. Every other row is within 9% of
  checkpoint 8 on both engines, or faster: on Node `create.rows` fell 15%
  and `collection.has.object` 12%, with overlapping ranges.

Mutation over all seven target files (`bun run test:mutation`): 2,496
mutants, 2,411 killed, 28 timed out, 57 equivalent, none unexplained and
no stale entry. The full suite (1,998 tests), lint, the typecheck,
coverage, `bun run size` (the main entry 5,321 bytes, budget 5,428,
ceiling 5,575; `./utils` adds 3,999, `./collections` 881, `./react` 1,656,
`./vue` 335, `./angular` 338, `./solid` 309, `./svelte` 174,
`./react/server` 152, each under its budget), `bun run check:floor`,
`bun run check:package`, both fuzz files with 600 seeds, the React
compatibility suite, the browser suite in Chromium (57 tests),
`bun run docs:build` and `bun run docs:test` (38 of 38) pass at
`258e69f`. The pull request's CI passed on that commit: CI (with the
browser suite in all three browsers), Docs, React compatibility and the
Next.js integration.
