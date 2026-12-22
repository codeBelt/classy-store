# 0049. A restore from outside replaces data, and enters only objects with a life of their own

- **Status:** Accepted
- **Date:** 2026-12-22
- **Kind:** bug
- **Label:** Before 1.0: a reload could give a field data that was not saved
- **Changes documented behaviour:** yes

## Context

Since records 0027 and 0030, `persist` and a DevTools jump sent as JSON
restored each stored object or array into the object the store held at the same
key or index, in place, so that a nested `ClassyStore` keeps its methods after
a reload. An independent review ran it on stores as people write them, and
found data that ended up wrong with no error. Version 0.11.0 had none of the
first three.

- **One object at two places.** `selected = this.items[0]` is a common start
  value. With `{"selected": {"id": 2}, "items": [{"id": 1}, {"id": 2}]}` in
  storage, the restore wrote 2 into the shared row and then left it alone, so
  the list came back as 2 and 2. With only `selected` persisted, the restore
  changed a row of a list that is not persisted.
- **An object from outside the store.** With `filters = DEFAULT_FILTERS`, the
  restore wrote the saved filters into the constant. `reset()` then gave the
  saved values, and so did every other store made from the constant.
- **A merge function that spreads `current`.** `current` holds snapshots, and a
  field the record lacks came back as a frozen snapshot or a copy: a nested
  store lost its methods, a reactive map its reactivity.
- **An edit in the same tick, before a restore.** The write the store was about
  to announce was taken for the restore's own and never saved.
- **An edit made while history was paused** was recorded by the next `undo()`
  after `resume()`, although `canUndo` said there was nothing to undo.
- **`localStorage.clear()` in another tab** did not let a handle write again
  that had stopped before a newer record.

## Decision

A value from outside is JSON, or what a `migrate`, `deserialize` or `merge`
function returns.

- **Data is replaced.** A plain object or array from outside is written as a
  new object. Where the store already holds the same data, the object it holds
  stays, so an unchanged row keeps its identity.
- **An object that data cannot stand for is restored in place**: an instance of
  a class, an object with a function or an accessor of its own, and an object
  that something subscribes to, such as `withHistory(store.doc)` or a component
  that uses `store.settings`. A place in a list does not say which row it is,
  so a subscription to a row does not count.
- **It is entered once per restore.** A second place that holds it, and has
  other data in the record, gets that data as a new object. After a restore
  every restored field reads as the record says.
- **A part of `current` that a merge function returns stands for the live
  object** it was taken of, wherever the function puts it. An older snapshot of
  plain data is data; one of a class instance is that instance, restored.
- An edit not yet announced when a restore starts is announced and saved as
  usual.
- What is edited between `pause()` and `resume()` is never an entry, in one
  tick or several, and an edit made just before `pause()` is one.
- A `clear()` of the storage area this handle writes to counts as the removal
  of its record.

Undo, redo and a jump to a state this session sent are unchanged: a recorded
snapshot names the object it was taken of (decision 30).

## Alternatives considered

### Always write a copy, as 0.11.0 did

A nested store would lose its methods at every reload, which is what records
0027 and 0030 repaired.

### Restore in place, but copy an object met a second time

It repairs the first case when both fields are in the record. It does not
repair a list that is not persisted, or the constant: the restore cannot see
who else holds an object.

### Match rows by an `id` field

It would guess at the meaning of a user's data.

## Consequences

- A reference to a nested plain object taken before a restore no longer follows
  the store, unless something subscribes to it. Read it from the store again.
- JSON holds no shared references: two fields that held one object hold two
  after a reload, unless the data is still the same. The documentation says to
  store an id.
- A class instance held at two places is still one object. If a record that
  covers only one of them changes it, the other place sees the change.
- A restore of 5,000 rows takes as long as before, or less.
- `./utils` adds about 350 bytes more; its ceiling is raised in a commit of its
  own.
