# Brief: the second library-comparison pass

Stage 2 compared `@codebelt/classy-store` with other libraries
(`review/stage-2/`, summed up in `review/stage-2-report.md`). Stage 4
changed a lot of the library since. You compare again, limited to the areas
that changed, and report where the library now differs from what those
libraries do, and whether each difference is deliberate. You change nothing
on `release/1.0` and push nothing.

**Paths.** `<repo>` is the repository root, `<scratch>` your scratch folder;
your prompt gives both, and the commit to compare. Never write a real path
of this machine into the report.

## Set up

```bash
git -C <repo> worktree add --detach <scratch>/wt <commit>
cd <scratch>/wt && bun install --frozen-lockfile && bun run build
```

To read another library's source, read the copy a stage 2 report names if
it is still there; otherwise install its published package into a folder of
its own under `<scratch>` with `npm install --ignore-scripts`. Read only;
never run a script from it.

## The areas that changed, and whom to compare them with

1. **Getters and their memoization** (decisions 7 and 10): MobX computed,
   Vue `computed`, Preact Signals, Solid 2 memos.
2. **Snapshots** (decisions 43 to 45: class getters on a derived prototype,
   cycles, the tuple and collection types): Valtio `snapshot`, Immer.
3. **Delivery** (decisions 13 to 16: one queue with a bound, errors,
   setters as transactions, `batch()`): MobX reactions and `runInAction`,
   Preact Signals `batch` and effects, Vue's scheduler, Svelte 5.
4. **The rule for functions and the base class** (decisions 1 and 11):
   MobX `makeAutoObservable`, Valtio, Legend-State.
5. **`persist`** (decisions 19 and 21 to 25): Zustand `persist`,
   Legend-State's persistence.
6. **`devtools` and `withHistory`** (decisions 27 to 30): Zustand
   `devtools`, Valtio `proxyWithHistory`, MobX-State-Tree's undo if useful.
7. **The adapters** (decisions 37 to 39): how Valtio, MobX and Zustand bind
   to Vue, Angular and Solid, where they do.

For each area: read `review/stage-3-decisions.md` (the decision and its
"Why"), `review/spec.md`, and the code at your commit; then the other
libraries. Look for a behaviour where the library now surprises a user who
knows one of them, without a decision that chose it; for a case they handle
that this library does not; and for a guarantee this library makes that
none of them can keep, which the docs should then state plainly.

## How to report

Write `<scratch>/comparison-pass.md`. For each area, a few findings, each
with: what the other library does (with the file it is in, or the doc page),
what this library does (file and line, or a test you ran), whether a
decision chose the difference (name it), and what you would do. End with
what you did not read. Plain English, short sentences.

You cannot ask anyone anything. No sub-agents.
