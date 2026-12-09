import {describe, expect, expectTypeOf, test} from 'bun:test';
import type {Ref} from 'vue';
import * as entry from './frameworks/vue/vue';
import {useClassyStore} from './frameworks/vue/vue';
import type {Snapshot} from './index';

// Type tests for `@codebelt/classy-store/vue`. The composable is never called
// here: each assertion reads the type of the composable itself.

type Counter = {count: number; nested: {label: string}};

describe('vue entry point types', () => {
  test('the entry exports one value, useClassyStore', () => {
    expectTypeOf<keyof typeof entry>().toEqualTypeOf<'useClassyStore'>();
    expect(Object.keys(entry)).toEqual(['useClassyStore']);
  });

  test('useClassyStore accepts any object and returns a read-only Ref of its Snapshot', () => {
    expectTypeOf(useClassyStore).toEqualTypeOf<
      <T extends object>(proxyStore: T) => Readonly<Ref<Snapshot<T>>>
    >();
  });

  // Decision 38: the ref is read-only, as the Angular adapter's Signal is.
  test('the ref holds a deeply readonly value and is itself typed as read-only', () => {
    type CounterSnapshot = {
      readonly count: number;
      readonly nested: {readonly label: string};
    };

    expectTypeOf(useClassyStore<Counter>).toEqualTypeOf<
      (proxyStore: Counter) => Readonly<Ref<CounterSnapshot, CounterSnapshot>>
    >();
    type CounterRef = ReturnType<typeof useClassyStore<Counter>>;
    expectTypeOf<CounterRef['value']>().toEqualTypeOf<CounterSnapshot>();
    const write = (ref: CounterRef, value: CounterSnapshot) => {
      // @ts-expect-error The ref is read-only; a write throws vue-readonly.
      ref.value = value;
    };
    expect(typeof write).toBe('function');
  });
});
