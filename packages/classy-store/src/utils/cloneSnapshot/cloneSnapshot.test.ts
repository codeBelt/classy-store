import {describe, expect, it} from 'bun:test';
import {createClassyStore} from '../../core/core';
import {snapshot} from '../../snapshot/snapshot';
import {PROXYABLE} from '../internal/internal';
import {cloneSnapshotValue, restoreValue} from './cloneSnapshot';

describe('cloneSnapshotValue', () => {
  it('copies frozen graphs without losing aliases, symbols, or opaque leaves', () => {
    const symbol = Symbol('metadata');
    const date = new Date('2026-01-01');
    const map = new Map([['key', 'value']]);
    const method = () => 'value';
    const shared = Object.freeze({count: 1});
    const source = Object.create(null);
    Object.defineProperties(source, {
      first: {value: shared, enumerable: true},
      second: {value: shared, enumerable: false},
      date: {value: date, enumerable: true},
      map: {value: map, enumerable: true},
      method: {value: method, enumerable: true},
      [symbol]: {value: shared, enumerable: true},
    });
    Object.freeze(source);

    const clone = cloneSnapshotValue(source, new WeakMap()) as typeof source;

    expect(Object.getPrototypeOf(clone)).toBeNull();
    expect(clone.first).not.toBe(shared);
    expect(clone.first).toBe(clone.second);
    expect(clone[symbol]).toBe(clone.first);
    expect(clone.date).toBe(date);
    expect(clone.map).toBe(map);
    expect(clone.method).toBe(method);
    expect(Object.getOwnPropertyDescriptor(clone, 'second')).toMatchObject({
      enumerable: false,
      configurable: true,
      writable: true,
    });
    clone.first.count = 2;
    expect(shared.count).toBe(1);
  });

  it('copies a field named length of a plain object, and passes primitives through', () => {
    const source = Object.freeze({length: 3, name: 'list'});

    const clone = cloneSnapshotValue(source, new WeakMap());

    expect(clone).toEqual({length: 3, name: 'list'});
    expect(cloneSnapshotValue(5, new WeakMap())).toBe(5);
    expect(cloneSnapshotValue(null, new WeakMap())).toBeNull();
  });

  it('retains cycles without linking the copy back to the source', () => {
    const source: {count: number; self?: unknown} = {count: 1};
    source.self = source;
    Object.freeze(source);

    const clone = cloneSnapshotValue(source, new WeakMap()) as typeof source;

    expect(clone).not.toBe(source);
    expect(clone.self).toBe(clone);
    clone.count = 2;
    expect(source.count).toBe(1);
  });

  it('preserves sparse array holes, trailing length, and custom properties', () => {
    const symbol = Symbol('metadata');
    const source = new Array<{count: number}>(5);
    source[2] = Object.freeze({count: 1});
    Object.defineProperty(source, symbol, {value: source[2]});
    Object.freeze(source);

    const clone = cloneSnapshotValue(source, new WeakMap()) as typeof source;

    expect(clone).toHaveLength(5);
    expect(0 in clone).toBe(false);
    expect(1 in clone).toBe(false);
    expect(2 in clone).toBe(true);
    expect(4 in clone).toBe(false);
    expect(Reflect.get(clone, symbol)).toBe(clone[2]);
    clone[2].count = 2;
    clone.push({count: 3});
    expect(source[2].count).toBe(1);
    expect(source).toHaveLength(5);
  });

  it('restores own getters and setters when cloning a nested snapshot', () => {
    const store = createClassyStore({
      record: {
        count: 2,
        get value() {
          return this.count;
        },
        set value(n: number) {
          this.count = n;
        },
      },
    });
    const old = snapshot(store);
    const record = cloneSnapshotValue(
      old.record,
      new WeakMap(),
    ) as typeof store.record;
    record.value = 5;
    expect(record.count).toBe(5);
    expect(record.value).toBe(5);
    expect(old.record.value).toBe(2);
  });

  it('leaves a cloned accessor removable and replaceable', () => {
    const store = createClassyStore({
      record: {
        count: 2,
        get value() {
          return this.count;
        },
      },
    });
    const clone = () =>
      cloneSnapshotValue(snapshot(store).record, new WeakMap()) as {
        count: number;
        value?: number;
      };

    const replaced = clone();
    Object.defineProperty(replaced, 'value', {value: 9, writable: true});
    expect(replaced.value).toBe(9);

    const removed = clone();
    expect(delete removed.value).toBe(true);
    expect('value' in removed).toBe(false);
  });

  it('restores live prototype getters from memoized snapshots', () => {
    class Profile {
      static [PROXYABLE] = true;
      name = 'Alice';

      get greeting() {
        return `Hello, ${this.name}`;
      }
    }
    const store = createClassyStore(new Profile());
    const previous = snapshot(store);
    expect(previous.greeting).toBe('Hello, Alice');

    const clone = cloneSnapshotValue(previous, new WeakMap()) as Profile;
    clone.name = 'Alicia';

    expect(clone).toBeInstanceOf(Profile);
    expect(Object.getPrototypeOf(clone)).toBe(Profile.prototype);
    expect(clone.greeting).toBe('Hello, Alicia');
    expect(previous.greeting).toBe('Hello, Alice');
  });

  it('preserves frozen custom accessors that override prototype getters', () => {
    class Profile {
      static [PROXYABLE] = true;
      name = 'Alice';

      get greeting() {
        return `Hello, ${this.name}`;
      }
    }
    const source = new Profile();
    Object.defineProperty(source, 'greeting', {
      get(this: Profile) {
        return `Welcome, ${this.name}`;
      },
      enumerable: true,
      configurable: true,
    });
    Object.freeze(source);

    const clone = cloneSnapshotValue(source, new WeakMap()) as Profile;
    clone.name = 'Alicia';

    expect(clone.greeting).toBe('Welcome, Alicia');
    expect(source.greeting).toBe('Welcome, Alice');
  });

  it('preserves the prototype of custom array values', () => {
    class Names extends Array<string> {
      get firstName() {
        return this[0];
      }
    }
    const source = new Names('Alice');
    Object.freeze(source);

    const clone = cloneSnapshotValue(source, new WeakMap()) as Names;

    expect(clone).toBeInstanceOf(Names);
    clone[0] = 'Alicia';
    expect(clone.firstName).toBe('Alicia');
    expect(source.firstName).toBe('Alice');
  });

  it('returns the value a caller put in the map, also for one that is not proxyable', () => {
    class Node {
      self?: Node;
    }
    const source = new Node();
    source.self = source;
    Object.freeze(source);
    const stand = {};
    const clones = new WeakMap<object, object>([[source, stand]]);

    expect(cloneSnapshotValue(source, clones)).toBe(stand);
    expect(cloneSnapshotValue(source, new WeakMap())).toBe(source);
  });

  it('keeps an own `__proto__` key of a snapshot, and drops it only from data from outside', () => {
    const parse = () => JSON.parse('{"__proto__": {"x": 1}, "a": 1}') as object;
    const store = createClassyStore({data: parse()});
    const snap = snapshot(store).data;
    expect(Object.hasOwn(snap, '__proto__')).toBe(true);

    const kept = cloneSnapshotValue(snap, new WeakMap()) as object;
    const dropped = restoreValue(
      parse(),
      undefined,
      new WeakMap(),
      true,
    ) as object;

    expect(Object.hasOwn(kept, '__proto__')).toBe(true);
    expect(Object.hasOwn(dropped, '__proto__')).toBe(false);
    expect(dropped).toEqual({a: 1});
  });
});
