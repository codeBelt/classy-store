# 0047. `devtools` follows what the Redux DevTools extension really does

- **Status:** Accepted
- **Date:** 2026-12-21
- **Kind:** bug
- **Label:** Before 1.0 for the default of `maxAge`; the rest can follow
- **Changes documented behaviour:** yes

## Context

Record 0027 left the real extension unverified. `devtools` was run against
version 3.2.12 of it, in Chromium, and four things differed from what the
code and its tests assumed:

- The extension keeps every entry of a connection that names no `maxAge`,
  while `devtools` kept 50 snapshots. After 70 edits the panel listed 71
  entries, and a jump to one of the oldest brought a `Date` back as a string.
- The pause button sends `status: true` to pause and `status: false` to
  record. `devtools` counted presses and ignored the status. The extension
  stays paused after Commit, Reset and Revert, while its panel shows that it
  records, so the next press sends `true` again. From then on no edit reached
  the panel while it recorded.
- The extension drops the history sent back to it after an import while it is
  paused. `devtools` renumbered its entries all the same, and a later jump
  restored a different state from the one the panel showed.
- A deny or allow list can also be set in the extension's own settings. It
  drops entries as `actionsDenylist` does, and jumps restored the wrong state.

## Decision

- `devtools` always passes `maxAge` to `connect()`, 50 when it is left out.
- `PAUSE_RECORDING` sets the pause to the `status` of the message.
- An import while paused restores the state and leaves the entry ids alone.
- When the extension's settings hold a deny or allow list, read at each jump
  from `window.devToolsOptions`, a jump restores the JSON the extension sends.

## Alternatives considered

### Record again after Commit, Reset and Revert, as the panel shows

The extension drops what it is sent until the button sends `status: false`.
The entries counted here would part from its ids.

### Restore every jump from the JSON

It needs none of this, and loses the type of a `Date`, a class instance and a
reactive collection on every jump.

## Consequences

- The panel lists the last 50 entries of a store where it listed all of them.
  A larger `maxAge` keeps more.
- `./utils` grows by 41 bytes, inside its budget (record 0004).
- Confirmed with the real extension: the entry ids, and jumps, Commit, Reset,
  Revert, export and import. Lock changes, Skip, Sweep and the dispatcher have
  no effect on a store, and the guide says so.
- `window.devToolsOptions` is not a documented interface of the extension. If
  it goes away, only the last point of the decision is lost.
