import {describe, expect, it, mock, spyOn} from 'bun:test';
import {
  computed,
  createApp,
  createSSRApp,
  defineComponent,
  effectScope,
  h,
  isShallow,
  nextTick,
  onServerPrefetch,
  watch,
} from 'vue';
import {renderToString} from 'vue/server-renderer';
import {createClassyStore, getInternal, subscribe} from '../../core/core';
import {snapshot} from '../../snapshot/snapshot';
import * as runtime from '../../storeRuntime';
import {useClassyStore} from './vue';

/** A component's setup that shows the count of `store`. */
function useCountView(store: {count: number}, prefetch?: () => void) {
  const state = useClassyStore(store);
  if (prefetch) onServerPrefetch(prefetch);
  return {state, render: () => h('p', state.value.count)};
}

function renderCount(store: {count: number}, prefetch?: () => void) {
  const app = createSSRApp(
    defineComponent({setup: () => useCountView(store, prefetch).render}),
  );
  return renderToString(app);
}

describe('vue useClassyStore', () => {
  it('throws when given a non-store object', () => {
    const scope = effectScope();
    try {
      scope.run(() =>
        expect(() => useClassyStore({count: 0})).toThrow(
          /^@codebelt\/classy-store \[not-a-store\]$/,
        ),
      );
    } finally {
      scope.stop();
    }
  });

  it('rejects calls without an active scope before subscribing', () => {
    const store = createClassyStore({count: 0});
    expect(() => useClassyStore(store)).toThrow(
      /^@codebelt\/classy-store \[vue-no-scope\]: useClassyStore\(\)$/,
    );
    expect(getInternal(store).syncListeners.size).toBe(0);
    expect(getInternal(store).batchedListeners.size).toBe(0);
  });

  it('rejects calls after the current scope has stopped', () => {
    const store = createClassyStore({count: 0});
    const scope = effectScope();
    scope.run(() => {
      scope.stop();
      expect(() => useClassyStore(store)).toThrow(
        /^@codebelt\/classy-store \[vue-no-scope\]: useClassyStore\(\)$/,
      );
    });
    expect(getInternal(store).syncListeners.size).toBe(0);
    expect(getInternal(store).batchedListeners.size).toBe(0);
  });

  it('returns a custom ref, not a shallow one, containing the current immutable snapshot', () => {
    const store = createClassyStore({count: 5, nested: {label: 'Initial'}});
    const scope = effectScope();
    try {
      const state = scope.run(() => useClassyStore(store));
      expect(isShallow(state)).toBe(false);
      expect(state?.value).toBe(snapshot(store));
      expect(Object.isFrozen(state?.value)).toBe(true);
      expect(Object.isFrozen(state?.value.nested)).toBe(true);
    } finally {
      scope.stop();
    }
  });

  it('updates refs and computed values synchronously while Vue watchers and core subscriptions batch', async () => {
    const store = createClassyStore({count: 0});
    const scope = effectScope();
    const coreCallback = mock(() => {});
    const stopCore = subscribe(store, coreCallback);
    const watcher = mock(() => {});
    const result = scope.run(() => {
      const state = useClassyStore(store);
      watch(state, watcher);
      return {state, doubled: computed(() => state.value.count * 2)};
    });
    if (!result) throw new Error('Missing scope result');
    try {
      store.count = 1;
      expect(result.state.value.count).toBe(1);
      expect(result.doubled.value).toBe(2);
      store.count = 2;
      expect(result.state.value.count).toBe(2);
      expect(result.doubled.value).toBe(4);
      expect(coreCallback).not.toHaveBeenCalled();
      expect(watcher).not.toHaveBeenCalled();
      await nextTick();
      expect(coreCallback).toHaveBeenCalledTimes(1);
      expect(watcher).toHaveBeenCalledTimes(1);
    } finally {
      scope.stop();
      stopCore();
    }
  });

  it('flushes Vue post effects after a single nextTick following a store mutation', async () => {
    const store = createClassyStore({count: 0});
    const scope = effectScope();
    const rendered: number[] = [];
    scope.run(() => {
      const state = useClassyStore(store);
      watch(state, (value) => rendered.push(value.count), {flush: 'post'});
    });
    try {
      store.count = 1;
      await nextTick();
      expect(rendered).toEqual([1]);
    } finally {
      scope.stop();
    }
  });

  it('cleans up each scope independently and reads fresh state on remount', async () => {
    const store = createClassyStore({count: 0});
    const firstScope = effectScope();
    const secondScope = effectScope();
    const first = firstScope.run(() => useClassyStore(store));
    const second = secondScope.run(() => useClassyStore(store));
    if (!first || !second) throw new Error('Missing scope result');
    try {
      store.count = 1;
      firstScope.stop();
      firstScope.stop();
      store.count = 2;
      await nextTick();
      expect(first.value.count).toBe(1);
      expect(second.value.count).toBe(2);
    } finally {
      firstScope.stop();
      secondScope.stop();
    }
    expect(getInternal(store).syncListeners.size).toBe(0);
    expect(getInternal(store).batchedListeners.size).toBe(0);
    const remountedScope = effectScope();
    try {
      const remounted = remountedScope.run(() => useClassyStore(store));
      expect(remounted?.value.count).toBe(2);
    } finally {
      remountedScope.stop();
    }
  });

  it('does not update a ref whose scope is stopped during the same notification', async () => {
    const store = createClassyStore({count: 0});
    const scope = effectScope();
    const stop = subscribe(store, () => scope.stop(), {sync: true});
    const state = scope.run(() => useClassyStore(store));
    try {
      store.count = 1;
      await nextTick();
      expect(state?.value.count).toBe(0);
    } finally {
      scope.stop();
      stop();
    }
    expect(getInternal(store).syncListeners.size).toBe(0);
    expect(getInternal(store).batchedListeners.size).toBe(0);
  });

  it('builds one snapshot at the read after many direct writes', () => {
    const store = createClassyStore({rows: [0, 0, 0, 0, 0]});
    const scope = effectScope();
    const state = scope.run(() => useClassyStore(store));
    const taken = spyOn(runtime, 'snapshot');
    try {
      for (let index = 0; index < 100; index++) store.rows[index % 5] = index;
      expect(taken).not.toHaveBeenCalled();
      expect(state?.value.rows).toEqual([95, 96, 97, 98, 99]);
      expect(state?.value).toBe(snapshot(store));
      expect(taken).toHaveBeenCalledTimes(2);
    } finally {
      taken.mockRestore();
      scope.stop();
    }
  });

  it('holds the last delivered value when read after its scope stopped', () => {
    const store = createClassyStore({count: 0});
    const scope = effectScope();
    const state = scope.run(() => useClassyStore(store));
    store.count = 1;
    scope.stop();
    store.count = 2;
    expect(state?.value.count).toBe(1);
    expect(state?.value).toBe(state?.value);
    expect(getInternal(store).syncListeners.size).toBe(0);
  });

  it('refuses a write to the ref with a TypeError and the code vue-readonly', () => {
    const store = createClassyStore({count: 0});
    const scope = effectScope();
    const state = scope.run(() => useClassyStore(store));
    if (!state) throw new Error('Missing scope result');
    try {
      expect(() => {
        (state as {value: unknown}).value = {count: 99};
      }).toThrow(new TypeError('@codebelt/classy-store [vue-readonly]'));
      expect(() => {
        (state as {value: unknown}).value = {count: 99};
      }).toThrow(TypeError);
      expect(state.value.count).toBe(0);
      expect(store.count).toBe(0);
    } finally {
      scope.stop();
    }
  });

  it('leaves no listener after server renders', async () => {
    const store = createClassyStore({count: 3});
    for (let render = 0; render < 3; render++) {
      expect(await renderCount(store)).toBe('<p>3</p>');
      expect(getInternal(store).syncListeners.size).toBe(0);
      expect(getInternal(store).batchedListeners.size).toBe(0);
    }
  });

  it('renders a write made in onServerPrefetch', async () => {
    const store = createClassyStore({count: 0});
    const html = await renderCount(store, async () => {
      await Promise.resolve();
      store.count = 5;
    });
    expect(html).toBe('<p>5</p>');
    expect(getInternal(store).syncListeners.size).toBe(0);
  });

  it('subscribes inside a component mounted on the client', () => {
    const store = createClassyStore({count: 0});
    let state: {readonly value: {readonly count: number}} | undefined;
    const app = createApp(
      defineComponent({
        setup: () => {
          const view = useCountView(store);
          state = view.state;
          return view.render;
        },
      }),
    );
    app.mount(document.createElement('div'));
    try {
      expect(getInternal(store).syncListeners.size).toBe(1);
      store.count = 4;
      expect(state?.value.count).toBe(4);
    } finally {
      app.unmount();
    }
    expect(getInternal(store).syncListeners.size).toBe(0);
  });
});
