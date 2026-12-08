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
