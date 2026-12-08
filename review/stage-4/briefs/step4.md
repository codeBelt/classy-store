# Brief: build tasks of step 4, the getters (decision 10)

You build one or more stage 4 tasks of the pre-1.0 review of
`@codebelt/classy-store` in a throwaway worktree, on a branch of your own.
Your prompt names the tasks and the branch. The orchestrating agent is the
one writer of the real checkout: it reviews your diff against the decision,
runs every check and measurement itself, and brings your work in, one task
per commit. You never touch `<repo>` itself, never push, and never merge.

**Paths.** `<repo>` is the repository root, `<scratch>` your scratch folder;
your prompt gives both. Never write a real path of this machine into a file.

## Set up

```bash
git -C <repo> worktree add -b <branch> <scratch>/wt HEAD
cd <scratch>/wt && bun install --frozen-lockfile && bun run build
```

If `<scratch>/wt` exists, an earlier run was cut off: reuse it and read its
`git log`. Run every command inside the worktree. Tests run from
`packages/classy-store` (`bun test src`): run from the repository root, the
DOM preload is skipped and React tests fail for no reason.

## Read first, in this order

1. `review/stage-3-decisions.md`, decision 10 in full, with guarantee 2 and
   the unspecified list ("What 1.0 guarantees"). This is what you build. It
   wins over every other document.
2. `review/stage-4-tasks.md`: the introduction of "Step 4. Getters" and each
   task your prompt names, with its tests first, tests that change, "Done
   when", size and docs.
3. `review/spec.md`: search it for "getter" and read the rules and case
   tables on getters, on both layers.
4. `review/stage-3/spike-getters.md`: the summary, "The combination", "The
   order for stage 4", the part (G1 to G7) each of your tasks comes from,
   and appendices C and D, which list the tests each part changes and the
   reproductions. For the tasks that throw on a write (T-21 to T-23), also
   `review/stage-3/spike-core-2.md`, F4, and `review/stage-3/spike-core-3.md`,
   G1, with their scripts.
5. `CONSTRAINTS.md` and `CLAUDE.md`.
6. Today's code: `evaluateComputed`, `areDepsValid`, `recordDep`,
   `recordComputedDep` and the tracker stack in
   `packages/classy-store/src/core/core.ts`, and the getter installation and
   its tracking proxy in `packages/classy-store/src/snapshot/snapshot.ts`.

**The spikes were built on older code.** They predate the table per
prototype (T-09), the rule for functions (T-14) and the raw values on write
(T-12). Their patches show one way; **do not apply them**. Write each change
again from decision 10, test first, on today's code.

## How to work

- **One commit per task**, in the order the tasks are listed, each with its
  tests, docs and size. Commit as soon as a task is in a good state: a usage
  limit can end you without warning. A later task never rewrites an earlier
  task's commit; fix forward in the task you are on, and say so.
- **Tests first.** Write the task's tests, see the new ones fail on the code
  before (a task of tests only, such as T-17, passes on it instead), then
  build.
- **Tests that change** are the ones the task names. Change each to the new
  answer and keep at least as many assertion lines in every file; where a
  file must lose some, say so in your final message, file by file, with the
  public test that covers the same fact.
- **Checks**, all inside the worktree, each with its own exit code (never
  pipe a check into `tail` inside an `&&` chain): `bun run lint`,
  `bun run typecheck` (never `bunx tsc`), `cd packages/classy-store && bun
  test src`, `bun run test:coverage` (100% of lines and functions in every
  file), `bun run check:floor`, and the mutation run the task names. A task
  that changes `core.ts` runs mutation on `ownership.ts` too.
- **Mutation.** A surviving mutant is either killed by a test of real
  behaviour or, if it truly changes nothing, given an entry in
  `packages/classy-store/tests/mutation/equivalent/<file>.json` whose reason
  starts with one of the runner's labels (`Same behaviour:`, `Unreachable:`,
  `No effect:`, `Performance only:`, `Memory only:`). Prefer simpler code to
  an entry. Under the runner's eight workers, or when the machine is busy, a
  test can fail on a mutant that changes nothing and mark it killed or an
  entry stale; apply such a mutant by hand and run the suite before you
  trust it.
- **The floor guard** refuses any comment that silences a checker:
  `biome-ignore`, `@ts-ignore`, `@ts-expect-error`, a coverage or mutation
  exclusion. Write the code or the test so it needs none.
- **Hot paths stay small.** The `get` trap, `recordDep` and the validation
  of a cached getter run on every read. A function that grows can stop an
  engine inlining it even when the new lines never run (T-08 and T-16 both
  met this): keep a rare branch in a function of its own.
- **Timings**, where a task names them: build the commit before in a second
  worktree, and run both with `--only <the task's metrics>` in at least three
  alternating rounds, Bun and Node, in the same session. Report medians and
  spreads of both. Other work may load this machine; if the spreads are wide,
  say so and run more rounds. Do not loosen a limit.
- **Size:** `bun run size`. Report the main entry's gzipped size per task.
  Do not edit `budgets.json` or record 0004; the orchestrating agent does.
- **Docs**, as each task says. Format each Markdown file you change with
  `<repo>/node_modules/.bin/biome check --write <file in the worktree>`.
- **Error codes.** A new message is built with `codedMessage(code, facts)` in
  `core.ts`, and its code goes on `website/content/docs/ERRORS.md` (decision
  35). Search `tests/` as well as `src/` for an old message you change.
- Commit messages say what changed and why, name the task and decision, list
  the tests that changed, and give the figures; end each with
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. No sub-agents.
  You cannot ask anyone anything: where decision 10 does not settle a case,
  follow the spec and the spike's tables, and list the case in your final
  message.

## Final message

The branch and its commits, task by task; the timings and the size per
task; the tests that changed, file by file, with their assertion line counts
before and after; the mutation results; and every case you were unsure of.
