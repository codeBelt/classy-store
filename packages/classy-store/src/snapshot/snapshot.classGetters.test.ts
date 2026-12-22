import {afterEach, describe, expect, it, mock} from 'bun:test';
import {getUntracked} from 'proxy-compare';
import {act, createElement} from 'react';
import {createRoot, type Root} from 'react-dom/client';
import {reactiveMap, reactiveSet} from '../collections/index';
import {useClassyStore} from '../frameworks/react/react';
import {
  createClassyStore,
  PROXYABLE,
  shallowEqual,
  snapshot,
  subscribe,
} from '../index';
import type {Snapshot} from '../types';
import {persist, withHistory} from '../utils/index';

// Decision 43: a snapshot carries the getters of its class on one object per
// class that inherits from the class prototype, not as own keys of every
// snapshot. A getter of an object literal stays an own accessor.

/** Let the microtask that serves ordinary (batched) subscribers run. */
const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

const message = (field: string) =>
  `@codebelt/classy-store [getter-write]: ${field}`;

/** A class getter that writes the store it was given through a reference. */
class Counter {
  static ref: {store?: Counter} = {};
  n = 0;
  hits = 0;

  get v(): number {
    (Counter.ref.store as Counter).hits++;
    return this.n;
  }
}

class Base {
  get label(): string {
    return `base ${(this as unknown as Cart).id}`;
  }
}

class Cart extends Base {
  id = 1;
  items = [2, 3];
  _note = 'n';

  get total(): number {
    return this.items.reduce((sum, price) => sum + price, 0);
  }

  get count(): number {
    return this.items.length;
  }

  // A setter with no getter.
  set note(value: string) {
    this._note = value;
  }

  add(price: number) {
    this.items.push(price);
  }
}

describe('a snapshot of a class with getters, from outside', () => {
  const take = () => snapshot(createClassyStore(new Cart()));

  it('lists the data fields only, as the store does', () => {
    const store = createClassyStore(new Cart());
    const snap = snapshot(store);
    const forIn: string[] = [];
    for (const key in snap) forIn.push(key);

    expect(Object.keys(snap)).toEqual(['id', 'items', '_note']);
    expect(Object.keys(snap)).toEqual(Object.keys(store));
    expect(forIn).toEqual(['id', 'items', '_note']);
    expect(Object.keys({...snap})).toEqual(['id', 'items', '_note']);
    expect(Reflect.ownKeys(snap)).toEqual(['id', 'items', '_note']);
  });

  it('serialises and clones as data, without running a getter', () => {
    const snap = take();

    expect(JSON.stringify(snap)).toBe('{"id":1,"items":[2,3],"_note":"n"}');
    expect(structuredClone(snap) as object).toEqual({
      id: 1,
      items: [2, 3],
      _note: 'n',
    });
  });

  it('has the getters by inheritance, not as own keys', () => {
    const snap = take();

    expect(Object.hasOwn(snap, 'total')).toBe(false);
    expect(Object.hasOwn(snap, 'label')).toBe(false);
    expect('total' in snap).toBe(true);
    expect('label' in snap).toBe(true);
    expect(snap.total).toBe(5);
    expect(snap.count).toBe(2);
    expect(snap.label).toBe('base 1');
  });

  it('gives no own key to a setter without a getter', () => {
    const snap = take();

    expect(Object.hasOwn(snap, 'note')).toBe(false);
    expect(Object.keys(snap)).not.toContain('note');
    expect(snap.note).toBeUndefined();
  });

  // Unspecified (spec, section 6): an assignment to a snapshot reaches a
  // class setter on its prototype, which runs and fails on its write.
  it('runs a class setter on an assignment, and its write to the snapshot throws', () => {
    const calls: string[] = [];
    class Named {
      name = 'a';
      get upper(): string {
        return this.name.toUpperCase();
      }
      set label(value: string) {
        calls.push(value);
        this.name = value;
      }
    }
    const snap = snapshot(createClassyStore(new Named())) as unknown as {
      label: string;
      name: string;
    };

    expect(() => {
      snap.label = 'b';
    }).toThrow(TypeError);
    expect(calls).toEqual(['b']);
    expect(snap.name).toBe('a');
  });

  it('is an instance of the class, with its methods, and frozen', () => {
    const snap = take();

    expect(snap).toBeInstanceOf(Cart);
    expect(snap).toBeInstanceOf(Base);
    expect(snap.constructor).toBe(Cart);
    expect(snap.add).toBe(Cart.prototype.add);
    expect(Object.isFrozen(snap)).toBe(true);
  });

  it('inherits from one derived object per class, which inherits from the class prototype', () => {
    const first = take();
    const store = createClassyStore(new Cart());
    const before = snapshot(store);
    store.id = 2;
    const after = snapshot(store);
    const derived = Object.getPrototypeOf(first);

    expect(derived).not.toBe(Cart.prototype);
    expect(Object.getPrototypeOf(derived)).toBe(Cart.prototype);
    expect(Object.getPrototypeOf(before)).toBe(derived);
    expect(Object.getPrototypeOf(after)).toBe(derived);
    expect(Object.isFrozen(derived)).toBe(false);
  });

  it('lists a getter its class made enumerable in for...in, as an instance does', () => {
    class Shown {
      x = 1;
    }
    Object.defineProperty(Shown.prototype, 'double', {
      get(this: Shown) {
        return this.x * 2;
      },
      enumerable: true,
    });
    const snap = snapshot(createClassyStore(new Shown()));
    const listed: string[] = [];
    for (const key in snap) listed.push(key);
    const fromInstance: string[] = [];
    for (const key in new Shown()) fromInstance.push(key);

    expect(listed).toEqual(['x', 'double']);
    expect(listed).toEqual(fromInstance);
    expect(Object.keys(snap)).toEqual(['x']);
    expect((snap as unknown as {double: number}).double).toBe(2);
  });

  it('keeps the class prototype for a class without a getter', () => {
    class Point {
      x = 1;
      y = 2;
    }
    const snap = snapshot(createClassyStore(new Point()));

    expect(Object.getPrototypeOf(snap)).toBe(Point.prototype);
    expect(shallowEqual(snap, new Point())).toBe(true);
  });

  it('is not shallowly equal to an instance of a class with a getter, because the prototypes differ', () => {
    class Pair {
      x = 1;

      get double() {
        return this.x * 2;
      }
    }
    const snap = snapshot(createClassyStore(new Pair()));

    expect(Object.keys(snap)).toEqual(Object.keys(new Pair()));
    expect(shallowEqual(snap, new Pair())).toBe(false);
  });

  it('runs a getter once per snapshot, and keeps its result across a write it did not read', () => {
    class Totals {
      items = [1, 2];
      other = 0;

      get doubled() {
        runs();
        return this.items.map((item) => item * 2);
      }
    }
    const runs = mock(() => {});
    const store = createClassyStore(new Totals());
    const first = snapshot(store);
    const result = first.doubled;
    first.doubled;
    store.other = 1;
    const second = snapshot(store);

    expect(second.doubled).toBe(result);
    expect(result).toEqual([2, 4]);
    expect(runs).toHaveBeenCalledTimes(1);
  });

  it('runs a getter as the class has it when the snapshot is taken after it was redefined', () => {
    class Late {
      n = 1;

      get value() {
        return this.n;
      }
    }
    const store = createClassyStore(new Late());
    const old = snapshot(store);
    expect(old.value).toBe(1);
    const original = Object.getOwnPropertyDescriptor(Late.prototype, 'value');
    Object.defineProperty(Late.prototype, 'value', {
      get(this: Late) {
        return this.n + 100;
      },
      configurable: true,
    });

    store.n = 2;

    expect(snapshot(store).value).toBe(102);
    expect(old.value).toBe(1);
    Object.defineProperty(
      Late.prototype,
      'value',
      original as PropertyDescriptor,
    );
  });

  it('runs the class getter as written on an object that only inherits from a snapshot', () => {
    const snap = take();
    const heir = Object.create(snap) as Cart;

    expect(heir.total).toBe(5);
  });

  it('runs the class getter as written on a store whose object inherits from a snapshot', () => {
    const heir = createClassyStore(Object.create(take()) as Cart);

    expect(heir.total).toBe(5);
  });
});

describe('a getter of an object literal on a snapshot', () => {
  it('stays an own enumerable accessor, listed where the store lists it', () => {
    const store = createClassyStore({
      count: 2,
      get double() {
        return this.count * 2;
      },
      nested: {x: 1},
    });
    const snap = snapshot(store);
    const descriptor = Object.getOwnPropertyDescriptor(snap, 'double');

    expect(Object.keys(snap)).toEqual(['count', 'double', 'nested']);
    expect(typeof descriptor?.get).toBe('function');
    expect(descriptor?.enumerable).toBe(true);
    expect(JSON.stringify(snap)).toBe(
      '{"count":2,"double":4,"nested":{"x":1}}',
    );
    expect(Object.getPrototypeOf(snap)).toBe(Object.prototype);
  });

  it('reads a setter with no getter as undefined', () => {
    const store = createClassyStore({
      count: 1,
      set count2(value: number) {
        this.count = value / 2;
      },
    });
    const snap = snapshot(store);

    expect(Object.keys(snap)).toEqual(['count', 'count2']);
    expect((snap as {count2?: number}).count2).toBeUndefined();
  });
});

describe('what `this` is inside a snapshot getter', () => {
  class Dict {
    a = 1;
    b = 2;

    get keyCount() {
      return Object.keys(this).length;
    }

    get hasB() {
      return 'b' in this;
    }

    get isDict(): boolean {
      return this instanceof Dict;
    }

    get self() {
      return this;
    }

    get entryCount(): number {
      return Object.entries(this).length;
    }

    get ownKeyCount() {
      return Reflect.ownKeys(this).length;
    }

    get forInCount() {
      let count = 0;
      for (const _key in this) count++;
      return count;
    }

    get spreadKeys() {
      return Object.keys({...this}).join();
    }

    get descriptorA() {
      return Object.getOwnPropertyDescriptor(this, 'a')?.value;
    }

    get json() {
      return JSON.stringify(this);
    }

    get constructorName() {
      return this.constructor.name;
    }
  }

  it.each([
    ['keyCount', 2],
    ['hasB', true],
    ['isDict', true],
    ['entryCount', 2],
    ['ownKeyCount', 2],
    ['forInCount', 2],
    ['spreadKeys', 'a,b'],
    ['descriptorA', 1],
    ['json', '{"a":1,"b":2}'],
    ['constructorName', 'Dict'],
  ] as const)('answers %s as the store does', (key, expected) => {
    const store = createClassyStore(new Dict());

    expect(snapshot(store)[key]).toBe(expected);
    expect(store[key]).toBe(expected);
  });

  it('returns the snapshot from a getter that returns `this`', () => {
    const store = createClassyStore(new Dict());
    const snap = snapshot(store);

    expect(snap.self).toBe(snap);
  });

  it('throws for a getter that writes a field of `this`', () => {
    class Writer {
      n = 1;

      get bump() {
        this.n++;
        return this.n;
      }
    }

    expect(() => snapshot(createClassyStore(new Writer())).bump).toThrow(
      new TypeError('@codebelt/classy-store [getter-write]: n'),
    );
  });

  it('runs a getter that lists the keys again in the snapshot after a key is added', () => {
    class Bag {
      [key: string]: unknown;
      a = 1;

      get keyList() {
        return Object.keys(this).join();
      }
    }
    const store = createClassyStore(new Bag());
    expect(snapshot(store).keyList).toBe('a');

    store.b = 2;

    expect(snapshot(store).keyList).toBe('a,b');
  });

  it('keeps the result of a getter that lists the keys while they stay the same, and not when one is swapped', () => {
    class Bag {
      [key: string]: unknown;
      a = 1;
      b?: number = 2;

      get keyList() {
        runs();
        return Object.keys(this).join();
      }
    }
    const runs = mock(() => {});
    const store = createClassyStore(new Bag());
    expect(snapshot(store).keyList).toBe('a,b');

    store.a = 5;
    expect(snapshot(store).keyList).toBe('a,b');
    expect(runs).toHaveBeenCalledTimes(1);

    delete store.b;
    store.c = 3;
    expect(snapshot(store).keyList).toBe('a,c');
    expect(runs).toHaveBeenCalledTimes(2);

    delete store.c;
    expect(snapshot(store).keyList).toBe('a');
    expect(runs).toHaveBeenCalledTimes(3);
  });

  it('runs a getter that asks `key in this` again in the snapshot after the key is added and deleted', () => {
    class Bag {
      [key: string]: unknown;
      a = 1;

      get hasB() {
        return 'b' in this;
      }
    }
    const store = createClassyStore(new Bag());
    expect(snapshot(store).hasB).toBe(false);

    store.b = undefined;
    expect(snapshot(store).hasB).toBe(true);

    delete store.b;
    expect(snapshot(store).hasB).toBe(false);
  });

  it('keeps the result of a getter that asks `key in this` across a write to another key', () => {
    class Bag {
      [key: string]: unknown;
      a = 1;
      b = 2;

      get hasB() {
        runs();
        return 'b' in this && 'total' in this;
      }

      get total() {
        return 1;
      }
    }
    const runs = mock(() => {});
    const store = createClassyStore(new Bag());
    expect(snapshot(store).hasB).toBe(true);

    store.a = 5;

    expect(snapshot(store).hasB).toBe(true);
    expect(runs).toHaveBeenCalledTimes(1);
  });

  it('runs a getter that reads a missing field again once the field is there', () => {
    class Maybe {
      [key: string]: unknown;

      get value() {
        return this.later ?? 'none';
      }
    }
    const store = createClassyStore(new Maybe());
    expect(snapshot(store).value).toBe('none');

    store.later = undefined;
    store.later = 'here';

    expect(snapshot(store).value).toBe('here');
  });
});

describe('a snapshot restored by undo', () => {
  class Prices {
    static [PROXYABLE] = true;
    prices = [2, 3];

    get total(): number {
      return this.prices.reduce((sum, price) => sum + price, 0);
    }
  }

  it('keeps the prototype chain one layer deep over three rounds', async () => {
    const store = createClassyStore({cart: new Prices()});
    const history = withHistory(store);

    for (let round = 0; round < 3; round++) {
      store.cart.prices.push(round);
      await flush();
      history.undo();
      await flush();
    }
    history.dispose();
    const snap = snapshot(store).cart;

    expect(Object.getPrototypeOf(store.cart)).toBe(Prices.prototype);
    expect(Object.getPrototypeOf(Object.getPrototypeOf(snap))).toBe(
      Prices.prototype,
    );
    expect(Object.hasOwn(store.cart, 'total')).toBe(false);
    expect(snap.total).toBe(5);
  });
});

describe('persist and a snapshot of a class with getters', () => {
  it('saves the same fields as before: data only', async () => {
    const storage = {
      data: new Map<string, string>(),
      getItem(key: string) {
        return this.data.get(key) ?? null;
      },
      setItem(key: string, value: string) {
        this.data.set(key, value);
      },
      removeItem(key: string) {
        this.data.delete(key);
      },
    };
    const store = createClassyStore(new Cart());
    const handle = persist(store, {name: 'cart', skipHydration: true, storage});
    // A handle writes only after it has read (decision 21).
    await handle.rehydrate();
    await handle.save();
    handle.dispose();

    expect(JSON.parse(storage.data.get('cart') as string).state).toEqual({
      id: 1,
      items: [2, 3],
      _note: 'n',
    });
  });
});

describe('a snapshot of a reactive collection', () => {
  it('no longer lists `size`, and still reads it', () => {
    const store = createClassyStore({
      map: reactiveMap([['a', 1]]),
      set: reactiveSet([1, 2]),
    });
    const snap = snapshot(store);

    expect(Object.keys(snap.map)).toEqual(['_entries']);
    expect(Object.keys(snap.set)).toEqual(['_items']);
    expect(JSON.stringify(snap.map)).toBe('{"_entries":[["a",1]]}');
    expect(snap.map.size).toBe(1);
    expect(snap.set.size).toBe(2);
  });
});

describe('a snapshot getter that reaches the live store, from a class getter', () => {
  it('throws for a write through a reference to the store, with nothing written and nobody told', () => {
    const store = createClassyStore(new Counter());
    Counter.ref.store = store;
    const listener = mock(() => {});
    subscribe(store, listener, {sync: true});

    expect(() => snapshot(store).v).toThrow(new TypeError(message('hits')));
    expect(store.hits).toBe(0);
    expect(listener).not.toHaveBeenCalled();
  });

  it('finds the live object of each snapshot, of two stores of one class', () => {
    const first = createClassyStore(new Counter());
    const second = createClassyStore(new Counter());
    Counter.ref.store = second;
    const older = snapshot(first);
    first.n = 1;

    // The getter of `first`'s snapshot writes `second`, which is allowed.
    expect(older.v).toBe(0);
    expect(second.hits).toBe(1);
    expect(() => snapshot(second).v).toThrow(new TypeError(message('hits')));
    expect(second.hits).toBe(1);
  });
});

describe('a class getter read through the React hook', () => {
  let container: HTMLDivElement;
  let root: Root;

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  function render(component: () => null) {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root.render(createElement(component));
    });
  }

  class Summary {
    items = [1, 2];

    get summary() {
      runs();
      return {total: this.items.reduce((sum, item) => sum + item, 0)};
    }
  }
  const runs = mock(() => {});

  it('shares one cached result with a plain read, the tracked read first', () => {
    runs.mockClear();
    const store = createClassyStore(new Summary());
    let tracked: unknown;
    let keys: string[] = [];
    render(() => {
      const snap = useClassyStore(store);
      tracked = snap.summary;
      keys = Object.keys(snap);
      return null;
    });

    // The hook hands out the result behind a tracking proxy of its own.
    expect(getUntracked(tracked as object)).toBe(snapshot(store).summary);
    expect(keys).toEqual(['items']);
    expect(runs).toHaveBeenCalledTimes(1);
  });

  it('shares one cached result with a plain read, the plain read first', () => {
    runs.mockClear();
    const store = createClassyStore(new Summary());
    const plain = snapshot(store).summary;
    let tracked: unknown;
    render(() => {
      tracked = useClassyStore(store).summary;
      return null;
    });

    expect(getUntracked(tracked as object)).toBe(plain);
    expect(runs).toHaveBeenCalledTimes(1);
  });

  it('gives a tracked read of an older snapshot the result that snapshot cached', () => {
    runs.mockClear();
    const store = createClassyStore(new Summary());
    let first: Snapshot<Summary> | undefined;
    render(() => {
      const snap = useClassyStore(store);
      first ??= snap;
      return null;
    });
    const older = snapshot(store);
    const before = older.summary;
    store.items.push(3);
    expect(snapshot(store).summary).toEqual({total: 6});

    const tracked = (first as Snapshot<Summary>).summary;

    expect(getUntracked(tracked)).toBe(before);
    expect(runs).toHaveBeenCalledTimes(2);
  });

  it('counts the live object as running while a tracked read runs the getter', () => {
    const store = createClassyStore(new Counter());
    Counter.ref.store = store;
    let thrown: unknown;
    render(() => {
      const snap = useClassyStore(store);
      try {
        snap.v;
      } catch (error) {
        thrown = error;
      }
      return null;
    });

    expect(thrown).toEqual(new TypeError(message('hits')));
    expect(store.hits).toBe(0);
  });
});
