import {describe, expect, it} from 'bun:test';
import {
  computed as angularComputed,
  Injector,
  runInInjectionContext,
} from '@angular/core';
import {createRoot as createSolidRoot} from 'solid-js';
import {computed, effectScope, watch} from 'vue';
import {getInternal} from '../core/core';
import {ClassyStore, snapshot, subscribe} from '../index';
import {injectClassyStore} from './angular/angular';
import {useClassyStore as useSolidStore} from './solid/solid';
import {toSvelteStore} from './svelte/svelte';
import {useClassyStore as useVueStore} from './vue/vue';

// A store of a class that extends `ClassyStore`, with the Vue, Svelte, Solid
// and Angular adapters (decision 11; `spike-classes-2.md`, V2). The React
// hooks are in `react/react.classyStore.test.tsx`.

class Counter extends ClassyStore {
  count = 0;
  items: string[] = [];
  ticks = 0;
  constructor(start = 0) {
    super();
    this.count = start;
  }
  get double() {
    return this.count * 2;
  }
  incTwice = () => {
    this.count++;
    this.count++;
  };
  add(text: string) {
    this.items.push(text);
    this.items.push(text);
  }
  startTimer() {
    setTimeout(() => {
      this.ticks++;
    }, 1);
  }
}

const listeners = (store: object) => {
  const internal = getInternal(store);
  return internal.syncListeners.size + internal.batchedListeners.size;
};
const wait = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

describe('a ClassyStore subclass with Vue', () => {
  it('gives the snapshot and its getter, follows an arrow method, a method and a timer, and cleans up', async () => {
    const store = new Counter(1);
    const scope = effectScope();
    const seen: number[] = [];
    const state = scope.run(() => {
      const ref = useVueStore(store);
      watch(ref, (value) => seen.push(value.count), {flush: 'sync'});
      return ref;
    });
    const doubled = scope.run(() => computed(() => state?.value.double));
    expect(state?.value).toBe(snapshot(store));
    expect(Object.isFrozen(state?.value)).toBe(true);
    expect(doubled?.value).toBe(2);
    store.incTwice();
    expect(seen).toEqual([3]);
    expect(doubled?.value).toBe(6);
    // Taken from the snapshot, the arrow method still writes the store.
    state?.value.incTwice();
    expect(store.count).toBe(5);
    expect(doubled?.value).toBe(10);
    store.add('x');
    expect(state?.value.items).toEqual(['x', 'x']);
    store.startTimer();
    await wait(10);
    expect(state?.value.ticks).toBe(1);
    scope.stop();
    expect(listeners(store)).toBe(0);
  });
});

describe('a ClassyStore subclass with Svelte', () => {
  it('delivers once per arrow call and per method, with the getter on each value', async () => {
    const store = new Counter();
    const values: {count: number; double: number}[] = [];
    const stop = toSvelteStore(store).subscribe((value) => {
      values.push({count: value.count, double: value.double});
    });
    expect(values).toEqual([{count: 0, double: 0}]);
    store.incTwice();
    expect(values).toEqual([
      {count: 0, double: 0},
      {count: 2, double: 4},
    ]);
    store.add('y');
    expect(values.length).toBe(3);
    store.startTimer();
    await wait(10);
    expect(values.length).toBe(4);
    stop();
    expect(listeners(store)).toBe(0);
  });
});

describe('a ClassyStore getter that calls an arrow helper, with Svelte', () => {
  it('delivers the new total on each value', () => {
    class Cart extends ClassyStore {
      items: number[] = [1, 2];
      sum = () => this.items.reduce((a, b) => a + b, 0);
      get total() {
        return this.sum();
      }
      add = (n: number) => {
        this.items.push(n);
      };
    }
    const cart = new Cart();
    const totals: number[] = [];
    const stop = toSvelteStore(cart).subscribe((value) => {
      totals.push(value.total);
    });
    cart.add(10);
    cart.add(5);
    expect(totals).toEqual([3, 13, 18]);
    stop();
  });
});

describe('a ClassyStore subclass with Solid', () => {
  it('reads the current snapshot, with the getter right before and after an arrow method, and cleans up with its owner', () => {
    const store = new Counter(2);
    let calls = 0;
    const stopSync = subscribe(store, () => calls++, {sync: true});
    const root = createSolidRoot((dispose) => ({
      state: useSolidStore(store),
      dispose,
    }));
    expect(root.state()).toBe(snapshot(store));
    expect(root.state().double).toBe(4);
    store.incTwice();
    expect(calls).toBe(1);
    expect(root.state().count).toBe(4);
    expect(root.state().double).toBe(8);
    root.dispose();
    stopSync();
    expect(listeners(store)).toBe(0);
  });
});

describe('a ClassyStore subclass with Angular', () => {
  it('a signal and a computed follow an arrow method and a timer, and the injector cleans up', async () => {
    const store = new Counter();
    const injector = Injector.create({providers: []});
    let calls = 0;
    const stopSync = subscribe(store, () => calls++, {sync: true});
    const state = runInInjectionContext(injector, () =>
      injectClassyStore(store),
    );
    const total = angularComputed(() => state().double + 1);
    expect(total()).toBe(1);
    store.incTwice();
    expect(calls).toBe(1);
    expect(state().count).toBe(2);
    expect(total()).toBe(5);
    store.startTimer();
    await wait(10);
    expect(state().ticks).toBe(1);
    injector.destroy();
    stopSync();
    expect(listeners(store)).toBe(0);
  });
});
