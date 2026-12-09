---
title: "Svelte 4 and 5"
description: "Use a Svelte readable store for rendering and write through store actions."
---

Create a store for a client-rendered counter.

```ts
// counter.ts
import {createClassyStore} from '@codebelt/classy-store';

class Counter {
  count = 0;

  increment() {
    this.count++;
  }
}

export const counter = createClassyStore(new Counter());
```

Read the snapshot inside the component and call the store method to update it.

```svelte
<script lang="ts">
  import {toSvelteStore} from '@codebelt/classy-store/svelte';
  import {counter} from './counter';

  const snap = toSvelteStore(counter);
</script>

<button onclick={() => counter.increment()}>{$snap.count}</button>
```

The component above uses Svelte 5 event syntax. In Svelte 4, use `on:click={() => counter.increment()}`.

The value is named `snap` because it is a snapshot: a frozen copy of the
store's state, which changes by being replaced. Write through `counter`, never
through `$snap`.

## Runes in Svelte 5

`toSvelteStore()` returns a Svelte store, and a store works in a component that
uses runes: `$snap` subscribes when the component is created and unsubscribes
when it is destroyed. Derive values from it with `$derived`, and read it in
`$effect`:

```svelte
<script lang="ts">
  import {toSvelteStore} from '@codebelt/classy-store/svelte';
  import {counter} from './counter';

  const snap = toSvelteStore(counter);
  const doubled = $derived($snap.count * 2);

  $effect(() => {
    console.log('count is now', $snap.count);
  });
</script>

<button onclick={() => counter.increment()}>{$snap.count} × 2 = {doubled}</button>
```

The `$` prefix works only at the top level of a component. In a `.svelte.ts`
module or a class, wrap the store with Svelte's `fromStore()` and read
`current`, which subscribes while an effect or a template reads it:

```ts
// counter.svelte.ts
import {toSvelteStore} from '@codebelt/classy-store/svelte';
import {fromStore} from 'svelte/store';
import {counter} from './counter';

export const counterSnap = fromStore(toSvelteStore(counter));
// In a component: {counterSnap.current.count}
```

Do not copy the store's state into `$state()`: the store already is the state,
and a copy stops following it.

## Timing and cleanup

Svelte's `toSvelteStore(store)` delivers the initial snapshot immediately and
notifies subscribers synchronously: after each direct write, and once after each store method or array operation. `$store` subscriptions
are cleaned up automatically when the component is destroyed; manual subscribers
must call the returned unsubscribe function. Snapshots are readonly: update the
original store or call its actions from input handlers instead of using
`bind:value` on snapshot fields. Ordinary core subscriptions use microtask
batching. In Svelte 4, native `$:` computed statements update before the next
render, while the store snapshot and its class getters are current during the
input event. Svelte 5's `$derived` reads are current immediately. The adapter
preserves each version's native rendering schedule.

A Svelte store must hand each subscriber the new value as soon as it changes,
so the adapter takes a snapshot for every notification. A loop of direct writes
outside a store method therefore takes one snapshot per write; wrap the loop in
`batch()` from `@codebelt/classy-store`, or move it into a store method, to take
one.

[Runnable Svelte example](https://github.com/codeBelt/classy-store/tree/main/examples/svelte).
