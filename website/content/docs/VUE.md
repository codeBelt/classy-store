---
title: "Vue 3"
description: "Read a reactive snapshot in Vue and update the store through actions."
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

```vue
<script setup lang="ts">
import {useClassyStore} from '@codebelt/classy-store/vue';
import {counter} from './counter';

const state = useClassyStore(counter);
</script>

<template>
  <button @click="counter.increment()">{{ state.count }}</button>
</template>
```

## Timing and cleanup

Vue's `useClassyStore(store)` returns a read-only ref. A store write marks the
ref as changed at once, and the snapshot is taken when the ref is next read, so
computed values are current immediately after an action and `await nextTick()`
waits for Vue's DOM update. Vue still batches rendering. A loop of direct
writes outside a store method marks the ref once per write and still takes one
snapshot at the next read; wrap the loop in `batch()` to tell Vue once.

Call the composable synchronously in `setup()` / `<script setup>` or inside
`effectScope().run()`; it throws [`vue-no-scope`](./ERRORS.md#vue-no-scope)
without an active scope, and stops subscribing when that scope is stopped. A
ref read after its scope stopped holds the last value it was told of.

The ref is typed `Readonly<Ref<Snapshot<T>>>`. It is a custom ref, not a
`shallowRef`, so `isShallow()` on it is `false`. A write to `.value` throws a
`TypeError` with the code [`vue-readonly`](./ERRORS.md#vue-readonly). Change
state through store methods. For inputs, use `:value` with an action in
`@input`, or a writable `computed` that reads the snapshot and writes through a
store action. Do not bind `v-model` directly to the ref or to readonly snapshot
fields.

In a server render (`renderToString`), the ref subscribes to nothing and reads
the store at every read, so a store shared by requests gains no listener, and a
write made in `onServerPrefetch` is rendered.

The Vue adapter supports Vue 3.2 through the rest of Vue 3 (`^3.2.0`). Its
return type uses only `Ref`, which Vue 3.2.0 exports.

[Runnable Vue example](https://github.com/codeBelt/classy-store/tree/main/examples/vue).
