# Brief: fix R1, the lost-write guard in production

Read `review/stage-4/review-findings.md`, R1 and R7, first: it is the
decision you build. Then decision 36 in `review/stage-3-decisions.md`,
record `docs/decisions/0036-one-build-and-one-development-only-check.md`,
the floor rule on development-only checks in `CONSTRAINTS.md`, and
`snapshot()` in `packages/classy-store/src/snapshot/snapshot.ts`.

**Paths.** `<repo>` is the repository root, `<scratch>` your scratch folder;
your prompt gives both and the commit to start from. Never write a real path
of this machine into a commit or a file: write `<repo>` and `<scratch>`.

## Set up

```bash
git -C <repo> worktree add -b stage4/r1 <scratch>/wt <commit>
cd <scratch>/wt && bun install --frozen-lockfile && bun run build
```

Work only in `<scratch>`. Never edit, commit, stash, reset or switch
branches in `<repo>` itself, and never push or merge.

## What to build, one commit

1. **The guard.** In `snapshot()`, on a cache hit: when the store is not in
   `checkedStores`, mark it (add it, and queue the one clearing microtask
   when the set was empty) in every build, then read the environment in the
   T-02 form and run the comparison only in development. The cheap test is
   then false after the first cached snapshot of a store in a task, in
   production too. The production bundle keeps the mark and drops the
   comparison, its text and `console.warn`; `bun run size` checks that.
2. **The benchmark.** `runCoreBenchmark.mjs` gains a way to time a row with
   `NODE_ENV` set to `production` for that row only, set before its setup
   and put back after it, and two such rows: `snapshot.cached.production`
   and `snapshot.task.production`, the twins of `snapshot.cached` and
   `snapshot.task`. The benchmark README says what they are for. The
   baseline file is not rewritten.
3. **Tests.** In production, the environment is read at most once per store
   per task by cached snapshots (count the reads, for example through a
   stand-in `process` whose `env` has a getter); in development the report
   still comes once per object and the comparison once per task. Keep every
   test of `snapshot.lostWrite.test.ts` passing.
4. **Record 0036.** Its section on the measured cost gains the production
   figures and what production pays: the set lookup on every cached
   snapshot, and once per store per task the mark, one microtask per task,
   and on unbundled Node one read of the environment.

## Timing

Measure on two saved builds, the commit you start from and yours, by
calling `node` and `bun` on `packages/classy-store/tests/benchmark/runCoreBenchmark.mjs`
directly with `--only`. Never use `bun run benchmark:core`: it rebuilds from
the working tree first, so both variants would be yours. Three alternating
rounds, five runs each, on both engines, with `NODE_ENV` unset for the
runner (the production rows set it themselves). The rows:
`snapshot.cached`, `snapshot.task`, `snapshot.afterWrite`, and the two new
production rows (on the commit you start from, add the rows to its copy of
the runner, so both builds are timed by the same runner).

The fix lands only if, on both engines:

- `snapshot.cached.production` on Node is back near its level before T-56
  (about 15 ns), not about 200;
- `snapshot.cached` and `snapshot.task` with `NODE_ENV` unset stay inside
  the spread of the commit you start from;
- `snapshot.task` stays below `snapshot.afterWrite` (decision 36).

Report the medians of the round medians with the lowest and highest run,
in the commit message and record 0036.

## Checks before you commit

`bun run lint`, `bun run typecheck`, `bun test src` from
`packages/classy-store`, `bun run test:coverage` (100%), `bun run
check:floor`, `bun run size`, `FUZZ_SEEDS=600` on both fuzz files, the
browser suite in Chromium only (`bun run test:browser -- --project=chromium`;
do not download browsers), and mutation on `snapshot.ts` (`bun run
test:mutation packages/classy-store/src/snapshot/snapshot.ts`) with nothing
unexplained. Give each check its own exit code; never pipe one into `tail`
inside an `&&` chain. Format each changed Markdown or JSON file with
`node_modules/.bin/biome check --write`.

The commit message: what changed and why, the timings, the size of the main
entry before and after, the tests and the checks. End it with
`Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Report

The commit hash, the timing table, the size, the checks, and any case you
were unsure of. Plain English, short sentences.
