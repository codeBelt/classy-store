---
title: "Classy Store Persist Utility"
description: "Persist, restore, migrate, and synchronize store state across browser sessions."
---

`persist()` saves your store's state to storage and restores it on page load. It's a standalone utility function that works with any `createClassyStore()` instance.

[Try the Persist example →](/examples/persist/)

## Getting Started

### 1. Create a store

```ts
// todoStore.ts
import {createClassyStore} from '@codebelt/classy-store';

export class TodoStore {
  filter: 'all' | 'active' | 'done' = 'all';
  todos: {text: string; done: boolean}[] = [];

  get remaining() {
    return this.todos.filter((todo) => !todo.done).length;
  }

  addTodo(text: string) {
    this.todos.push({text, done: false});
  }

  toggle(index: number) {
    const todo = this.todos[index];
    if (todo) todo.done = !todo.done;
  }
}

export const todoStore = createClassyStore(new TodoStore());
```

### 2. Persist it

For a client-only app, pass `localStorage` explicitly. Both `name` and `storage` are required. For server-rendered React apps, attach persistence in a client effect as shown in the [SSR section](#skiphydration-ssr--nextjs-support).

```ts
// todoStore.ts
import {createClassyStore} from '@codebelt/classy-store';
import {persist} from '@codebelt/classy-store/utils';

// ... (Include TodoStore setup from Step 1)

// Start restoring saved data and listening for store changes.
const handle = persist(todoStore, {
  storage: localStorage,
  name: 'todo-store',
});
```

With a synchronous storage such as `localStorage`, `persist()` restores the stored record before it returns, so the first render already shows the saved state. A storage that returns a promise is restored once its read settles; `await handle.hydrated` waits for it.

Call `persist()` after the store is constructed, never inside a constructor. The field initialisers of a subclass run after the restore and overwrite it, and the next save writes them over the stored record.

With initially empty storage, the first save of the defaults writes this envelope under `todo-store`. Attaching the handle alone only reads.

```json
{
  "version": 0,
  "state": {
    "todos": [],
    "filter": "all"
  }
}
```

The optional `expiresAt` field is an absolute timestamp in milliseconds, calculated as `Date.now() + expireIn` when writing.

Store notifications trigger writes once per mutation batch, or after the configured debounce. On the next initialization, persistence restores saved data. The getter `remaining` and the methods `addTodo`/`toggle` are excluded.

### Choosing What to Persist

By default, `persist()` selects string-keyed data fields from the initial snapshot, excluding getters and functions. That list is resolved once when the handle is created; newly added top-level keys are not automatically included. Use declared fields for a stable shape, or put dynamic keys inside a declared object field. You can narrow the selection with `properties`:

```ts
persist(todoStore, {
  storage: localStorage,
  name: 'todo-store',
  properties: ['todos'], // Only persist todos, not filter
});
```

Now `filter` resets to its class default (`'all'`) on every page load, while `todos` are restored from storage.

Use writable, string-keyed data fields in an explicit list. `persist()` checks
the list when it is called, before it reads or writes anything, and throws a
`TypeError` with the code `persist-option` for an entry that is not a string
key, that names `__proto__`, `constructor` or `prototype`, a getter or setter,
or a method, and for a transform without both `serialize` and `deserialize`.
A getter and setter pair that writes a field is not listed: list the field it
writes, its backing field, instead. `version` must be a finite number of 0 or
more, and `migrate` must not be an `async` function; both are checked there
too. JSON omits symbol keys.
For numeric property names, declare and select the key as a string so its transform
can be found again during hydration. Ordinary JSON omits object fields containing
`undefined` or functions and rejects `BigInt` and cyclic structures.

After a restore, every restored field reads as the record says. How an object
or an array gets there depends on what the store holds in that place:

- **Plain data is replaced.** A plain object, an array or a row of a list is
  written as a new object, and an object whose data is the same stays the
  object it was. The restore does not write into the old object, which may be
  held elsewhere: by another field, or as a constant such as
  `filters = DEFAULT_FILTERS`.
- **An object with a life of its own is restored in place.** A nested store,
  such as a `ClassyStore` subclass held in a field, any other class instance,
  and an object with functions or accessors of its own keep their identity,
  methods and callbacks. So does an object that something subscribes to, such
  as `withHistory(store.doc)`, unless it is a row of a list. A key the record
  lacks is deleted, and one it has is written or added. A frozen or sealed
  object that would refuse a write is replaced.

A value that a transform's `deserialize` returns and that is not a plain object
or array, such as a `Date`, is written as it is.

JSON holds no shared references. If `selected` and a row of `items` are one
object, they come back as two as soon as their data differs from what the store
holds. Store the row's id, and look the row up in a getter:

```ts
class ItemStore {
  items: {id: number; title: string}[] = [];
  selectedId: number | null = null;

  get selected() {
    return this.items.find((item) => item.id === this.selectedId);
  }
}
```

### Why getters are excluded

Class getters like `get remaining()` are derived values. Their memoized results are invalidated when the data they depend on changes. Persisting a getter result would be redundant and risks restoring a stale value that contradicts the underlying data.

### Configuration and Handle Overview

Here is a quick overview of every configuration option and handle method. You won't need most of them day-to-day, but they're available when you do.

```ts
import {persist} from '@codebelt/classy-store/utils';

const handle = persist(todoStore, {
  name: 'TodoStore', // Unique storage key (required)
  properties: ['todos'], // Omit for initial data fields; [] persists no properties
  storage: localStorage, // Required adapter with getItem/setItem/removeItem; no default
  debounce: 500, // Coalesce rapid mutations into one write, in ms (default: 0)
  version: 0, // Schema version, a finite number of 0 or more (default: 0)
  migrate: (state, oldVersion) => state, // Called for a record of a lower version
  merge: 'shallow', // How to merge persisted state on hydration: 'shallow' | custom function
  skipHydration: false, // Set true to wait for a manual handle.rehydrate() call
  syncTabs: true, // Opt in to localStorage tab updates (default: false)
  expireIn: 1000, // TTL in ms; expired data is skipped on hydration. Resets on every write
  clearOnExpire: false, // Auto-remove storage key when expired data is found (default: false)
  onError: (error, operation, handle) => console.error(operation, error), // Default: console.error
});

handle.isHydrated; // Whether a hydration attempt has settled, including failures
handle.isExpired; // Expiry observed since init or the latest explicit rehydrate()
await handle.hydrated; // An attempt settled; inspect getSnapshot().lastError
handle.getSnapshot(); // Current readonly status
handle.getServerSnapshot(); // Initial status for SSR/hydration
const stopStatus = handle.subscribe(() => console.log(handle.getSnapshot()));

try {
  await handle.save(); // Save now, bypassing debounce
  await handle.clear(); // Remove stored data; keep in-memory state
  await handle.rehydrate(); // Read storage again
} catch (error) {
  console.error('Explicit persistence operation failed', error);
}

stopStatus(); // Remove only this status listener
handle.dispose(); // Stop persistence and release its resources
```

---

## Configuration Properties

### `properties` (Per-Property Transforms)

Some values aren't JSON-safe. `Date` objects become strings, and JSON loses custom class prototypes and methods. Transforms handle the round-trip through the `properties` option.

The transform's `key` selects its TypeScript types: `serialize` receives that property's readonly snapshot value, and `deserialize` must return that property's mutable value. Stored input remains `unknown`, so validate it before restoring. Optional properties retain `undefined` in their value type. Standalone descriptors can use `PropertyTransform<YourStore, 'propertyName'>`, exported from `@codebelt/classy-store/utils`.

```ts
class UserStore {
  name = '';
  birthdate = new Date();

  get birthYear() {
    return this.birthdate.getUTCFullYear();
  }
}

const userStore = createClassyStore(new UserStore());

persist(userStore, {
  name: 'user-store',
  storage: localStorage,
  properties: [
    'name', // plain key -- string, no transform needed
    {
      key: 'birthdate',
      serialize: (date) => date.toISOString(), // Date → string
      deserialize: (stored) => {
        if (typeof stored !== 'string') throw new Error('Expected a birthdate');
        const date = new Date(stored);
        if (Number.isNaN(date.getTime())) throw new Error('Invalid birthdate');
        return date;
      },
    },
  ],
});
```

**In storage:**

```json
{
  "version": 0,
  "state": {
    "name": "Robert",
    "birthdate": "2026-02-14T00:00:00.000Z"
  }
}
```

On restore, `deserialize` converts the ISO string back into a `Date` object before assigning it to `userStore.birthdate`.

`properties` names top-level keys. To keep a nested field out of storage, such as a token, write a transform for its parent that leaves the field out:

```ts
class SessionStore {
  user = {name: '', token: ''};
}

const sessionStore = createClassyStore(new SessionStore());

persist(sessionStore, {
  name: 'session',
  storage: localStorage,
  properties: [
    {
      key: 'user',
      // The token is never written.
      serialize: (user) => ({name: user.name}),
      deserialize: (stored) => {
        const name = (stored as {name?: unknown} | null)?.name;
        if (typeof name !== 'string') throw new Error('Expected a user');
        return {name, token: ''};
      },
    },
  ],
});
```

Native `Map` and `Set` need a transform to round-trip their entries through JSON. Replace the live field to notify persistence after an edit, or use a reactive collection for in-place updates. See the [Reactive Collections Tutorial](./REACTIVE_COLLECTIONS_TUTORIAL.md).

### `storage`

`persist()` requires a storage adapter. `getItem(name)` returns a string or `null`. `setItem(name, value)` and `removeItem(name)` return `void`. Each method may also return a promise of its result. Browser `localStorage` implements this contract.

**sessionStorage (Tab-Scoped)**

Use `sessionStorage` for state that should reset when the tab closes:

```ts
persist(uiStore, {
  name: 'ui-state',
  storage: sessionStorage,
  properties: ['sidebarOpen', 'activeTab'],
  // syncTabs defaults to false; opt in only for localStorage
});
```

**Async Storage (React Native)**

`AsyncStorage` from React Native works out of the box:

```ts
import AsyncStorage from '@react-native-async-storage/async-storage';

const handle = persist(todoStore, {
  name: 'todo-store',
  storage: AsyncStorage,
  syncTabs: false, // no window.storage in React Native
});

await handle.hydrated;
```

### `syncTabs` (Cross-Tab Synchronization)

Opt in to keep `localStorage`-backed state in sync across browser tabs. When another tab writes to the same key, this tab re-hydrates from the new value:

```ts
persist(authStore, {
  name: 'auth',
  storage: localStorage,
  syncTabs: true,
});

// Tab A: user logs out
authStore.token = null;
authStore.user = null;
// --> writes to localStorage

// Tab B: automatically receives the update
// --> authStore.token and authStore.user become null
```

This works via the browser's `window.storage` event, which fires in all **other** same-origin tabs. The persist utility listens for changes to its storage key and re-hydrates when it detects a write from another tab.

Disable it when you don't want cross-tab sync:

```ts
persist(uiStore, {
  storage: localStorage,
  name: 'ui',
  syncTabs: false,
});
```

For synchronization between separate browser tabs, use `localStorage`.
[`sessionStorage` events](https://developer.mozilla.org/en-US/docs/Web/API/Window/storage_event)
are limited to same-tab contexts sharing that storage area; async and custom
adapters do not emit browser storage events themselves. `syncTabs` installs a
browser event listener, so leave it disabled in environments without that API.

When `storage` is a `Storage`, such as `localStorage`, an event from another
storage area is ignored, so a `sessionStorage` record under the same key does
not reach this store. An event without a storage area, which only a script can
make, is accepted. A custom adapter that is not a `Storage` cannot be compared
with the event's area, so it accepts a same-key event from any area: give its
record a key of its own.

A storage deletion event changes no state. Calling `handle.clear()` in one tab
does not reset another tab's in-memory state; it only lets a handle that was not
writing write again. So does `localStorage.clear()`, for a handle whose `storage`
is `localStorage` itself. To broadcast a reset, assign the desired data and save it,
as the logout example does above.

An event whose value has already been replaced in its storage area is ignored.
This prevents a delayed event from rolling a newer local save back in the UI.
Accepted remote updates cancel pending debounced auto-saves and do not write
the restored state back to storage. So with `debounce`, an edit of this tab that is still waiting is replaced in the fields the other tab's record has, and is not saved: keep the debounce short where two tabs edit the same record.

A restore is all or nothing: it writes in one transaction, and rolls back every write, in place ones included, if the result cannot be snapshotted, as with a record nested too deep for the engine; such a record is reported as `'parse'` with `persist-invalid`, and the next save replaces it. A nested `__proto__` key is dropped. A synchronous subscriber is told once, after the whole record is in; an edit it makes then is saved. This applies to initial hydration, manual `rehydrate()`, and accepted storage events.

### Overlapping async operations

Each persistence handle orders its writes and removals. A slow earlier save
cannot finish after a later save and overwrite it. `save()` captures the current
state when requested and resolves after that write completes; a failed write
reports through `onError` and does not block later writes.

`rehydrate()` waits for writes/removals already requested through that handle.
It restores what is in storage over what is in the store: an edit that is still
waiting for its debounce is not in storage yet, so call `save()` first to keep it.
If another read, an explicit `save()` or `clear()`, or an accepted storage event
supersedes an in-flight read, its result is ignored. An ignored read still settles
its promise.

A local edit does not supersede a read. Stored data is restored field by field:
a field you edited while the read was in flight keeps your newer value, including
when the edit was nested inside it, and every other stored field is still
restored. Typing into one field during a slow initial hydration therefore keeps
what you typed without losing the rest of the saved state.

Background saves wait for the read as well. An edit made while the read is pending
is saved once the read settles, together with the fields it restored, so it can
never replace the stored record with default values first. Hydration completion
still does not guarantee that every stored field won.

`clear()` cancels pending auto-saves and removes stored data after earlier issued
writes finish. Later edits can persist again. `dispose()` skips queued writes
that have not started; it cannot cancel adapter I/O already in progress.

Ordering is per handle. Separate handles sharing an async storage key still
need coordination at the application or adapter level.

### `expireIn` & `clearOnExpire` (Expiration / TTL)

Use `expireIn` to stamp a time-to-live (in milliseconds) on saved data. Hydration skips an expired payload and preserves the store's current values, which are usually its defaults during initialization. Any stored `expiresAt` timestamp is honored on read, even if the reading handle does not specify `expireIn`. A record of the configured version without one, saved before `expireIn` was set, is saved again with an `expiresAt` when it is read.

```ts
persist(sessionStore, {
  storage: localStorage,
  name: 'session',
  expireIn: 900_000, // 15 minutes
});
```

**A new expiry timestamp is calculated when each save is serialized.** An async write may wait in the queue after that point. Expiry is checked during hydration or an incoming storage event; no timer expires or resets live state merely because time passes.

**Checking expiration**

The handle exposes an `isExpired` flag that becomes `true` when hydration encounters expired data:

```ts
const handle = persist(sessionStore, {
  storage: localStorage,
  name: 'session',
  expireIn: 900_000,
});

await handle.hydrated;

if (handle.isExpired) {
  // Stored session expired — redirect to login
}
```

The flag records observed expiry, not a live countdown. `rehydrate()` resets it
before checking storage again. Saving, clearing, or receiving a fresh cross-tab
payload does not reset a previously observed expiry flag.

By default, expired data is skipped but left in storage. Set `clearOnExpire: true` to automatically remove the key:

```ts
persist(sessionStore, {
  storage: localStorage,
  name: 'session',
  expireIn: 900_000,
  clearOnExpire: true, // Remove key from storage when expired
});
```

### `skipHydration` (SSR / Next.js Support)

Create the store per request or provider from matching initial data. Call
`prepareStoreForHydration(store)` from `@codebelt/classy-store/react/server`
before rendering, and on the client before `persist(store)`: with a
synchronous storage, `persist()` restores the stored record before it
returns. This preserves the server snapshot for boundaries that hydrate after
the live store changes.

Attach persistence in a client effect. The effect owns the handle and disposes
it during cleanup, including Strict Mode replay:

```tsx
'use client';

import {useEffect} from 'react';
import {persist} from '@codebelt/classy-store/utils';
import type {TodoStore} from './todoStore';

export function TodoPersistence({store}: {store: TodoStore}) {
  useEffect(() => {
    const handle = persist(store, {
      name: 'todo-store',
      storage: localStorage,
      skipHydration: true,
      onError: (error, operation) => console.error(operation, error),
    });

    // Explicit calls reject even when onError is configured.
    void handle.rehydrate().catch(() => {
      // onError already reported the failure; keep the current store values.
    });

    return () => handle.dispose();
  }, [store]);

  return null;
}
```

Render this component inside the provider that owns the prepared store. It
accesses browser storage only inside the effect. Avoid module-level mutable
stores or shared in-memory storage adapters on the server, where they can mix
state across requests.

`skipHydration: true` delays the initial read until `rehydrate()` is called,
and with it every write: a handle writes only after it has read, so nothing
is saved until `rehydrate()` has been called, and a `save()` before it
rejects. An edit made before then stays in the store, wins for the field it
changed when the read restores a record, and is saved after the read. With
`syncTabs`, a storage event from another tab changes nothing before the first
`rehydrate()` either: it restores nothing and turns no saving on.
`rehydrate()` reads the storage as it is when it is called, so nothing the
event carried is lost. It does
not replace snapshot preparation for streamed or selective hydration. If no manual timing is needed, omit it and
let the effect's `persist()` call start automatic hydration.

See [React SSR](./REACT_SSR.md), [store scoping](./REACT_SCOPING.md), and
[Next.js App Router](./REACT_NEXT.md) for complete provider examples. Rendering
children only after restoration settles is also possible, but then those
children do not contribute their own server-rendered content.

### `debounce` (Debouncing Writes)

For stores that mutate frequently (form inputs, drag positions, real-time data), debouncing prevents excessive writes:

```ts
persist(formStore, {
  storage: localStorage,
  name: 'form-draft',
  debounce: 500, // Wait for 500ms without a new store notification
});

// Rapid mutations:
formStore.name = 'J';
formStore.name = 'Jo';
formStore.name = 'John';
// One write to storage, 500ms after the last mutation.
```

A debounced save that is still waiting is written at once when the page is
hidden (`pagehide`), so closing the tab does not lose it. A synchronous storage
such as `localStorage` completes that write; an asynchronous one only starts
it.

### `version`, `migrate`, & `merge` (Version Migration and Strategies)

When the store's shape changes between releases, versioning and migration prevent data loss:

```ts
persist(todoStore, {
  storage: localStorage,
  name: 'todo-store',
  version: 2,
  migrate: (state, oldVersion) => {
    if (oldVersion !== 0 && oldVersion !== 1) {
      throw new Error(`Unsupported stored version: ${oldVersion}`);
    }

    // v0 used `items`; v1 renamed it to `todos`. Both stored strings.
    const storedTodos = oldVersion === 0 ? state.items : state.todos;
    if (!Array.isArray(storedTodos)) throw new Error('Expected saved todos');
    const todos = storedTodos.map((text) => {
      if (typeof text !== 'string') throw new Error('Expected a todo string');
      return {text, done: false};
    });

    const {items: _oldItems, ...remaining} = state;
    return {...remaining, todos};
  },
});
```

A version is a finite number of 0 or more, `1.1` included, in the option and
in a stored record. A stored record with no `version` field counts as version
`0`; any other value, `null` and `"2"` included, leaves nothing to keep.

`migrate` is called only for a record of a lower version. Without a `migrate`
callback, a record of a lower version is ignored: the store keeps its current
state and no error is reported. Raising `version` without providing `migrate`
is therefore how you discard an old format. A record of a higher version was
written by a newer build of your application: it is reported, `migrate` is not
called, and this handle does not write over it. `migrate` must return a plain
object, synchronously. Validate the versions and shapes your `migrate`
accepts. Migration and hydration do not automatically rewrite storage; a later
save writes the configured version, so a user who only looks keeps the old
record. One thing is written back at load: a record of the configured version
that has no `expiresAt`, or `null`, read by a handle whose `expireIn` is a
finite number, is saved again with an `expiresAt`, through the ordinary save
and its debounce, so that it can expire. A record that arrives from another
tab is never written back.

#### A handle writes only after it has read

Until its first read has settled, a handle saves nothing: with
`skipHydration` until the first `rehydrate()`, and with a storage that
returns a promise while the first read is in flight. An edit made before then
is kept in the store; when the read restores a record, the edit wins for the
field it changed, the other fields are restored, and the result is saved. A
`save()` before then is reported as `'write'` and rejects with an `Error`
carrying `persist-unread`. `clear()` works at any time, and the handle writes
after it. A read that fails counts as no read, so the handle does not write
over the record it could not read.

#### Stored records that are not restored

A record that is read and not restored is one of five kinds:

| Kind                          | What it is                                                                                                                                                                                                                                                                | What happens                                                                                |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Nothing to keep               | Not JSON; an envelope that is not an object; a `state` that is not a plain object; a version that is not a finite number of 0 or more; an `expiresAt` that is neither a number, `null` nor missing; a record nested too deep to restore, or whose restore was rolled back | Reported as `'parse'`. The next save replaces it                                            |
| A lower version, no `migrate` | The documented way to drop an old format                                                                                                                                                                                                                                  | Not used and not reported. The next save replaces it                                        |
| From a newer version          | Its version is above the configured one                                                                                                                                                                                                                                   | Reported as `'parse'`. `migrate` is not called. The handle does not write while it is there |
| Not migrated or not merged    | `migrate`, `merge` or a `deserialize` threw, or `migrate` or `merge` returned a promise or something that is not a plain object                                                                                                                                           | Reported as `'parse'`. The handle does not write while it is there                          |
| Not read                      | The read itself failed, or the store could not be snapshotted before it                                                                                                                                                                                                   | Reported as `'read'`. It counts as no read, so the handle does not write                    |

A record whose time has elapsed is expired whatever its version, and is
treated as expired before its version is looked at.

While a handle does not write, an edit stays in the store and is not saved,
and is not reported again; `save()` reports as `'write'` and rejects with the
error that `lastError` holds, and a `rehydrate()` that finds the record again
reports and rejects. The handle writes again after `clear()`, after a
`rehydrate()` that restores a record, finds none or finds one with nothing to
keep, and when another tab writes such a record or removes it. Edits made in
the meantime are restored over if a later `rehydrate()` restores a record.

Not writing is the failure that can be undone: a corrected release can still
read the record. To give it up instead, call `clear()` from `onError`, which
receives the handle as its third argument:

```ts
persist(todoStore, {
  name: 'todo-store',
  storage: localStorage,
  onError: (error, operation, handle) => {
    if (operation === 'parse') void handle.clear();
  },
});
```

Two losses stay, and nothing reports them. A tab of an older build that read
the record before a newer build wrote it, and does not use `syncTabs`, writes
over the newer record at its next edit: it cannot know. And a `migrate` that
returns a wrong result without throwing is saved at the user's next edit.

**Merge Strategies**

When you add new properties to a store, old persisted data won't include them. The `merge` strategy controls how persisted state combines with the store's current state.

Imagine your store adds a new `tags` property, but old persisted data only has `todos` and `filter`:

```ts
// Current store class (v2 — added `tags`)
class TodoStore {
  filter: 'all' | 'active' | 'done' = 'all';
  todos: {text: string; done: boolean}[] = [];
  tags: string[] = ['work', 'personal']; // new property with defaults
}

// Old persisted data in storage (no `tags` key):
// { "version": 1, "state": { "filter": "done", "todos": [{"text": "Buy milk", "done": false}] } }
```

**`'shallow'`** (default) — persisted values overwrite current values one key at a time. Properties not in storage keep their current value, which is the class default on a fresh store:

```ts
persist(todoStore, {
  name: 'todo-store',
  storage: localStorage,
  merge: 'shallow',
});

// Result after hydration:
// filter → "done"                              (from storage)
// todos  → [{text: "Buy milk", done: false}]   (from storage)
// tags   → ["work", "personal"]                (kept class default)
```

**Custom function** — for full control, pass a function that receives `(persisted, current)` and returns the merged state:

```ts
persist(todoStore, {
  storage: localStorage,
  name: 'todo-store',
  merge: (persisted, current) => {
    return {
      ...current, // start with the current selected fields
      ...persisted, // overwrite with stored values
      tags: [
        ...new Set([...readTags(persisted.tags), ...readTags(current.tags)]),
      ],
    };
  },
});

function readTags(value: unknown): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || !value.every((tag) => typeof tag === 'string')) {
    throw new Error('Expected an array of tag names');
  }
  return value;
}
```

`current` holds snapshots of the selected fields. A part of it that you return stands for the live object it was taken of, so a nested store or a reactive map that the record lacks stays as it is.

---

## The Handle

### Observable status

```tsx
import {usePersistStatus} from '@codebelt/classy-store/react';
import type {PersistHandle} from '@codebelt/classy-store/utils';

function PersistenceStatus({handle}: {handle: PersistHandle}) {
  const {isHydrated, isExpired, lastError} = usePersistStatus(handle);
  if (lastError) return <span>Persistence failed: {lastError.operation}</span>;
  if (!isHydrated) return <span>Restoring…</span>;
  return <span>{isExpired ? 'Stored data expired' : 'Ready'}</span>;
}
```

`PersistStatus` contains readonly `isHydrated`, `isExpired`, `isDisposed`, and `lastError` fields. `lastError` is `null` or `{error, operation}`; the next successful operation clears it. Hydration, expiry, and errors notify status consumers even when store data stays unchanged.

Outside React, use `handle.subscribe(() => handle.getSnapshot())`. The callback takes no arguments; read the current snapshot inside it. `subscribe` returns listener cleanup and does not control persistence itself. `getSnapshot()` returns the same frozen object until status changes. `getServerSnapshot()` returns initial status for SSR/hydration; server and client handles must start with matching status. See [`usePersistStatus`](./API_REFERENCE.md#usepersiststatushandle).

Public types `PersistStatus` and `PersistOperation` are exported from `@codebelt/classy-store/utils`.

### `isHydrated` & `hydrated`

These indicate that a hydration attempt has settled, including failures and obsolete reads that were skipped. `hydrated` resolves once and remains resolved during later reads; await `rehydrate()` to wait for a specific new attempt. They do not guarantee that stored data was applied:

```ts
// Async -- await the promise
await handle.hydrated;
console.log('Hydration status:', handle.getSnapshot());

// Sync check
if (handle.isHydrated) {
  // The attempt has settled; inspect lastError for a reported failure.
}
```

With a synchronous storage such as `localStorage`, the first read is restored before `persist()` returns, and `isHydrated` is already true; `rehydrate()` likewise restores before it returns. Only a storage that returns a promise is awaited, and a read waits for earlier writes of the same handle. `hydrated` settles even when the store cannot be snapshotted at the start of the read; that failure is reported as `'read'`, through `onError` or with `console.error`, and counts as no read. With `skipHydration: true`, `hydrated` stays pending until a manual hydration attempt settles; disposal alone does not resolve a never-started attempt. Once `isHydrated` becomes true, later reads do not reset it to false.

### Handle operation failures

Explicit `save()`, `clear()`, and `rehydrate()` calls reject on failure after reporting through `onError` and `lastError`. Automatic writes and initial hydration report failures without producing unhandled rejections. Handle errors around manual operations:

```ts
try {
  await handle.save();
  console.log('Saved');
} catch (error) {
  console.error('Could not save', error);
}

try {
  await handle.clear();
  await handle.rehydrate();
} catch (error) {
  console.error('Could not clear or restore stored data', error);
}
```

An active handle reports failures through `onError` and status before rejecting with the original error. `onError(error, operation, handle)` receives the handle as its third argument; with a synchronous storage a report from the first read comes before `persist()` has returned. Without `onError`, each report is one `console.error` call, in every build: its first argument is `@codebelt/classy-store [persist-failed]: <operation> "<key>"` and its second is the error. An error that `onError` throws is logged with `console.error`.

What a report carries: the value that was thrown when the library did not throw it (the storage's error, the error of a `serialize`, `deserialize`, `migrate` or `merge`, or the `SyntaxError` of `JSON.parse`), and otherwise an `Error` whose message carries a code: `persist-invalid` for a record that parses and has nothing to keep, `persist-newer` for a record of a newer version, and `persist-not-plain` for a `migrate` or `merge` that returned a promise or a value that is not a plain object, and `persist-unread` for a `save()` before the first read has settled. The [error codes](./ERRORS.md) page describes each.

`PersistOperation` identifies the failing step. Reading storage uses `'read'`, as does a store that cannot be snapshotted at the start of a read. Decoding JSON, deserializing properties, migrating, merging, and applying restored fields use `'parse'`. Serializing properties, encoding JSON, and writing storage use `'write'`. Removing data uses `'remove'`. Later queued saves can still run after a failure. `rehydrate()` also waits for expired-data removal when `clearOnExpire` is enabled and rejects if that removal fails.

An obsolete read superseded by a newer request, an explicit save or a clear is still ignored. Calls on a disposed handle reject; explicit queued writes cancelled by disposal also reject without invoking the adapter. Disposal errors do not invoke `onError` or publish more status.

Handle rejected promises in DOM event handlers, for example `onClick={() => { void handle.save().catch(showError); }}`. Use `try`/`catch` inside an async handler when the UI also needs to show success.

### `clear()` (Clear stored data)

```ts
// Remove the stored data without affecting in-memory state
await handle.clear();

// The store still has its current state in memory.
// Next page load starts with class defaults (nothing in storage).
```

### `save()` (Manual save)

Save and await completion while the page is still active, for example in an application-controlled navigation handler:

```ts
const handle = persist(formStore, {
  name: 'form-draft',
  storage: localStorage,
  debounce: 1000,
});

async function saveAndContinue(continueNavigation: () => void) {
  try {
    await handle.save();
    continueNavigation();
  } catch (error) {
    console.error('Could not save', error);
  }
}
```

`save()` cancels the pending debounce timer and requests a write of the current
state immediately. It waits behind earlier writes, including when a synchronous
adapter's prior operation is still settling. With a synchronous storage, the
first `clear()` of a task, and the first `save()` of a task on a handle that
writes, reach the storage before they return; a later call in the same task
waits behind it. Browser unload handlers cannot
guarantee that queued or async writes finish.

### `dispose()` (Stop persisting)

```ts
const handle = persist(todoStore, {name: 'todo-store', storage: localStorage});

// Later: stop all persistence (e.g., on logout)
handle.dispose();

// Mutations after this point are NOT written to storage.
// Cross-tab sync listener is also removed.
// A save still waiting for its debounce, or for the end of this task, is dropped.
todoStore.addTodo('This is not persisted');
```

To keep the last edit, call `handle.save().catch(() => {})` just before `handle.dispose()`; a failure still reaches `onError`. With a synchronous storage it is written before `save()` returns, unless an earlier write of the handle is still settling.

Pending storage reads that finish after disposal no longer apply state, clear expired entries, or invoke read-error callbacks. Hydration promises still settle when the read finishes. This prevents a retired React effect from overwriting a newer scope during Strict Mode replay, resets, or storage configuration changes. Already-issued adapter I/O is not cancelled; cleanup cannot undo a write already sent to storage. See the [typed context lifecycle example](./REACT_SCOPING.md).

`dispose()` is safe to call repeatedly. Disposal publishes `isDisposed: true` and clears status listeners; no later callbacks run. A pending hydration may still settle afterward and update the readable `isHydrated` flag without notifying disposed listeners. The public `isHydrated` and `isExpired` properties are readonly, matching their runtime getters.

---

## Multiple Persistence Targets

To save different fields to different storage locations, attach one handle per
location, each with its own `properties`. A restore touches only the fields of
its handle, so their reads may overlap. Give each field to one handle only.

```ts
const todoStore = createClassyStore(new TodoStore());

// Persist todos to localStorage (survives page close)
const items = persist(todoStore, {
  storage: localStorage,
  name: 'todo-items',
  properties: ['todos'],
});

// Persist UI filter to sessionStorage (resets on tab close)
const filter = persist(todoStore, {
  name: 'todo-filter',
  storage: sessionStorage,
  properties: ['filter'],
});

await Promise.all([items.hydrated, filter.hydrated]);
```

## Putting It All Together

Here's a complete example combining several features:

```ts
import {createClassyStore} from '@codebelt/classy-store';
import {persist} from '@codebelt/classy-store/utils';

class AppStore {
  theme: 'light' | 'dark' = 'light';
  language = 'en';
  lastLogin = new Date(0);

  setTheme(theme: 'light' | 'dark') {
    this.theme = theme;
  }
}

const appStore = createClassyStore(new AppStore());

const handle = persist(appStore, {
  storage: localStorage,
  name: 'app-store',
  version: 1,
  debounce: 300,

  properties: [
    'theme',
    'language',
    {
      key: 'lastLogin',
      serialize: (date) => date.toISOString(),
      deserialize: (stored) => {
        if (typeof stored !== 'string')
          throw new Error('Expected a login date');
        const date = new Date(stored);
        if (Number.isNaN(date.getTime())) throw new Error('Invalid login date');
        return date;
      },
    },
  ],

  migrate: (state, oldVersion) => {
    if (oldVersion === 0) {
      // v0 didn't have language
      return {...state, language: 'en'};
    }
    return state;
  },
});

// Wait for hydration, then start the app
await handle.hydrated;
console.log(`Welcome back! Theme: ${appStore.theme}`);
```

## Quick Reference

Catch failures from explicit `save()`, `clear()`, and `rehydrate()` calls. Reading `isHydrated` or awaiting `hydrated` only confirms an attempt settled; inspect status for errors.

| Feature                         | Code Example                                                                                                                                     |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Persist everything**          | `persist(myStore, {name: 'key', storage: localStorage})`                                                                                         |
| **Persist specific properties** | `properties: ['count', 'name']`                                                                                                                  |
| **Handle Dates & Objects**      | Supply a property transform with a serializer and a validating deserializer                                                                      |
| **Handle reactive collections** | Serialize entries/values and deserialize with `reactiveMap()` / `reactiveSet()`; see the [collections guide](./REACTIVE_COLLECTIONS_TUTORIAL.md) |
| **Use sessionStorage**          | `storage: sessionStorage`                                                                                                                        |
| **Use AsyncStorage**            | `storage: AsyncStorage, syncTabs: false`                                                                                                         |
| **Disable cross-tab sync**      | `syncTabs: false`                                                                                                                                |
| **Expire payload after time**   | `expireIn: 900_000`                                                                                                                              |
| **Auto-clear expired data**     | `clearOnExpire: true`                                                                                                                            |
| **SSR & manual hydration**      | `skipHydration: true` + `handle.rehydrate()`                                                                                                     |
| **Debounce storage writes**     | `debounce: 500`                                                                                                                                  |
| **Migrate schema versions**     | `version: 2, migrate: (state, old) => { ... }`                                                                                                   |
| **Merge strategy**              | `merge: 'shallow'` or a custom `(persisted, current) => merged` function                                                                         |
| **Check hydration**             | `handle.isHydrated`                                                                                                                              |
| **Wait for hydration**          | `await handle.hydrated`                                                                                                                          |
| **Clear stored data**           | `await handle.clear()`                                                                                                                           |
| **Force immediate save**        | `await handle.save()`                                                                                                                            |
| **Re-hydrate manually**         | `await handle.rehydrate()`                                                                                                                       |
| **Stop persisting**             | `handle.dispose()`                                                                                                                               |
| **Check if data expired**       | `handle.isExpired`                                                                                                                               |
