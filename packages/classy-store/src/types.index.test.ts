import {describe, expect, expectTypeOf, test} from 'bun:test';
import type {Snapshot, SubscribeOptions} from './index';
import * as entry from './index';
import {createClassyStore, snapshot, subscribe} from './index';

// Type tests for the main entry, `@codebelt/classy-store`. `batch`,
// `shallowEqual` and `PROXYABLE` are asserted in types.exports.test.ts, and
// callable snapshot members in types.snapshot.test.ts.
//
// A test under a `FINDING:` comment pins a type that looks like a bug or a
// surprise. It records that type; it does not endorse it.

describe('main entry point types', () => {
  test('the entry exports seven values and no others', () => {
    expectTypeOf<keyof typeof entry>().toEqualTypeOf<
      | 'batch'
      | 'ClassyStore'
      | 'createClassyStore'
      | 'PROXYABLE'
      | 'shallowEqual'
      | 'snapshot'
      | 'subscribe'
    >();
    expect(Object.keys(entry).sort()).toEqual([
      'ClassyStore',
      'PROXYABLE',
      'batch',
      'createClassyStore',
      'shallowEqual',
      'snapshot',
      'subscribe',
    ]);
  });

  test('createClassyStore accepts any object and returns it under its own type', () => {
    expectTypeOf(createClassyStore).toEqualTypeOf<
      <T extends object>(instance: T) => T
    >();
  });

  test('snapshot accepts any object and returns the Snapshot of its type', () => {
    expectTypeOf(snapshot).toEqualTypeOf<
      <T extends object>(proxyStore: T) => Snapshot<T>
    >();
  });

  test('subscribe takes an object, a callback and optional options, and returns an unsubscribe function', () => {
    expectTypeOf(subscribe).toEqualTypeOf<
      (
        proxy: object,
        callback: () => void,
        options?: SubscribeOptions,
      ) => () => void
    >();
  });

  test('SubscribeOptions has one optional boolean field, sync', () => {
    expectTypeOf<SubscribeOptions>().toEqualTypeOf<{sync?: boolean}>();
  });

  test('Snapshot makes objects and arrays deeply readonly and leaves leaf types as they are', () => {
    type State = {
      count: number;
      label: string | null;
      nested: {flag: boolean};
      rows: {id: number}[];
      optional?: {id: number};
      when: Date;
      pattern: RegExp;
      failure: Error;
      lookup: Map<string, {id: number}>;
      seen: Set<{id: number}>;
      weakLookup: WeakMap<object, {id: number}>;
      weakSeen: WeakSet<object>;
      pending: Promise<{id: number}>;
      tag: symbol;
      big: bigint;
      rename: (label: string) => void;
    };

    expectTypeOf<Snapshot<State>>().toEqualTypeOf<{
      readonly count: number;
      readonly label: string | null;
      readonly nested: {readonly flag: boolean};
      readonly rows: readonly {readonly id: number}[];
      readonly optional?: {readonly id: number};
      readonly when: Date;
      readonly pattern: RegExp;
      readonly failure: Error;
      readonly lookup: Map<string, {id: number}>;
      readonly seen: Set<{id: number}>;
      readonly weakLookup: WeakMap<object, {id: number}>;
      readonly weakSeen: WeakSet<object>;
      readonly pending: Promise<{id: number}>;
      readonly tag: symbol;
      readonly big: bigint;
      readonly rename: (label: string) => void;
    }>();
  });

  test('Snapshot keeps a tuple a readonly tuple, with its positions and length (decision 45)', () => {
    expectTypeOf<Snapshot<{pair: [string, number]}>>().toEqualTypeOf<{
      readonly pair: readonly [string, number];
    }>();
    expectTypeOf<Snapshot<[string, number]>['length']>().toEqualTypeOf<2>();
    expectTypeOf<
      '2' extends keyof Snapshot<[string, number]> ? true : false
    >().toEqualTypeOf<false>();
    expectTypeOf<Snapshot<[id: string, {done: boolean}]>>().toEqualTypeOf<
      readonly [id: string, {readonly done: boolean}]
    >();
  });

  test('Snapshot keeps the optional and rest elements of a tuple', () => {
    expectTypeOf<Snapshot<[string, number?]>>().toEqualTypeOf<
      readonly [string, number?]
    >();
    expectTypeOf<Snapshot<[string, ...{id: number}[]]>>().toEqualTypeOf<
      readonly [string, ...{readonly id: number}[]]
    >();
  });

  test('Snapshot of an array of objects is a readonly array of their snapshots', () => {
    expectTypeOf<Snapshot<{id: number}[]>>().toEqualTypeOf<
      readonly {readonly id: number}[]
    >();
    expectTypeOf<Snapshot<readonly string[]>>().toEqualTypeOf<
      readonly string[]
    >();
  });

  test('a position past the end of a snapshot tuple is a type error', () => {
    const snap = snapshot(
      createClassyStore({pair: ['a', 1] as [string, number]}),
    );
    expect(snap.pair.length).toBe(2);
    expect(snap.pair[0]).toBe('a');
    // @ts-expect-error A tuple snapshot has no third position.
    expect(snap.pair[2]).toBeUndefined();
  });
});
