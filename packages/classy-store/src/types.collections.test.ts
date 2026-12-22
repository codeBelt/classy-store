import {describe, expect, expectTypeOf, test} from 'bun:test';
import {
  ReactiveMap as ReactiveMapClass,
  ReactiveSet as ReactiveSetClass,
} from './collections/collections';
import type {
  ReactiveMap,
  ReactiveMapSnapshot,
  ReactiveSet,
  ReactiveSetSnapshot,
} from './collections/index';
import * as entry from './collections/index';
import {reactiveMap, reactiveSet} from './collections/index';
import type {Snapshot} from './index';
import {createClassyStore, snapshot} from './index';

// Type tests for `@codebelt/classy-store/collections`.
//
// A test under a `FINDING:` comment pins a type that looks like a bug or a
// surprise. It records that type; it does not endorse it.

/** The members of a class instance as one object type, keeping `readonly`. */
type Members<T> = {[K in keyof T]: T[K]};

type Todo = {done: boolean};
type TodoSnapshot = {readonly done: boolean};

describe('collections entry point types', () => {
  test('the entry exports the two factories as values, and the two classes as types only', () => {
    expectTypeOf<keyof typeof entry>().toEqualTypeOf<
      'reactiveMap' | 'reactiveSet'
    >();
    expect(Object.keys(entry).sort()).toEqual(['reactiveMap', 'reactiveSet']);
  });

  test('reactiveMap takes optional entries and returns a ReactiveMap of their key and value types', () => {
    expectTypeOf(reactiveMap).toEqualTypeOf<
      <K, V>(initial?: Iterable<[K, V]>) => ReactiveMap<K, V>
    >();
  });

  test('reactiveSet takes optional values and returns a ReactiveSet of their type', () => {
    expectTypeOf(reactiveSet).toEqualTypeOf<
      <T>(initial?: Iterable<T>) => ReactiveSet<T>
    >();
  });

  // FINDING: the backing array `_entries` is a public, writable member of the published type. Its `@internal` tag is a comment only: the declarations are built without stripInternal.
  test('ReactiveMap has the Map methods, a readonly size and its backing array', () => {
    expectTypeOf<Members<ReactiveMap<string, Todo>>>().toEqualTypeOf<{
      _entries: [string, Todo][];
      readonly size: number;
      get: (key: string) => Todo | undefined;
      has: (key: string) => boolean;
      set: (key: string, value: Todo) => ReactiveMap<string, Todo>;
      delete: (key: string) => boolean;
      clear: () => void;
      keys: () => IterableIterator<string>;
      values: () => IterableIterator<Todo>;
      entries: () => IterableIterator<[string, Todo]>;
      forEach: (
        callback: (
          value: Todo,
          key: string,
          map: ReactiveMap<string, Todo>,
        ) => void,
      ) => void;
      [Symbol.iterator]: () => IterableIterator<[string, Todo]>;
    }>();
  });

  // FINDING: the backing array `_items` is a public, writable member of the published type, for the same reason as `_entries`.
  test('ReactiveSet has the Set methods, a readonly size and its backing array', () => {
    expectTypeOf<Members<ReactiveSet<Todo>>>().toEqualTypeOf<{
      _items: Todo[];
      readonly size: number;
      has: (value: Todo) => boolean;
      add: (value: Todo) => ReactiveSet<Todo>;
      delete: (value: Todo) => boolean;
      clear: () => void;
      keys: () => IterableIterator<Todo>;
      values: () => IterableIterator<Todo>;
      entries: () => IterableIterator<[Todo, Todo]>;
      forEach: (
        callback: (value: Todo, key: Todo, set: ReactiveSet<Todo>) => void,
      ) => void;
      [Symbol.iterator]: () => IterableIterator<Todo>;
    }>();
  });

  test('the Snapshot of a collection is its snapshot type: read-only backing array, queries, no mutators (decision 45)', () => {
    type TodoMap = ReactiveMap<string, Todo>;
    type TodoSet = ReactiveSet<Todo>;

    expectTypeOf<Snapshot<TodoMap>>().toEqualTypeOf<
      ReactiveMapSnapshot<string, Todo>
    >();
    expectTypeOf<Snapshot<TodoSet>>().toEqualTypeOf<
      ReactiveSetSnapshot<Todo>
    >();
    expectTypeOf<Snapshot<TodoMap>['_entries']>().toEqualTypeOf<
      readonly (readonly [string, {readonly done: boolean}])[]
    >();
    expectTypeOf<Snapshot<TodoSet>['_items']>().toEqualTypeOf<
      readonly {readonly done: boolean}[]
    >();
    expectTypeOf<Snapshot<TodoMap>['get']>().toEqualTypeOf<
      (key: string) => {readonly done: boolean} | undefined
    >();
    expectTypeOf<keyof Snapshot<TodoMap>>().toEqualTypeOf<
      | '_entries'
      | 'size'
      | 'get'
      | 'has'
      | 'keys'
      | 'values'
      | 'entries'
      | 'forEach'
      | typeof Symbol.iterator
    >();
    expectTypeOf<keyof Snapshot<TodoSet>>().toEqualTypeOf<
      | '_items'
      | 'size'
      | 'has'
      | 'keys'
      | 'values'
      | 'entries'
      | 'forEach'
      | typeof Symbol.iterator
    >();

    const frozen = snapshot(
      createClassyStore({
        todos: reactiveMap<string, Todo>([['first', {done: false}]]),
        tags: reactiveSet<string>(['urgent']),
      }),
    );
    const first = frozen.todos.get('first');
    expectTypeOf(first).toEqualTypeOf<{readonly done: boolean} | undefined>();
    expect(first).toEqual({done: false});
    expect(() => {
      // @ts-expect-error The snapshot of a map has no set().
      frozen.todos.set('second', {done: true});
    }).toThrow(TypeError);
    expect(() => {
      // @ts-expect-error The snapshot of a map has no delete().
      frozen.todos.delete('first');
    }).toThrow(TypeError);
    expect(() => {
      // @ts-expect-error The snapshot of a map has no clear().
      frozen.todos.clear();
    }).toThrow(TypeError);
    expect(() => {
      // @ts-expect-error The snapshot of a set has no add().
      frozen.tags.add('later');
    }).toThrow(TypeError);
    expect(() => {
      // @ts-expect-error The backing array of a snapshot is read-only.
      frozen.tags._items.push('later');
    }).toThrow(TypeError);
  });

  test('ReactiveMapSnapshot has the queries and iterators of a map, over snapshots of its members', () => {
    expectTypeOf<
      Members<ReactiveMapSnapshot<{id: number}, Todo>>
    >().toEqualTypeOf<{
      readonly _entries: readonly (readonly [
        {readonly id: number},
        {readonly done: boolean},
      ])[];
      readonly size: number;
      get: (
        key: {id: number} | {readonly id: number},
      ) => {readonly done: boolean} | undefined;
      has: (key: {id: number} | {readonly id: number}) => boolean;
      keys: () => IterableIterator<{readonly id: number}>;
      values: () => IterableIterator<{readonly done: boolean}>;
      entries: () => IterableIterator<
        [{readonly id: number}, {readonly done: boolean}]
      >;
      forEach: (
        callback: (
          value: {readonly done: boolean},
          key: {readonly id: number},
          map: ReactiveMapSnapshot<{id: number}, Todo>,
        ) => void,
      ) => void;
      [Symbol.iterator]: () => IterableIterator<
        [{readonly id: number}, {readonly done: boolean}]
      >;
    }>();
  });

  test('ReactiveSetSnapshot has the queries and iterators of a set, over snapshots of its members', () => {
    expectTypeOf<ReactiveSetSnapshot<Todo>>().toEqualTypeOf<{
      readonly _items: readonly TodoSnapshot[];
      readonly size: number;
      has(value: Todo | TodoSnapshot): boolean;
      keys(): IterableIterator<TodoSnapshot>;
      values(): IterableIterator<TodoSnapshot>;
      entries(): IterableIterator<[TodoSnapshot, TodoSnapshot]>;
      forEach(
        callback: (
          value: TodoSnapshot,
          key: TodoSnapshot,
          set: ReactiveSetSnapshot<Todo>,
        ) => void,
      ): void;
      [Symbol.iterator](): IterableIterator<TodoSnapshot>;
    }>();
  });

  test('a subclass of a collection has the snapshot type of the collection it extends', () => {
    class Tags extends ReactiveSetClass<string> {
      label(): string {
        return [...this].join(', ');
      }
    }
    class Index extends ReactiveMapClass<string, number> {
      total(): number {
        return [...this.values()].reduce((sum, value) => sum + value, 0);
      }
    }

    expectTypeOf<Snapshot<Tags>>().toEqualTypeOf<ReactiveSetSnapshot<string>>();
    expectTypeOf<Snapshot<Index>>().toEqualTypeOf<
      ReactiveMapSnapshot<string, number>
    >();

    const tags = new Tags(['a', 'b']);
    const snap = snapshot(createClassyStore({tags}));
    expect(snap.tags.has('a')).toBe(true);
    expect(snap.tags.size).toBe(2);
  });

  test('a snapshot of a collection is accepted where its snapshot type is asked for', () => {
    const store = createClassyStore({
      todos: reactiveMap<string, Todo>([['first', {done: true}]]),
    });
    const count = (map: ReactiveMapSnapshot<string, Todo>) => map.size;

    expect(count(snapshot(store).todos)).toBe(1);
    expect(
      snapshot(store).todos.has(snapshot(store).todos._entries[0][0]),
    ).toBe(true);
  });
});
