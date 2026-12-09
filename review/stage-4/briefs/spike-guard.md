# Brief: a spike on the form of a development-only check

Read `review/stage-4/review-findings.md`, C6.1, first. Then the floor rule
on development-only checks in `CONSTRAINTS.md`, record
`docs/decisions/0036-one-build-and-one-development-only-check.md`,
`packages/classy-store/tests/size/productionBundle.test.ts`, the guard in
`snapshot()` (`src/snapshot/snapshot.ts`) and the default of `enabled` in
`src/utils/devtools/devtools.ts`.

You change nothing in the repository. You build fixtures in `<scratch>`,
bundle them with the bundlers the repository already installs, run the
output, and write one report. Your prompt gives `<repo>` and `<scratch>`.
Never write a real path of this machine into the report.

## The question

Which inline form of a development-only check:

1. **runs** in a development build for the browser, where the bundler
   replaced `process.env.NODE_ENV` and the page has no `process`;
2. **is dropped**, text and `console.warn` included, from a production
   bundle;
3. **never throws** where `process` is missing and nothing replaced it (an
   unbundled page), and counts as production there;
4. **runs** in unbundled Node with `NODE_ENV` unset or `development`, and
   **does not run** with `NODE_ENV=production`;
5. costs nothing measurable where it sits: once per store per task in
   `snapshot()`, once per call in `devtools()`.

## Forms to try

- A, today: `typeof process !== 'undefined' && process.env.NODE_ENV !==
  'production'`.
- B: the check inside `try { if (process.env.NODE_ENV !== 'production') {
  … } } catch {}`.
- C: `let dev = false; try { dev = process.env.NODE_ENV !== 'production'; }
  catch {}` then `if (dev) { … }`.
- D, for reference: a bare `process.env.NODE_ENV !== 'production'`.
- Any other form you find in a widely used library, if it may do better.

Write each form into a small fixture module that logs a marker with
`console.warn` on the development path, the way `productionBundle.test.ts`
does, and import it from an entry module so the bundler sees it as a
dependency.

## The bundlers

Use only what is installed under `<repo>/node_modules` (look in
`node_modules/.bun/`): Bun's bundler (`Bun.build`), esbuild, Vite 8 (with
its Rolldown and its minifier; `vite build --mode development` and
`--mode production`, and, if you can drive it without a browser, the
transform its dev server applies to a dependency and to a linked workspace
package), Next.js 16 (a client component in a throwaway app copied from
`examples/nextjs`, built with `next build`; say whether its client bundle
provides a `process`), and the esbuild builder of `@angular/build` if you can
drive it (say whether it defines `process.env.NODE_ENV` at all). No network:
if a bundler is not installed, say so and skip it.

For each form and each bundler, in development and in production: does the
marker text survive, and does running the output in a context without
`process` (a `node:vm` context, or Bun with `process` hidden) print the
marker or throw? Put the results in one table.

For criterion 5, time the form in place in `snapshot()` against form A on a
built copy of the library in your own worktree
(`git -C <repo> worktree add --detach <scratch>/wt <commit>`), rows
`snapshot.cached`, `snapshot.task` and `snapshot.afterWrite`, by calling
`packages/classy-store/tests/benchmark/runCoreBenchmark.mjs` directly on
both engines; never `bun run benchmark:core`, which rebuilds first. Other
agents run tests on this machine; alternate the variants and judge inside
the spread.

## Report

Write `<scratch>/spike-guard.md`: the table, the timing, the form you
recommend and why, what each bundler did that surprised you, and what you
could not run. Plain English, short sentences. No sub-agents; you cannot
ask anyone anything; no network except installing nothing (everything you
need is installed). Work only in `<scratch>`; never edit, commit, stash,
reset or switch branches in `<repo>`.
