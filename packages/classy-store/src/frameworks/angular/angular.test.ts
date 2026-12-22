import {describe, expect, it, mock, spyOn} from 'bun:test';
import {
  computed,
  DestroyRef,
  Injector,
  inject,
  isSignal,
  runInInjectionContext,
} from '@angular/core';
import {createClassyStore, getInternal, subscribe} from '../../core/core';
import {snapshot} from '../../snapshot/snapshot';
import * as runtime from '../../storeRuntime';
import {injectClassyStore} from './angular';

const noContext =
  /^@codebelt\/classy-store \[angular-no-context\]: injectClassyStore\(\)$/;

function withInjector<T>(fn: () => T) {
  const injector = Injector.create({providers: []});
  try {
    return {
      result: runInInjectionContext(injector, fn),
      destroy: () => injector.destroy(),
    };
  } catch (error) {
    injector.destroy();
    throw error;
  }
}

function expectNoListeners(store: object) {
  expect(getInternal(store).syncListeners.size).toBe(0);
  expect(getInternal(store).batchedListeners.size).toBe(0);
}

describe('angular injectClassyStore', () => {
  it('rejects non-store objects', () => {
    expect(() => withInjector(() => injectClassyStore({count: 0}))).toThrow(
      /^@codebelt\/classy-store \[not-a-store\]$/,
    );
  });

  it('requires an injection context without leaking a listener', () => {
    const store = createClassyStore({count: 0});
    expect(() => injectClassyStore(store)).toThrow(noContext);
    expectNoListeners(store);
  });

  it('rejects a destroyed injector without leaking a listener', () => {
    const store = createClassyStore({count: 0});
    const injector = Injector.create({providers: []});
    runInInjectionContext(injector, () => {
      injector.destroy();
      expect(() => injectClassyStore(store)).toThrow(noContext);
    });
    expectNoListeners(store);
  });

  it('rejects an already-destroyed DestroyRef without leaking a listener', () => {
    const store = createClassyStore({count: 0});
    // A component's injector still hands out its DestroyRef after the view is
    // destroyed. Stand in for that injector: the root one refuses first.
    const onDestroy = mock(() => () => {});
    const viewInjector = {
      get: (token: unknown) =>
        token === DestroyRef ? {destroyed: true, onDestroy} : null,
    } as unknown as Injector;

    expect(() =>
      runInInjectionContext(viewInjector, () => injectClassyStore(store)),
    ).toThrow(
      /^@codebelt\/classy-store \[angular-no-context\]: injectClassyStore\(\)$/,
    );
    expect(onDestroy).not.toHaveBeenCalled();
    expectNoListeners(store);
  });

  it('returns a readonly signal with the current immutable snapshot', () => {
    const store = createClassyStore({count: 11, nested: {label: 'Initial'}});
    const {result: state, destroy} = withInjector(() =>
      injectClassyStore(store),
    );
    try {
      expect(isSignal(state)).toBe(true);
      expect('set' in state).toBe(false);
      expect(state()).toBe(snapshot(store));
      expect(Object.isFrozen(state())).toBe(true);
      expect(Object.isFrozen(state().nested)).toBe(true);
    } finally {
      destroy();
    }
  });

  it('updates signals and computed values immediately while ordinary subscribers batch', async () => {
    class Counter {
      count = 0;
      get doubled() {
        return this.count * 2;
      }
    }
    const store = createClassyStore(new Counter());
    const callback = mock(() => {});
    const stop = subscribe(store, callback);
    const {result: state, destroy} = withInjector(() =>
      injectClassyStore(store),
    );
    const total = computed(() => state().doubled + 1);
    try {
      expect(total()).toBe(1);
      store.count = 1;
      expect(state().count).toBe(1);
      expect(total()).toBe(3);
      store.count = 2;
      expect(total()).toBe(5);
      expect(callback).not.toHaveBeenCalled();
      await Promise.resolve();
      expect(callback).toHaveBeenCalledTimes(1);
    } finally {
      destroy();
      stop();
    }
  });

  it('cleans up independent consumers and reads current state on remount', async () => {
    const store = createClassyStore({count: 0});
    const first = withInjector(() => injectClassyStore(store));
    const second = withInjector(() => injectClassyStore(store));
    store.count = 1;
    first.destroy();
    try {
      store.count = 2;
      await Promise.resolve();
      expect(first.result().count).toBe(1);
      expect(second.result().count).toBe(2);
      expect(getInternal(store).syncListeners.size).toBe(1);
    } finally {
      second.destroy();
    }
    expectNoListeners(store);
    const remounted = withInjector(() => injectClassyStore(store));
    expect(remounted.result().count).toBe(2);
    remounted.destroy();
    expectNoListeners(store);
  });

  it('ignores callbacks copied before an earlier listener destroys the injector', async () => {
    const store = createClassyStore({count: 0});
    const injector = Injector.create({providers: []});
    const stop = subscribe(store, () => injector.destroy(), {sync: true});
    const state = runInInjectionContext(injector, () =>
      injectClassyStore(store),
    );
    try {
      store.count = 1;
      await Promise.resolve();
      expect(state().count).toBe(0);
    } finally {
      stop();
    }
    expectNoListeners(store);
  });

  it('ignores writes from an earlier destroy callback', async () => {
    const store = createClassyStore({count: 0});
    const {result: state, destroy} = withInjector(() => {
      inject(DestroyRef).onDestroy(() => {
        store.count = 1;
      });
      return injectClassyStore(store);
    });
    destroy();
    await Promise.resolve();
    expect(state().count).toBe(0);
    expectNoListeners(store);
  });

  it('keeps a store write made while a computed runs', () => {
    class Counter {
      count = 0;
      reads = 0;
      read() {
        this.reads += 1;
        return this.count;
      }
    }
    const store = createClassyStore(new Counter());
    const errors = spyOn(console, 'error').mockImplementation(() => {});
    const {result: state, destroy} = withInjector(() =>
      injectClassyStore(store),
    );
    try {
      const value = computed(() => store.read());
      expect(value()).toBe(0);
      expect(state().reads).toBe(1);
      expect(errors).not.toHaveBeenCalled();
    } finally {
      errors.mockRestore();
      destroy();
    }
  });

  it('works outside an injection context with an injector', () => {
    const store = createClassyStore({count: 0});
    const injector = Injector.create({providers: []});
    const state = injectClassyStore(store, {injector});
    store.count = 1;
    expect(state().count).toBe(1);
    expect(getInternal(store).syncListeners.size).toBe(1);
    injector.destroy();
    expectNoListeners(store);
    store.count = 2;
    expect(state().count).toBe(1);
  });

  it('refuses a destroyed injector given as an option, with angular-no-context', () => {
    const store = createClassyStore({count: 0});
    const injector = Injector.create({providers: []});
    injector.destroy();
    expect(() => injectClassyStore(store, {injector})).toThrow(noContext);
    expectNoListeners(store);
  });

  it('builds one snapshot at the read after many direct writes', () => {
    const store = createClassyStore({rows: [0, 0, 0, 0, 0]});
    const {result: state, destroy} = withInjector(() =>
      injectClassyStore(store),
    );
    const doubled = computed(() => state().rows.map((row) => row * 2));
    expect(doubled()).toEqual([0, 0, 0, 0, 0]);
    const taken = spyOn(runtime, 'snapshot');
    try {
      for (let index = 0; index < 100; index++) store.rows[index % 5] = index;
      expect(taken).not.toHaveBeenCalled();
      expect(doubled()).toEqual([190, 192, 194, 196, 198]);
      expect(state()).toBe(snapshot(store));
      expect(taken).toHaveBeenCalledTimes(2);
    } finally {
      taken.mockRestore();
      destroy();
    }
  });

  it('holds the last delivered value when read after destroy', () => {
    const store = createClassyStore({count: 0});
    const {result: state, destroy} = withInjector(() =>
      injectClassyStore(store),
    );
    store.count = 1;
    destroy();
    store.count = 2;
    expect(state().count).toBe(1);
    expect(state()).toBe(state());
    expectNoListeners(store);
  });
});
