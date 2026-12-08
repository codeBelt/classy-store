# Brief: the independent review of stage 4

You review the refactor of stage 4 of `@codebelt/classy-store` before 1.0.
You took no part in it. You change nothing on `release/1.0` and push
nothing: you read, you run what you need to prove a point in a throwaway
worktree, and you write one report. The orchestrating agent decides each
finding, as stage 3 decided its items, and commits the fixes it approves.

**Paths.** `<repo>` is the repository root, `<scratch>` your scratch folder;
your prompt gives both, and the commit to review. Never write a real path of
this machine into the report: write `<repo>` and `<scratch>`.

## Set up

```bash
git -C <repo> worktree add --detach <scratch>/wt <commit>
cd <scratch>/wt && bun install --frozen-lockfile && bun run build
```

Tests run from `packages/classy-store` (`bun test src`).

## What to read, in this order

1. `review/stage-3-decisions.md`: "What 1.0 guarantees" with its
   unspecified list, then the decisions. Its last section names the
   decisions no reviewer has read since they were decided: decision 1 (the
   rule for functions) and the `persist` rules (decisions 19 and 21 to 24).
   Read those first and hardest.
2. `review/spec.md`: sections 3 to 8. It is what the code must do.
3. `review/stage-4-tasks.md` and `review/stage-4/README.md`, and
   `REVIEW_PLAN.md`, "Where stage 4 stands": what was built, in which
   order, and what each review of a task accepted. Every commit message of
   stage 4 ends with that review's note: `git log c47b050..<commit>`.
4. The code, as it is at your commit: `packages/classy-store/src/` in full,
   and `git diff c47b050 <commit> -- packages/classy-store/src` for what
   stage 4 changed.
5. The documentation a user reads: `website/content/docs/`, and the 1.0
   changeset `.changeset/stable-one.md`.

## What to look for

- **Correctness.** Code that does not do what its decision, the spec or the
  reference says. A case the tests do not reach. An interaction between two
  decisions that were built by different agents at the same time: the
  restore shared by `withHistory` and `devtools` (T-42, T-45) with
  `persist`'s copy (T-38); the derived prototype of class getters (T-25)
  with the restore, `persist` and `devtools` (T-44); the delivery queue
  (T-28 to T-31) with every adapter (T-51 to T-54) and with `persist` and
  `devtools`, which subscribe; the base class (T-49) with all of them.
- **Hot paths.** A read, a write, a method call, a cached snapshot. A
  change that costs them without a reason in its commit.
- **Tests.** A test that passes for the wrong reason, asserts too little,
  or pins unspecified behaviour as if it were promised.
- **Documentation.** A sentence of the reference, a guide or the changeset
  that the code contradicts, or a promise the spec makes that no page says.
- **Security.** Untrusted data: what `persist` reads from storage, what
  `devtools` receives from the extension.

The `code-review-and-quality` skill describes a review along these axes;
use it if you have it.

## How to report

Write `<scratch>/independent-review.md`. One section per finding:

- a title, and a severity: **defect** (the code is wrong against its
  decision, the spec or the reference), **gap** (a case nobody decided, or
  that no test reaches), **docs** (text that is wrong), or **note**;
- where it is (file and line, or the page);
- the evidence: a failing test or a script you ran, with its output, or the
  sentence and the code that disagree. A finding without evidence is a
  note;
- what you would do, in one or two sentences.

Order the findings by severity. Begin the report with a short summary: how
many of each, and the three that matter most. End it with what you did not
read or run. Keep the report in plain English and short sentences.

You cannot ask anyone anything. No sub-agents. Do not use the network
except to install packages the repository already lists.
