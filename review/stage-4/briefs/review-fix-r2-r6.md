# Brief: fix R2 to R6, the restore from outside and `persist`

Read `review/stage-4/review-findings.md`, R2 to R6 and R8, first: they are
the decisions you build. Then decisions 19 and 21 to 30 in
`review/stage-3-decisions.md`, the history and `devtools` rules and the
`persist` rules of `review/spec.md`, and the code:
`packages/classy-store/src/utils/cloneSnapshot/cloneSnapshot.ts`,
`utils/devtools/devtools.ts`, `utils/persist/persist.ts`,
`utils/history/history.ts`.

The reviewer's probes show each finding; copy them from
`<repo-scratch>/ireview/probes/` (your prompt gives the folder) into your
own scratch folder and run them against your worktree. Never run them
from inside `<repo>`.

**Paths.** `<repo>` is the repository root, `<scratch>` your scratch folder;
your prompt gives both and the commit to start from. Never write a real path
of this machine into a commit or a file: write `<repo>` and `<scratch>`.

## Set up

```bash
git -C <repo> worktree add -b stage4/r2 <scratch>/wt <commit>
cd <scratch>/wt && bun install --frozen-lockfile && bun run build
```

Work only in `<scratch>`. Never edit, commit, stash, reset or switch
branches in `<repo>` itself, and never push or merge.

## What to build, one commit each, in this order

Write the tests of each commit first and see them fail.

1. **R4.** The shared restore drops an own `__proto__` key at every depth of
   a state from outside, in every path: a copy, and (after commit 2) the
   in-place path. Tests: `IMPORT_STATE`, a jump and `ROLLBACK` with a nested
   own `__proto__` key.
2. **R2.** A restore from outside goes down while both sides are containers
   of the same kind: a plain object or array of the state goes into the live
   object or array of the store at the same key or index, in place, after
   the same `canRestoreInPlace` check, and writes only what differs. Each
   live object is entered at most once per restore; a second reference
   gets it back as it is. No function field is written or deleted at any
   depth. Below the root a state from outside may add a field, as the copy
   did; the rule that it adds none stays at the root only. Where the store
   has no container of the same kind, or the check fails, the value is
   copied as before. Tests: a nested `ClassyStore` with an arrow method and
   a callback survives a JSON jump and stays the same store; an unchanged
   row keeps its identity; a changed row is written in place; a row past
   the live list's end is copied; a sealed nested object that would refuse
   is replaced by a copy; a jump that adds a field below the root adds it;
   one at the root does not; undo and redo are unchanged (their tests
   pass). Docs: items 3 and 6 of the restore list in
   `website/content/docs/DEVTOOLS_TUTORIAL.md`, and any sentence of
   `HISTORY_TUTORIAL.md` or `API_REFERENCE.md` that says a JSON jump writes
   a plain copy.
3. **R6.** `persist` restores a stored plain object or array into the live
   container of the same kind at a top-level field, in place, through the
   restore of commit 2 in its outside mode: the data the field ends with is
   what the copy gave, but the object, its class, its function fields and
   its accessors stay. A transform's output that is not a plain container,
   such as a `Date`, is written as before. Keep every rule of decisions 19
   and 21 to 25 (the merge, `properties`, transforms, versions, the guard
   against a record that changed under the handle). Tests: a nested
   `ClassyStore` field survives a reload with its methods and identity; a
   nested plain object keeps its identity; a field whose stored value is not
   a container replaces it; a transform's `Date`; the `merge` option.
   Docs: `PERSIST_TUTORIAL.md`.
4. **R3.** Before the first `rehydrate()` of a handle made with
   `skipHydration`, a storage event changes nothing: no restore, saving
   stays off, and whatever `blocked` holds is unchanged. Tests: an event
   before `rehydrate()` (with a record and with a removal), then
   `rehydrate()` reads the storage as it is then; an event after it acts as
   today. Docs: `PERSIST_TUTORIAL.md` if it describes `syncTabs` with
   `skipHydration`.
5. **R5.** A throw before the storage read, in the first automatic read or
   in `rehydrate()` (the snapshot of the baseline, for example), is reported
   as a `'read'` failure: through `onError`, or with `console.error` without
   one, as a storage failure is. `hydrated` still settles. Tests: a store
   whose snapshot throws, with and without `onError`; then `save()`.

For each commit, propose the line for the 1.0 changeset in your report; do
not edit `.changeset/stable-one.md` yourself.

## Checks before each commit

`bun run lint`, `bun run typecheck`, `bun test src` from
`packages/classy-store`, `bun run test:coverage` (100%), `bun run
check:floor`, and `bun run size` (report what `./utils` adds before and
after). After the last commit, also: mutation on `cloneSnapshot.ts`,
`devtools.ts`, `history.ts` and `persist.ts` (`bun run test:mutation
<file> ...`) with nothing unexplained, the browser suite in Chromium only
(`bun run test:browser -- --project=chromium`; do not download browsers),
`bun run docs:build` then `bun run docs:test`. Give each check its own exit
code; never pipe one into `tail` inside an `&&` chain. Format each changed
Markdown or JSON file with `node_modules/.bin/biome check --write`.

A mutation kill can be false under load: apply a mutant by hand before you
remove an entry from a list of equivalent mutants. "The unmodified tests
failed" means run again.

Each commit message: what changed and why, the finding it fixes, the
tests, the size and the checks. End it with
`Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Report

The commit hashes in order, a changeset line for each, the size of
`./utils`, the mutation figures, the checks, and every case you were
unsure of. Plain English, short sentences.
