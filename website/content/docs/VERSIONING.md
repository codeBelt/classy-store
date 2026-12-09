---
title: "Versioning and deprecation"
description: "What 1.x promises, what a minor or a patch release may change, and how an API is deprecated and removed."
---

From 1.0.0, `@codebelt/classy-store` follows [semantic versioning](https://semver.org/). A major release may break code that uses the library as this documentation describes. A minor or a patch release does not.

## What the version covers

- Every export of the package's entry points, with its types: `@codebelt/classy-store`, `/utils`, `/collections`, `/react`, `/react/server`, `/vue`, `/svelte`, `/solid` and `/angular`.
- The behaviour the [API reference](./API_REFERENCE.md) and the guides describe.
- The code of every error and report, the text in square brackets such as `[getter-cycle]`, listed on [Errors and warnings](./ERRORS.md). Match on the code.
- The supported versions: `engines.node` (Node 22 and later) and the peer ranges of React, Vue, Svelte, Angular and Solid.

## What it does not cover

- Behaviour the reference calls unspecified, listed under [What 1.x keeps](./API_REFERENCE.md#what-1x-keeps). Where it says what happens today, that is a description, not a promise.
- The text of a message after its code, and the text of anything logged.
- Anything the entry points do not export, and the internals of what they hand out beyond what the reference describes, such as the prototype object behind a class snapshot.
- Size and speed. Both are measured on every change and kept within budgets, but a release may move them.
- Development-only warnings. A minor release may add one or change when it fires.

## What each kind of release may change

| Release | May change                                                                                                                                                      |
| ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Patch   | Code that does not do what the documentation says, the documentation itself, performance                                                                        |
| Minor   | New exports, options and types; new development-only warnings; unspecified behaviour, with a line in the changelog; deprecations                                |
| Major   | Removing or renaming an export or an option; documented behaviour; a type in a way that breaks code that compiled; a higher Node floor or a narrower peer range |

A fix that makes the code do what the documentation says ships in a patch, even when code relied on the old behaviour. Its changelog entry says what changed.

## How an API is deprecated

1. The replacement ships first, in a minor release.
2. The old API is marked `@deprecated` in its type, so editors strike it through, with the replacement named. The reference marks it and gives the steps to move, and the changelog says so.
3. Where it costs nothing in production, a development build may log a coded warning with `console.warn`, once. A production bundle drops it, like every development-only check.
4. The deprecated API keeps working for the rest of that major version. It is removed only in the next major, whose changelog lists each removal with the steps to move.

Deprecation is advisory: nothing is removed within a major version.

## Where changes are listed

Every release has an entry in the package's `CHANGELOG.md` and on the GitHub releases page, written from the changesets of the commits it contains.
