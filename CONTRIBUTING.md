# Contributing to @codebelt/classy-store

We've got it covered — me and AI.

If you've found a bug, please [open an issue](https://github.com/codebelt/classy-store/issues). That's the most helpful thing you can do.

The [documentation guide](website/README.md) covers editing pages and checking the GitHub Pages export.

## Dependencies

`proxy-compare` is the package's only runtime dependency, and
`packages/classy-store/package.json` pins it to an exact version (`3.0.1`),
not a range. It has one maintainer on npm. With a range, a new version
published from a taken-over account would reach every consumer at their next
install; with the exact pin it reaches nobody until a release of this package
takes it in on purpose. The cost is that a fix in `proxy-compare` also waits
for that release, and that an application which also uses Valtio may install
two copies once a newer `proxy-compare` exists. The package is small, stable
and has no dependencies of its own, so the trade is worth it. Move the pin in
its own commit, after reading the change.

`bunfig.toml` sets `exact = true`, so `bun add` records exact versions too.

CI runs `bun audit` on the lockfile. The step reports advisories and does not
fail the run: the development dependencies carry advisories that cannot
reach a consumer, because the published tarball holds only the compiled
`dist` and imports nothing but `proxy-compare` and the framework peers.

## Releasing

Releases are made by Changesets from `main`, through
`.github/workflows/release.yml`. Only the owner merges into `main` and
releases. The promises a release keeps are on the
[versioning page](website/content/docs/VERSIONING.md).

### Before merging into `main`

1. CI passes on the pull request's head: the CI workflow (the floor guard,
   lint, tests with full coverage, the typecheck, the package shape, the
   size budgets, the example builds, the browser suite in Chromium, Firefox
   and WebKit, the packed Vue, Svelte and Angular suites, the React commit
   and memory budgets), Docs, React compatibility and the Next.js
   integration.
2. On a quiet machine, the two checks CI does not run:
   `bun run test:mutation`, with no unexplained survivor and no stale entry,
   and both core benchmarks with `--check` (`bun run benchmark:core -- --check`,
   `bun run benchmark:core:node -- --check`).
3. Every change a user can see has a line in a changeset, and a breaking
   change is `major`. Read `.changeset/*.md` as the changelog will print
   them.
4. The sizes in `CLAUDE.md` match `bun run size`.

### After the merge

5. The release workflow opens a `chore: release` pull request with the new
   version and `CHANGELOG.md`. Check the version is the one intended, and
   read the changelog.
6. Merging that pull request publishes to npm with provenance, through npm's
   trusted publishing for this repository's `release.yml`, and pushes the
   tag.
7. Check the release: `npm view @codebelt/classy-store version`, the
   provenance on the package's npm page, and an install into a new project
   that imports every entry point. The Docs workflow deploys the site from
   `main`.
8. If a release is broken, publish a patch that fixes it, and mark the
   broken version with `npm deprecate` and a message that names the fix. Do
   not unpublish.

Record 0032 splits the release job in two after 1.0; try that split with a
manual run before a release depends on it.
