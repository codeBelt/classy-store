# 0050. A getter whose result can read `this` later runs once per snapshot

- **Status:** Accepted
- **Date:** 2026-12-22
- **Kind:** bug
- **Label:** Before 1.0: a component could be given the state of an older snapshot
- **Changes documented behaviour:** yes

## Context

A snapshot getter's result is kept on later snapshots while what the getter
read is unchanged. That holds only when the getter has read everything the
result depends on by the time it returns. A getter that read nothing already
ran once per snapshot. One that reads one field and returns a function that
reads another did not:

```ts
get isSelected() {
  const {multi} = this;
  return (row) => !multi && this.selectedId === row.id;
}
```

If the function was not called on the first snapshot, `selectedId` was never
recorded. On a later snapshot the old function was handed out again, and
answered for the old `selectedId`: the live store selected row b, and the
component row a. An object that holds `this`, such as `{table: this}`, and a
getter that reads a field and returns `this` did the same. An independent review
found it; the first case worked in 0.11.0.

## Decision

A result that can read `this` after the getter has returned is kept for the
snapshot it was made on, and no longer. It can when it is a function or `this`,
or a plain object or array that holds a function, `this` or an accessor, at any
depth. A part of a snapshot is data and is not looked into.

## Alternatives considered

### Point the function of the older snapshot at the newer one

The two snapshots share one function, so the older snapshot would then answer
for the newer state, while React may still be rendering with the older one.

### Record what the function reads when it is called

It is recorded today. It does not help a function that was never called on
the snapshot it was made for.

### Look into every kind of result

A `Map` or a class instance can hold such a function too. Treating each of
them as unsafe would rebuild the result of every getter that returns a `Map` or
a `Date` on every write. The documentation names the case.

## Consequences

- A getter that returns a function gives a new function on every snapshot, so a
  component that selects it renders after every write to the store. The
  documentation says to use a method for a lookup.
- A result is walked once each time it is made. The rows of a list in it are
  parts of a snapshot, so each costs one lookup.
- The main entry grows by about 100 bytes, the smaller repairs of the same
  commit included; its ceiling is raised in a commit of its own.
