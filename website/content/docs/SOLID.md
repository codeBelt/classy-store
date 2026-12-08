---
title: "Solid 2"
description: "Use the adapter with Solid 2 and a live Solid owner."
---

The `/solid` adapter supports Solid 2 (`solid-js@^2.0.0`). Call
`useClassyStore(store)` in a component or a live `createRoot()`. It returns an
accessor for the store's current immutable snapshot:

```typescript
import {useClassyStore} from '@codebelt/classy-store/solid';

// Inside a component or live createRoot():
const state = useClassyStore(store); // () => Snapshot<typeof store>
```

The object you pass to `createClassyStore()` is the store's state, not a copy
of it: Solid's own `createStore()` leaves the object it is given untouched, but
a write through the store changes that object. Keep the proxy that
`createClassyStore()` returns, and read and write through it; a write made to
the object you passed in reaches no subscriber.

Install the runtime packages for a browser application:

```sh
npm install @codebelt/classy-store
npm install solid-js @solidjs/web
```

Keep `solid-js`, `@solidjs/web` and the compiler packages on the same version.
The repository example uses `@solidjs/vite-plugin@3.0.1`, which brings
`@solidjs/compiler@2.0.0`, and Vite `8.3.8`. The Vite plugin requires
Node.js 22.12 or later. Use `@solidjs/web` for DOM imports and
`jsxImportSource: "@solidjs/web"` in TypeScript configuration, and
`@solidjs/vite-plugin` as the Vite plugin.

## Inputs, computed values, and lists

Read immutable snapshots through the returned accessor in JSX or `createMemo`.
Write to the original store through actions in event handlers. The adapter
publishes whole snapshots; it does not expose React's selector or auto-tracking
options.

```tsx
import {createClassyStore} from '@codebelt/classy-store';
import {useClassyStore} from '@codebelt/classy-store/solid';
import {For} from '@solidjs/web';
import {createMemo, flush} from 'solid-js';

class FormStore {
  text = 'Hello';
  items = [{id: 1, label: 'First'}];

  get length() {
    return this.text.length;
  }
  setText(text: string) {
    this.text = text;
  }
  replaceItems() {
    this.items = [
      {id: 1, label: 'Updated'},
      {id: 2, label: 'Second'},
    ];
  }
}

// Shared state for this client-rendered example.
const formStore = createClassyStore(new FormStore());

export function Form() {
  const state = useClassyStore(formStore);
  const uppercase = createMemo(() => state().text.toUpperCase());

  function handleReset() {
    formStore.setText('Hello');
    flush();
    // Reactive reads and DOM bindings now reflect the mutation.
    console.log(uppercase());
  }

  return (
    <section>
      <label>
        Text
        <input
          value={state().text}
          onInput={(event) => formStore.setText(event.currentTarget.value)}
        />
      </label>
      <p>
        {uppercase()} ({state().length} characters)
      </p>
      <button type="button" onClick={handleReset}>
        Reset
      </button>
      <button type="button" onClick={() => formStore.replaceItems()}>
        Replace items
      </button>
      <ul>
        <For each={state().items} keyed={(item) => item.id}>
          {(item) => <li>{item().label}</li>}
        </For>
      </ul>
    </section>
  );
}
```

Solid 2's custom-key `For` callback receives an item **accessor**. A stable key
preserves the row's DOM when an immutable snapshot replaces the item object;
read `item().label` in JSX so its content updates too.

## Timing

The adapter forwards each store mutation to its internal Solid signal
synchronously, and the accessor takes the snapshot at its next read. Solid 2
then schedules its normal reactive updates, coalescing consecutive writes. The
adapter never calls `flush()` itself. A loop of direct writes outside a store
method still takes one snapshot at the next read; wrap it in `batch()` to tell
Solid once.

Use Solid's `flush()` after an action when imperative code needs updated
computed values or DOM immediately. Ordinary event handlers can let Solid apply
the updates normally. Avoid capturing snapshot fields at component setup time;
read them in JSX or a memo to retain reactivity.

Ordinary `subscribe(store, callback)` listeners remain microtask-batched.
Calling Solid's `flush()` does not flush these core listeners. Read
`snapshot(store)` when imperative code needs the current core state independently
of Solid's scheduler.

## Ownership and cleanup

Call `useClassyStore()` during component setup or inside a live `createRoot()`.
Calls without an owner, or with an already-disposed owner, throw before a
subscription is created. Unmounting the component or disposing its owner removes
the subscription. Nested roots follow Solid 2's parent-owned lifetime; independent
roots clean up independently. An accessor read after its owner was disposed
returns the last value it was told of.

For manual ownership, retain and call the root's disposer:

```typescript
import {createRoot, flush} from 'solid-js';
import {useClassyStore} from '@codebelt/classy-store/solid';

const session = createRoot((dispose) => ({
  state: useClassyStore(formStore),
  dispose,
}));

formStore.setText('Updated');
flush();
console.log(session.state().text);
session.dispose();
```

This integration pass covers client rendering, real inputs, computed values,
keyed lists, and owner cleanup. It does not establish Solid 2 streaming,
hydration, router, or async-transition compatibility.
