# 0048. The renders of an auto-tracked hook share one map of reads

- **Status:** Accepted
- **Date:** 2026-12-22
- **Kind:** bug
- **Label:** Before 1.0: a component kept showing old data
- **Changes documented behaviour:** yes

## Context

`useClassyStore(store)` without a selector gave every render a read map of
its own, seeded from the reads of committed renders, while all renders shared
the tracking proxies, so that `memo` and hook dependencies work. A proxy writes
into the map it was given last. A review by a reader who had not written the
code found four ways in which a read then went to a map that no longer
counted, or came too late, and the component kept showing old data with no
error:

- Under `StrictMode` in React 19, the second render pass reuses what the first
  one memoized. The reads inside a `useMemo`, or inside a list the React
  Compiler caches, sat in the map of the first pass. With the compiler this is
  the most ordinary list component there is.
- A child that opened after its parent had rendered again read through a proxy
  that still wrote into the map of the earlier render. Production builds too.
- A child read a new field while a transition of its parent was pending: the
  pending render had pointed the shared proxies at its own map. Production too.
- A field changed while nothing read it, so the component was rightly not
  rendered. A child then opened and read it on the older snapshot, and showed
  the old value until the next change it followed. Production too.

## Decision

- The hook has one read map for its lifetime, keyed weakly by the snapshot
  object a read was made on. Every render and every proxy uses it.
- While the committed render shows a snapshot the store has moved on from, a
  read through a tracking proxy asks React to compare once more, in a
  microtask, once per task.
- A read by a render that React abandoned is kept with the others. It can cost
  a render that was not needed. The snapshot object that replaces it starts
  with no reads, so it does so once.

## Alternatives considered

### Proxies per render

Each render would own its proxies and its reads. An unchanged row would then be
a new value on every render, and `memo`, `useMemo` and effect dependencies on
it would never hold.

### Keep the maps apart and copy late reads across

The map cannot tell who reads through a shared proxy: a memoized child on
screen, or a render that will be thrown away. Any rule that drops a read can
drop one that counts.

### Tell people to call the hook in every child

It works, and other libraries ask for it. The documentation promised the
opposite, and nothing would report the mistake.

## Consequences

- An abandoned render can cost one extra render, where it cost none. Three
  tests that asserted none now assert one, and none after it.
- `WeakRef` is no longer used by auto-tracking.
- The unit tests cover the four cases, a deferred list, a swapped store and an
  unmount before the comparison. The compiler suite gains a list with rows that
  open, with and without `StrictMode`, on React 18.0, 18.3, 19.0 and 19.3. The
  four cases were run in Chromium in development and production, with and
  without the compiler and `StrictMode`.
- A selector is unaffected: it returns values, not tracking proxies.
