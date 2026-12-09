# Brief: fix C6.1 and C6.2, the development-only form and the pause button

Read `review/stage-4/review-findings.md`, C6.1 and C6.2, first: they are
the decisions you build. Then the floor rule on development-only checks in
`CONSTRAINTS.md`, record
`docs/decisions/0036-one-build-and-one-development-only-check.md`,
`packages/classy-store/tests/size/productionBundle.test.ts`, the guard in
`snapshot()` (`src/snapshot/snapshot.ts`), and `src/utils/devtools/devtools.ts`
with its tests.

**Paths.** `<repo>` is the repository root, `<scratch>` your scratch folder;
your prompt gives both and the commit to start from. Never write a real path
of this machine into a commit or a file: write `<repo>` and `<scratch>`.

## Set up

```bash
git -C <repo> worktree add -b stage4/c6 <scratch>/wt <commit>
cd <scratch>/wt && bun install --frozen-lockfile && bun run build
```

Work only in `<scratch>`. Never edit, commit, stash, reset or switch
branches in `<repo>` itself, and never push or merge.

## The form, chosen by a spike

A spike bundled five forms of a development-only check with every bundler
the repository installs, for development and for production, and ran the
output in a context without `process`. Form A is today's guard; form B is
the inline read inside `try`, with the check inside the `if`:

```ts
try {
  if (process.env.NODE_ENV !== 'production') {
    // the development-only check
  }
} catch {
  // No `process`, and nothing replaced the read: production.
}
```

"yes" or "no" says whether the marker text and `console.warn` were in the
output; "warn", "silent" and "throws" say what running it without
`process` did.

| Bundler, build                                         | A           | B                     | C (`let dev` in `try`, then `if (dev)`) | D (bare read) |
| ------------------------------------------------------ | ----------- | --------------------- | --------------------------------------- | ------------- |
| Unbundled page, no `process`                           | silent      | silent                | silent                                  | throws        |
| Unbundled Node or Bun, `NODE_ENV` unset or development | warn        | warn                  | warn                                    | warn          |
| Unbundled Node or Bun, `NODE_ENV=production`           | silent      | silent                | silent                                  | silent        |
| `Bun.build`, development                               | yes, silent | yes, warn             | yes, warn                               | yes, warn     |
| `Bun.build`, production, minified                      | no          | no (empty `try` left) | yes                                     | no            |
| esbuild 0.28, development                              | yes, silent | yes, warn             | yes, warn                               | yes, warn     |
| esbuild, production, minified                          | no          | no                    | yes                                     | no            |
| Vite 8 build with `NODE_ENV=development`               | yes, silent | yes, warn             | yes, warn                               | yes, warn     |
| Vite build, `--mode production`                        | no          | no                    | yes                                     | no            |
| Vite dev server (dependency and linked package)        | silent      | warn                  | warn                                    | warn          |
| webpack 5, development                                 | yes, silent | yes, warn             | yes, warn                               | yes, warn     |
| webpack 5, production                                  | no          | no                    | yes                                     | no            |
| Next.js 16 `next dev` (Turbopack supplies `process`)   | runs        | runs                  | runs                                    | runs          |
| Next.js 16 `next build`                                | no          | no                    | no                                      | no            |
| `@angular/build` 22, development                       | yes, silent | yes, warn             | yes, warn                               | yes, warn     |
| `@angular/build` 22, production                        | no          | no                    | yes                                     | no            |

Form B is the only one that runs wherever a bundler set `NODE_ENV` to
anything but `production`, is dropped from every production bundle, and
never throws. Its costs: `Bun.build` leaves an empty `try {} catch {}` in
production (5 bytes gzipped on the main entry), and the `catch` also hides
an error the check itself throws, so a test of a check must assert that its
report appears, not only that nothing throws. Timed in `snapshot()` against
form A, the difference was inside the spread on both engines. A Vite build
with `--mode development` keeps `NODE_ENV` at `production` unless the shell
or `.env.development` sets it; Angular's builder never defines it, and
esbuild's own default applies.

## What to build, one commit each

1. **C6.1, the form.** Every development-only check takes form B: the
   `lost-write` check in `snapshot()` (after its mark, as R1 left it) and
   the default of `devtools()`'s `enabled`. `CONSTRAINTS.md`'s floor rule
   names form B in place of the `typeof process` test, with a line in record
   0036 that says why and gives the table above. `productionBundle.test.ts`
   bundles form B for production and development, and gains a test that
   runs the development bundle in a context without `process` (a `node:vm`
   context) and sees the marker, and one that runs the unbundled form there
   and sees no marker and no throw. The tests of the `lost-write` check and
   of `devtools()`' default assert the report or the connection, with and
   without `process` as each case needs. Docs: the default of `enabled` in
   `DEVTOOLS_TUTORIAL.md` and `API_REFERENCE.md`, the condition of
   `lost-write` in `ERRORS.md`, and a sentence where the guides set up a
   Vite or Angular project, if there is one, on how `NODE_ENV` reaches the
   build. Time form B in `snapshot()` against the commit you start from on
   two saved builds, calling `runCoreBenchmark.mjs` directly with `--only`
   (never `bun run benchmark:core`, which rebuilds first): rows
   `snapshot.cached`, `snapshot.task`, `snapshot.afterWrite` and their
   production twins, three alternating rounds of five runs on both engines.
2. **C6.2, the pause button.** `devtools()` handles the panel's
   `PAUSE_RECORDING` message: while recording is paused, no entry is sent;
   jumps and the other messages still work; a second message resumes.
   Tests for each. Docs: the table of messages in `DEVTOOLS_TUTORIAL.md`.

For each commit, propose the line for the 1.0 changeset in your report; do
not edit `.changeset/stable-one.md` yourself.

## Checks before each commit

`bun run lint`, `bun run typecheck`, `bun test src` from
`packages/classy-store`, `bun run test:coverage` (100%), `bun run
check:floor`, and `bun run size` (report each entry that moves). After the
last commit, also: mutation on `snapshot.ts` and `devtools.ts`
(`bun run test:mutation <file> ...`) with nothing unexplained, the browser
suite in Chromium only (`bun run test:browser -- --project=chromium`; do not
download browsers), and `bun run docs:build` then `bun run docs:test`. Give
each check its own exit code; never pipe one into `tail` inside an `&&`
chain. Format each changed Markdown or JSON file with
`node_modules/.bin/biome check --write`.

Each commit message: what changed and why, the finding it fixes, the
tests, the timings where they apply, the size and the checks. End it with
`Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Report

The commit hashes, a changeset line for each, the timing table, the sizes,
the mutation figures, the checks, and every case you were unsure of. Plain
English, short sentences.
