---
title: "DevTools Tutorial"
description: "Connect Classy Store to Redux DevTools for inspection and time-travel debugging."
---

`devtools()` connects a store proxy to the [Redux DevTools](https://github.com/reduxjs/redux-devtools) browser extension for state inspection and time-travel debugging. It sends an initial snapshot, then one entry per store method call, named after the method, and one `STORE_UPDATE` entry for the direct writes made in one task. A jump in the panel restores the state of that entry into the live store, in one transaction.

[Try the DevTools example →](/examples/devtools/)

## Prerequisites

Install the Redux DevTools extension for your browser:

- [Chrome](https://chromewebstore.google.com/detail/redux-devtools/lmhkpmbekcpmknklioeibfkpmmfibljd)
- [Firefox](https://addons.mozilla.org/en-US/firefox/addon/reduxdevtools/)
- [Edge](https://microsoftedge.microsoft.com/addons/detail/redux-devtools/nnkgneoiohoecpdiaponcejilbhhikei)

## Getting Started

### 1. Create a store

```ts
import {createClassyStore} from '@codebelt/classy-store';

class CounterStore {
  count = 0;
  step = 1;

  get doubled() {
    return this.count * 2;
  }

  increment() {
    this.count += this.step;
  }

  decrement() {
    this.count -= this.step;
  }

  setStep(step: number) {
    this.step = step;
  }
}

export const counterStore = createClassyStore(new CounterStore());
```

### 2. Connect to DevTools

```ts
import {devtools} from '@codebelt/classy-store/utils';

const connection = devtools(counterStore, {name: 'CounterStore'});
```

Open the Redux DevTools panel in your browser. Select `CounterStore` to inspect the initial state, `count: 0`, `step: 1` and `doubled: 0`. The panel shows the getter values of the root store only: `devtools()` adds the value of each class getter of the store it was given beside the fields, and a getter that throws shows its error text instead. The getter values of a nested store or class instance are not shown, because a snapshot carries class getters on its prototype and the panel serialises own keys.

### 3. Mutate and observe

```ts
counterStore.increment();
// increment: count 1, step 1, doubled 2.

counterStore.setStep(5);
counterStore.increment();
// setStep: count 1, step 5, doubled 2.
// increment: count 6, step 5, doubled 12.

counterStore.count = 10;
counterStore.step = 2;
await Promise.resolve();
// One STORE_UPDATE for both direct writes: count 10, step 2, doubled 20.
```

A store method sends one entry when the outermost call returns, named after the key the method was first read under: a method that calls another sends one entry, under the outer name. An arrow function held in a field is named after its field the same way, even where its own `name` is empty. A function held under two keys has the name of the key that was read first: after `store.b = store.a`, a call of `store.b()` is named `a`. Direct writes outside a method send one `STORE_UPDATE` entry per task, from a microtask, so a loop of writes takes one snapshot. A direct write still waiting when a method returns is part of the method's entry. An array method called on a list outside a store method, such as `store.list.push(item)`, is an entry of its own, named `push`. An `async` method is one entry up to its first `await`: the writes it makes after that are direct writes, sent as `STORE_UPDATE`.

### 4. Time-travel

Jump to an entry in the DevTools timeline. The store's data fields are made to match that entry's state in one transaction, so a synchronous subscriber is called once. Other utilities, including persistence and history, observe the jump like any other change.

### 5. Disconnect when done

```ts
connection.dispose();
```

After disconnecting, mutations are no longer sent to DevTools and time-travel messages are ignored.

## Signature

```ts
function devtools<T extends object>(
  proxyStore: T,
  options?: DevtoolsOptions,
): DevtoolsHandle;
```

### Options

| Option             | Type                 | Default         | Description                                                        |
| ------------------ | -------------------- | --------------- | ------------------------------------------------------------------ |
| `name`             | `string`             | `'ClassyStore'` | Display name in the DevTools panel                                 |
| `enabled`          | `boolean`            | See below       | `false` disables it (inert handle); `true` enables it in any build |
| `maxAge`           | `number`             | 50              | Entries the panel keeps                                            |
| `trace`            | `boolean`            | —               | Passed to the extension's `connect()` as it is                     |
| `traceLimit`       | `number`             | —               | Passed to the extension's `connect()` as it is                     |
| `actionsDenylist`  | `string \| string[]` | —               | Entry names the extension hides                                    |
| `actionsAllowlist` | `string \| string[]` | —               | The only entry names the extension shows                           |

The list is named, so a misspelt option is a type error. The options other than `enabled` reach the extension's `connect()` as they are given, with the defaults in the table for `name` and `maxAge`. Without a `maxAge` the extension would keep every entry.

### Return value

A `DevtoolsHandle`, the same shape of handle that `persist()` and `withHistory()` return. Its `dispose()` method removes the store subscription and DevTools message listener; calling it again does nothing. It does not call an extension-level disconnect API or clear the panel's recorded history.

## How It Works

1. **Connect:** calls `window.__REDUX_DEVTOOLS_EXTENSION__.connect({name, ...})` with the options of the extension to create a DevTools connection.
2. **Init:** sends the initial snapshot, with the values of the root store's class getters, via `connection.init()`.
3. **Subscribe:** subscribes on the synchronous channel, `subscribe(store, ..., {sync: true})`. While at least one connection is open, the core hands each store method call to `devtools`, which runs it as one transaction and notes the key the method was read under. When the outermost method returns, the entry is sent with that name and one snapshot. Direct writes outside a method send one `STORE_UPDATE` entry per task, from a microtask.
4. **Time-travel:** listens for `DISPATCH` messages from DevTools and restores the state they name through the same restore that `withHistory` uses for undo and redo: one transaction, no setter called, no method of the prototype touched, and no function field touched by a jump sent as JSON. The jump itself is not sent back as an entry. `JUMP_TO_STATE`, `JUMP_TO_ACTION`, `RESET`, `COMMIT`, `ROLLBACK`, `IMPORT_STATE` and `PAUSE_RECORDING` are handled.
5. **Dispose:** unsubscribes from the store and removes the DevTools message listener.

## Use Cases

### Multiple stores

Connect each store with a unique name to distinguish them in the DevTools panel:

```ts
import {createClassyStore} from '@codebelt/classy-store';
import {devtools} from '@codebelt/classy-store/utils';

const authStore = createClassyStore(new AuthStore());
const todoStore = createClassyStore(new TodoStore());
const uiStore = createClassyStore(new UiStore());

devtools(authStore, {name: 'AuthStore'});
devtools(todoStore, {name: 'TodoStore'});
devtools(uiStore, {name: 'UiStore'});
```

Each store appears as a separate instance in the DevTools dropdown.

### On in development, off in production

By default `devtools()` connects only where `process.env.NODE_ENV` is not `'production'`: where Node or Bun can read it, or where a bundler replaced it in your code with its value. A page with no `process`, in which nothing replaced the expression, counts as production.

| Where it runs                                                                                                          | Default |
| ---------------------------------------------------------------------------------------------------------------------- | ------- |
| A development build or dev server that replaces `process.env.NODE_ENV` (Vite, Next.js, webpack, Bun, esbuild, Angular) | On      |
| Node, Bun or a test runner, with `NODE_ENV` unset or set to anything but `production`                                  | On      |
| A production build, in which the bundler replaces `process.env.NODE_ENV` with `'production'`                           | Off     |
| A bundle in which nothing replaced the expression and there is no `process`, such as a plain `<script type="module">`  | Off     |

The bundler decides the value. Vite's dev server and webpack's development mode set `development`. `vite build` sets `production`, even with `--mode development`, unless the shell or `.env.development` sets `NODE_ENV=development`. Angular's builder sets nothing itself, and esbuild under it uses `production` when it minifies, so `ng serve` and a development build are on and a production build is off.

The extension receives every state the store holds, and on a production page any installed extension can ask for it. So a store that holds secrets, such as tokens or personal data, passes `enabled: false`, and `enabled: true` turns DevTools on in a production build only on purpose:

```ts
devtools(counterStore, {
  name: 'CounterStore',
  enabled: import.meta.env.DEV,
});
```

When `enabled` is `false`, or is left out in production, `devtools()` returns an inert handle immediately. No DevTools connection or ongoing subscription is created. `import.meta.env.DEV` is a Vite example; use your application's build-time development flag in other environments.

### Conditional connection

Connect DevTools only when the extension is available:

```ts
const connection = devtools(counterStore, {name: 'CounterStore'});

// If the extension isn't installed, `connection.dispose()` does nothing.
// No errors, no warnings — the store works normally.
```

`devtools()` checks for `window.__REDUX_DEVTOOLS_EXTENSION__` internally. If it's not available (missing extension, SSR, Node.js), it returns an inert handle without throwing. The library reads that global through its own type and declares nothing on `Window`, so it cannot clash with other DevTools typings in your project.

### Late disposal on unmount (React)

```tsx
import {useEffect} from 'react';
import {devtools} from '@codebelt/classy-store/utils';

function App() {
  useEffect(() => {
    const connection = devtools(counterStore, {name: 'CounterStore'});
    return () => connection.dispose();
  }, []);

  return <Counter />;
}
```

## Time-Travel Details

When you click a previous entry in the DevTools timeline, the extension sends a message like:

```json
{
  "type": "DISPATCH",
  "payload": {"type": "JUMP_TO_ACTION", "actionId": 1},
  "state": "{\"count\": 0, \"step\": 1}"
}
```

`devtools()` keeps the snapshots it sent, up to `maxAge` of them (50 by default), under the id the extension gives each entry. A jump to one of them restores that snapshot exactly, so a `Date`, a class instance or a reactive collection keeps its type. A jump to an entry that is no longer kept, or that this session did not send, restores the JSON `state` instead: data, not class instances, and a `Date` comes back as its string. A nested store is restored in place, so it keeps its class and its methods; plain data is replaced. When `actionsDenylist` or `actionsAllowlist` is set, or a deny or allow list in the extension's own settings, the extension drops some entries and its ids no longer match the ones counted here, so every jump restores the JSON.

The restore makes the store's data fields match the state:

1. A data field missing from the state is deleted.
2. A field that still holds the same snapshot is left alone, so its subscribers and selectors stay quiet.
3. In a snapshot this session sent, an object that is still live is put back and restored in place, writing only what differs, so a nested store and every untouched row stay the objects they were. In a jump sent as JSON, a nested store, any other class instance, an object with functions or accessors of its own, and an object that something subscribes to (unless it is a row of a list) are restored in place, so they keep their class, methods and callbacks. A plain object or array is replaced by a new one, and stays the object it was where its data is the same, as for an unchanged row. An object the store holds at two places is entered once; the second place gets a new object where the JSON has other data for it.
4. An object that would refuse one of the writes, because it was frozen, sealed or given a read-only key, is replaced by a mutable copy of the state's value.
5. Getters, setters and methods of the prototype are skipped: a getter recomputes from the restored data, and no setter is called. A snapshot this session sent puts back a function held in a field by reference; a jump sent as JSON carries no functions, so it neither writes nor deletes a function field at any depth, and the arrow methods and callbacks of a store, and of a store it holds, stay.
6. JSON from the extension adds no field to the store itself that the store does not have; below it, a field the JSON has is added, as a copy would have it. A `__proto__` key is dropped at every depth, whichever message brought the state, `IMPORT_STATE` included.

The whole restore is one transaction. It is not sent back as an entry, but an edit made right after it, in the same tick, is. A restore that the store refuses, because the store itself was frozen or would refuse one of the writes, writes nothing and is logged with `console.error` as a `TypeError` with the code [`restore-locked`](./ERRORS.md#restore-locked); the panel then shows the entry it jumped to until the next entry arrives. A state that is not a JSON object changes nothing.

The panel's other buttons:

| Message           | What `devtools()` does                                                                  |
| ----------------- | --------------------------------------------------------------------------------------- |
| `RESET`           | Restores the state at `devtools()` time and starts the panel again from it              |
| `COMMIT`          | Starts the panel again from the current state; the store does not change                |
| `ROLLBACK`        | Restores the committed state the extension sends and starts the panel again             |
| `IMPORT_STATE`    | Restores the last state of the imported history and sends that history back             |
| `PAUSE_RECORDING` | Stops sending entries until it is pressed again; jumps and the other buttons still work |

After **Commit**, **Reset** or **Revert** while paused, the extension's button shows that it records, but the extension is still paused: press the button twice to record again. **Lock changes**, **Skip**, **Sweep** and **Dispatcher** have no effect on a store.

Persistence transforms apply only to storage restoration.

## Quick Reference

| What you want         | How to do it                                                   |
| --------------------- | -------------------------------------------------------------- |
| Connect a store       | `devtools(store, {name: 'MyStore'})`                           |
| Disconnect            | `const connection = devtools(...); connection.dispose()`       |
| Disable in production | The default; or `enabled: import.meta.env.DEV`                 |
| Multiple stores       | Call `devtools()` once per store with unique names             |
| Use without extension | Works safely — returns an inert handle if extension is missing |
