# Brief: build tasks of step 7, the collections (decision 42)

You build one or more stage 4 tasks of the pre-1.0 review of
`@codebelt/classy-store` in a throwaway worktree, on a branch of your own.
Your prompt names the tasks, the branch and the commit to start from. The
orchestrating agent is the one writer of the real checkout: it reviews your
diff against the decision, runs every check and measurement itself, and
brings your work in, one task per commit. You never touch `<repo>` itself,
never push, and never merge.

**Paths.** `<repo>` is the repository root, `<scratch>` your scratch folder;
your prompt gives both. Never write a real path of this machine into a file.

## Set up

```bash
git -C <repo> worktree add -b <branch> <scratch>/wt <start commit>
cd <scratch>/wt && bun install --frozen-lockfile && bun run build
```

If `<scratch>/wt` exists, an earlier run was cut off: reuse it and read its
`git log`. Run every command inside the worktree. Tests run from
`packages/classy-store` (`bun test src`): run from the repository root, the
DOM preload is skipped and React tests fail for no reason.

## Read first, in this order

1. `review/stage-3-decisions.md`: decision 42 in full, decision 45 (built
   at T-27), and "What 1.0 guarantees" with its unspecified list. This is
   what you build. It wins over every other document.
2. `review/stage-4-tasks.md`: each task your prompt names, with its tests
   first, tests that change, "Done when", size and docs, and checkpoint 7.
3. `review/spec.md`: section 3.2, the collections entry, and every rule
   that names `[D42]`.
4. `review/stage-3/adapters-collections.md`: the parts on collections (A6
   and A7) with their tables and patches.
5. `CONSTRAINTS.md` and `CLAUDE.md`.
6. Today's code: `packages/classy-store/src/collections/collections.ts` in
   full (T-27 added the snapshot types and `assertWritable`), `identityOf`
   and `unwrap` in `src/core/core.ts`, and how `snapshot.ts` builds the
   snapshot of a collection.

**The spike was built on older code.** It predates stage 4: the identity
of members (T-15), the snapshot layer of step 5 and T-27 changed these
files since. Its patches show one way; **do not apply them**. Write each
change again from the decision, test first, on today's code.

## How to work

- **One commit per task**, in the order the tasks are listed, each with its
  tests, docs and size. Commit as soon as a task is in a good state: a usage
  limit can end you without warning. A later task never rewrites an earlier
  task's commit; fix forward in the task you are on, and say so.
- **Tests first.** Write the task's tests, see the new ones fail on the code
  before, then build.
- **Tests that change** are the ones the task names. Change each to the new
  answer and keep at least as many assertion lines in every file; where a
  file must lose some, say so in your final message, file by file, with the
  public test that covers the same fact.
- **Checks**, all inside the worktree, each with its own exit code (never
  pipe a check into `tail` inside an `&&` chain): `bun run lint`,
  `bun run typecheck` (never `bunx tsc`), `cd packages/classy-store && bun
  test src`, `bun run test:coverage` (100% of lines and functions in every
  file), `bun run check:floor`, the fuzz at 600 seeds
  (`FUZZ_SEEDS=600 bun test src/core/core.fuzz.test.ts` from
  `packages/classy-store`), `bun run test:react:compatibility`, the browser suite in Chromium
  (`cd packages/classy-store && bunx playwright test --config
  tests/browser/playwright.config.ts --project chromium`; never download a
  browser), and the mutation run your prompt names. Run mutation from the repository root of the worktree, in
  the background, never two at once.
- **Mutation.** A surviving mutant is either killed by a test of real
  behaviour or, if it truly changes nothing, given an entry in
  `packages/classy-store/tests/mutation/equivalent/<file>.json` whose reason
  starts with one of the runner's labels (`Same behaviour:`, `Unreachable:`,
  `No effect:`, `Performance only:`, `Memory only:`). Prefer simpler code to
  an entry. Check that each reason is true: a reviewer applies the mutant by
  hand and looks for a case it breaks. Under the runner's eight workers, or
  when the machine is busy, a test can fail on a mutant that changes nothing
  and mark it killed or an entry stale; apply such a mutant by hand and run
  the suite before you trust it.
- **The floor guard** refuses any comment that silences a checker:
  `biome-ignore`, `@ts-ignore`, `@ts-expect-error`, a coverage or mutation
  exclusion. Write the code or the test so it needs none.
- **Hot paths stay small.** `has`, `get`, `set` and `add` on a live
  collection scan the backing array, and the benchmark rows
  `collection.has.primitive` and `collection.has.object` time them. A
  function that grows can stop an engine inlining it even when the new
  lines never run: keep a rare branch in a function of its own.
- **Timings.** Run the rows your task names with `--only <rows> --check`
  once on your commit, on Bun and on Node. The orchestrating agent times
  your commit against the one before in alternating rounds itself, so take
  alternating rounds only to choose between two forms of your own, and say
  which you kept and why. Other agents may load this machine.
- **Size:** `bun run size`. Report the gzipped size of every entry your
  task changes. Do not edit `budgets.json` or record 0004; the orchestrating
  agent does, so `bun run size` may fail on a budget, which is expected.
- **Do not edit** `budgets.json`, record 0004, `REVIEW_PLAN.md`,
  `review/spec.md` or the 1.0 changeset: the orchestrating agent does. Say
  in your final message what each should gain.
- **Docs**, as each task says. Format each Markdown file you change with
  `<repo>/node_modules/.bin/biome check --write <file in the worktree>`.
- **Error codes.** A new message is built with `codedMessage(code, facts)` in
  `core.ts`, and its code goes on `website/content/docs/ERRORS.md` (decision
  35). Search `tests/` as well as `src/` for an old message you change.
- Commit messages say what changed and why, name the task and decision, list
  the tests that changed, and give the figures; end each with
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. No sub-agents.
  You cannot ask anyone anything: where the decision does not settle a case,
  follow the spec and the spike's tables, and list the case in your final
  message.

## Final message

The branch and its commits, task by task; the timings and the sizes per
task; the tests that changed, file by file, with their assertion line counts
before and after; the mutation results; what the changeset, the spec and
the budgets should gain; and every case you were unsure of.
