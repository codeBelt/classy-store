import {describe, expect, it} from 'bun:test';
import {createClassyStore} from './core';

/**
 * Decision 7: a getter that asks `key in this` records a dependency on the
 * key, and one that lists the keys of `this` (`Object.keys`, `for...in`,
 * `Object.entries`, a spread) records a counter of the node's key set. Both
 * are dependencies of the one shape of decision 10. Outside a getter the two
 * traps answer what the raw object answers. An own-property check
 * (`Object.hasOwn`, `hasOwnProperty`, `Object.getOwnPropertyDescriptor`)
 * inside a getter is not tracked in 1.0.
 */

function createBag() {
  const runs = {has: 0, keys: 0, forIn: 0, spread: 0};
  class Bag {
    a = 1;
    b?: number = 2;
    declare c?: number;

    get hasB() {
      runs.has++;
      return 'b' in this;
    }

    get keys() {
      runs.keys++;
      return Object.keys(this);
    }

    get forIn() {
      runs.forIn++;
      const keys: string[] = [];
      for (const key in this) keys.push(key);
      return keys;
    }

    get spread() {
      runs.spread++;
      return Object.keys({...this}).length;
    }
  }
  return {store: createClassyStore(new Bag()), runs};
}

describe('a getter that asks `key in this`', () => {
  it('answers again after the key is deleted and added back', () => {
    const {store, runs} = createBag();
    expect(store.hasB).toBe(true);

    delete store.b;
    expect(store.hasB).toBe(false);

    store.b = 3;
    expect(store.hasB).toBe(true);
    expect(runs.has).toBe(3);
  });

  it('is not run again after a write to another key', () => {
    const {store, runs} = createBag();
    expect(store.hasB).toBe(true);

    store.a = 5;
    store.c = 6;

    expect(store.hasB).toBe(true);
    expect(runs.has).toBe(1);
  });

  it('sees a key that was missing when it ran', () => {
    let runs = 0;
    const store = createClassyStore<{a: number; c?: number; hasC: boolean}>({
      a: 1,
      get hasC() {
        runs++;
        return 'c' in this;
      },
    });
    expect(store.hasC).toBe(false);
    store.a = 2;
    expect(store.hasC).toBe(false);
    expect(runs).toBe(1);

    store.c = undefined;
    expect(store.hasC).toBe(true);
    expect(runs).toBe(2);
  });

  it('answers true for another getter without running it', () => {
    let inner = 0;
    class Model {
      n = 1;

      get double() {
        inner++;
        return this.n * 2;
      }

      get hasDouble() {
        return 'double' in this;
      }
    }
    const store = createClassyStore(new Model());
    expect(store.hasDouble).toBe(true);
    store.n = 2;
    expect(store.hasDouble).toBe(true);
    expect(inner).toBe(0);
  });

  it('reads the key it asked for afterwards, and follows that value', () => {
    class Model {
      b?: number = 1;

      get described() {
        return 'b' in this ? `b=${this.b}` : 'none';
      }
    }
    const store = createClassyStore(new Model());
    expect(store.described).toBe('b=1');
    store.b = 2;
    expect(store.described).toBe('b=2');
    delete store.b;
    expect(store.described).toBe('none');
  });
});

describe('a getter that lists the keys of `this`', () => {
  it('follows a key added and a key deleted, with Object.keys, for...in and a spread', () => {
    const {store, runs} = createBag();
    expect([store.keys, store.forIn, store.spread]).toEqual([
      ['a', 'b'],
      ['a', 'b'],
      2,
    ]);

    store.c = 3;
    expect([store.keys, store.forIn, store.spread]).toEqual([
      ['a', 'b', 'c'],
      ['a', 'b', 'c'],
      3,
    ]);

    delete store.b;
    expect([store.keys, store.forIn, store.spread]).toEqual([
      ['a', 'c'],
      ['a', 'c'],
      2,
    ]);
    expect(runs).toEqual({has: 0, keys: 3, forIn: 3, spread: 3});
  });

  it('is not run again after a write that changes a value and no key', () => {
    const {store, runs} = createBag();
    expect(store.keys).toEqual(['a', 'b']);

    store.a = 10;
    store.b = 20;

    expect(store.keys).toEqual(['a', 'b']);
    expect(runs.keys).toBe(1);
  });

  it('follows a key defined with Object.defineProperty', () => {
    const {store, runs} = createBag();
    expect(store.keys).toEqual(['a', 'b']);

    Object.defineProperty(store, 'c', {
      value: 3,
      enumerable: true,
      configurable: true,
      writable: true,
    });

    expect(store.keys).toEqual(['a', 'b', 'c']);
    expect(runs.keys).toBe(2);
  });

  it('follows a key made not enumerable, and enumerable again', () => {
    const {store, runs} = createBag();
    expect(store.keys).toEqual(['a', 'b']);

    Object.defineProperty(store, 'a', {enumerable: false});
    expect(store.keys).toEqual(['b']);

    Object.defineProperty(store, 'a', {enumerable: true});
    expect(store.keys).toEqual(['a', 'b']);
    expect(runs.keys).toBe(3);
  });

  it('is not run again after a definition that changes a value and no key', () => {
    const {store, runs} = createBag();
    expect(store.keys).toEqual(['a', 'b']);

    Object.defineProperty(store, 'a', {value: 7});

    expect(store.a).toBe(7);
    expect(store.keys).toEqual(['a', 'b']);
    expect(runs.keys).toBe(1);
  });

  // The counter only moves forward: a delete and an add between two reads
  // must not bring it back to the value the getter recorded.
  it('follows a key deleted and added back, which moves it to the end', () => {
    const {store} = createBag();
    expect(store.keys).toEqual(['a', 'b']);

    delete (store as {a?: number}).a;
    store.a = 1;

    expect(store.keys).toEqual(['b', 'a']);
  });

  it('follows a key deleted and defined back, which moves it to the end', () => {
    const {store} = createBag();
    expect(store.keys).toEqual(['a', 'b']);

    delete (store as {a?: number}).a;
    Object.defineProperty(store, 'a', {
      value: 1,
      enumerable: true,
      configurable: true,
      writable: true,
    });

    expect(store.keys).toEqual(['b', 'a']);
  });

  it('runs Object.entries(this) again when a key is added', () => {
    let runs = 0;
    class Model {
      a = 1;
      declare b?: number;

      get entries(): [string, unknown][] {
        runs++;
        return Object.entries(this);
      }
    }
    const store = createClassyStore(new Model());
    expect(store.entries).toEqual([['a', 1]]);

    store.b = 2;

    expect(store.entries).toEqual([
      ['a', 1],
      ['b', 2],
    ]);
    expect(runs).toBe(2);
  });
});

describe('a getter on an array that lists its keys', () => {
  function createList() {
    let runs = 0;
    const raw = ['a', 'b', 'c'];
    Object.defineProperty(raw, 'count', {
      get(this: string[]) {
        runs++;
        return Object.keys(this).length;
      },
    });
    Object.defineProperty(raw, 'hasThird', {
      get(this: string[]) {
        return '2' in this;
      },
    });
    const store = createClassyStore({list: raw as string[]});
    type Counted = string[] & {count: number; hasThird: boolean};
    return {list: store.list as Counted, runs: () => runs};
  }

  it('follows a shorter length', () => {
    const {list, runs} = createList();
    expect([list.count, list.hasThird]).toEqual([3, true]);

    list.length = 1;

    expect([list.count, list.hasThird]).toEqual([1, false]);
    expect(runs()).toBe(2);
  });

  it('follows a length defined shorter', () => {
    const {list} = createList();
    expect(list.count).toBe(3);

    Object.defineProperty(list, 'length', {value: 2});

    expect(list.count).toBe(2);
  });

  it('follows an element deleted and a length set or defined shorter', () => {
    const {list} = createList();
    expect(list.count).toBe(3);

    delete list[0];
    list.length = 2;
    expect(list.count).toBe(1);

    list[1] = 'b';
    delete list[1];
    Object.defineProperty(list, 'length', {value: 1});
    expect(list.count).toBe(0);
  });

  it('follows an element written past the end, and not a longer length', () => {
    const {list, runs} = createList();
    expect(list.count).toBe(3);

    list.length = 5;
    expect(list.count).toBe(3);
    expect(runs()).toBe(1);

    list[4] = 'e';
    expect(list.count).toBe(4);
    expect(runs()).toBe(2);
  });
});

describe('the store outside a getter', () => {
  it('answers `in`, Object.keys, a spread and JSON.stringify as its object does', () => {
    class Model {
      a = 1;
      b: number[] = [2];

      get total() {
        return this.a + this.b.length;
      }
    }
    const store = createClassyStore(new Model());

    expect('a' in store).toBe(true);
    expect('c' in store).toBe(false);
    expect('total' in store).toBe(true);
    expect(Object.keys(store)).toEqual(['a', 'b']);
    expect(Reflect.ownKeys(store)).toEqual(['a', 'b']);
    expect({...store}).toEqual({a: 1, b: [2]});
    expect(JSON.stringify(store)).toBe('{"a":1,"b":[2]}');
  });
});

describe('an own-property check inside a getter', () => {
  // The documented gap of 1.0 (decision 7): `Object.hasOwn`, `hasOwnProperty`
  // and `Object.getOwnPropertyDescriptor` do not go through the `has` and
  // `ownKeys` traps, so a getter that uses one keeps its first answer. Use
  // `key in this`.
  it('is not tracked: the getter keeps its first answer after the key is added', () => {
    class Model {
      a = 1;
      declare c?: number;

      get ownC() {
        return Object.hasOwn(this, 'c');
      }

      get protoC() {
        return Reflect.apply(Object.prototype.hasOwnProperty, this, ['c']);
      }

      get describedC() {
        return Object.getOwnPropertyDescriptor(this, 'c') !== undefined;
      }
    }
    const store = createClassyStore(new Model());
    expect([store.ownC, store.protoC, store.describedC]).toEqual([
      false,
      false,
      false,
    ]);

    store.c = 3;

    expect(Object.hasOwn(store, 'c')).toBe(true);
    expect([store.ownC, store.protoC, store.describedC]).toEqual([
      false,
      false,
      false,
    ]);
  });
});
