# Brief: fix S1 to S7, getters, definitions and read-only writes

Read `review/stage-4/review-findings.md`, S1 to S9, first: they are the
decisions you build. Then decisions 7, 10, 11 and 43 in
`review/stage-3-decisions.md`, spec 3.1 (rules 4, 7, 13, 24) and section 8
of `review/spec.md`, and the code: the getter memo of
`packages/classy-store/src/snapshot/snapshot.ts` (`evaluateSnapshotGetter`,
`computeWithTracking`, `crossSnapshotMemo`), and the `get`, `set` and
`defineProperty` traps, `trackerStack` and `recordDep` of
`src/core/core.ts`.

The reviewer's probes show each finding; copy them from the folder your
prompt names into your scratch folder, point them at your worktree, and
run them. Never run them from inside `<repo>`.

**Paths.** `<repo>` is the repository root, `<scratch>` your scratch folder;
your prompt gives both and the commit to start from. Never write a real path
of this machine into a commit or a file: write `<repo>` and `<scratch>`.

## Set up

```bash
git -C <repo> worktree add -b stage4/s1 <scratch>/wt <commit>
cd <scratch>/wt && bun install --frozen-lockfile && bun run build
```

Work only in `<scratch>`. Never edit, commit, stash, reset or switch
branches in `<repo>` itself, and never push or merge.

## What to build, one commit each, in this order

Write the tests of each commit first and see them fail.

1. **S3.** The snapshot memo of a getter keeps the getter function it ran
   and is reused only for the same function. Tests: an own getter redefined
   through the store, with and without dependencies; one deleted and added
   again. A class getter keeps its memo across snapshots (the existing
   tests).
2. **S2.** A snapshot getter's result is reused on a later snapshot only
   when its run recorded at least one read. Tests: a getter that returns
   `this`, and one that returns a function closing over `this`, each on two
   snapshots, called before and after the write; a getter that reads a
   field keeps its result while the field is unchanged.
3. **S1.** A read through a live store made while a snapshot getter runs
   marks that computation; a marked result is not reused on a later
   snapshot, and each snapshot computes it once. Tests: a `ClassyStore`
   subclass whose getter calls an arrow field, on two snapshots; the same
   in React with a selector and auto-tracked (see the reviewer's
   `react-arrow-getter.test.tsx`), and through one other adapter's unit
   test. The API reference says what such a getter returns.
4. **S4.** While a live getter runs, a read of an inherited function is
   recorded, so an own field that later shadows it runs the getter again.
   Nothing changes outside a running getter. Test: the reviewer's probe.
5. **S5.** A definition unwraps a React tracking proxy as an assignment
   does. Test beside the assignment's.
6. **S6.** A same-value write to a property the raw object would refuse is
   refused through the store: it throws in strict code and `Reflect.set`
   returns `false`. The test of writability runs only on the no-change path
   and only for a store that holds a read-only property (the core already
   keeps a flag for that; check that `Object.freeze(store)` and a frozen
   root both set it). Tests: a frozen store, a frozen root, one read-only
   field, `Reflect.set`.
7. **S7, S8, S9.** One docs-and-test commit: the reference says an instance
   of a subclass of `Array` is stored and snapshotted as an array whatever
   its `PROXYABLE` marker, and a test pins it; `TUTORIAL.md`'s "Snapshots"
   sentence about a class snapshot (S8); `ERRORS.md`'s `lost-write` says a
   field that changed or was added, and that a deleted one is not reported
   (S9).

For each commit, propose the line for the 1.0 changeset in your report; do
not edit `.changeset/stable-one.md` yourself.

## Timing

Commits 3, 4 and 6 touch hot paths: the `get` trap while a tracker runs,
the `set` trap's no-change path. Time each against the commit before it on
two saved builds, by calling `node` and `bun` on
`packages/classy-store/tests/benchmark/runCoreBenchmark.mjs` with `--only`
(never `bun run benchmark:core`, which rebuilds from the working tree
first): three alternating rounds of five runs, both engines, the rows of
reads, writes, getters and snapshot getters that the change can reach. A
row outside the spread of the commit before needs a reason in the commit
message, or a smaller form. Other agents run tests on this machine; judge
inside the spread.

## Checks before each commit

`bun run lint`, `bun run typecheck`, `bun test src` from
`packages/classy-store`, `bun run test:coverage` (100%), `bun run
check:floor`, and `bun run size` (report the main entry before and after).
After the last commit, also: mutation on `core.ts` and `snapshot.ts`
(`bun run test:mutation <file> ...`) with nothing unexplained, both fuzz
files with `FUZZ_SEEDS=600`, the React compatibility suite
(`bun run test:react:compatibility`), and the browser suite in Chromium
only (`bun run test:browser -- --project=chromium`; do not download
browsers). Give each check its own exit code; never pipe one into `tail`
inside an `&&` chain. Format each changed Markdown or JSON file with
`node_modules/.bin/biome check --write`.

A mutation kill can be false under load: apply a mutant by hand before you
remove an entry from a list of equivalent mutants. "The unmodified tests
failed" means run again.

Each commit message: what changed and why, the finding it fixes, the
tests, the timings where they apply, the size and the checks. End it with
`Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Report

The commit hashes in order, a changeset line for each, the timing tables,
the size, the mutation figures, the checks, and every case you were unsure
of. Plain English, short sentences.
