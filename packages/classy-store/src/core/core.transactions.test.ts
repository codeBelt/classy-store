import {describe, expect, mock, test} from 'bun:test';
import {snapshot} from '../snapshot/snapshot';
import {batch, createClassyStore, setMethodHook, subscribe} from './core';

type Row = {id: number};

const rows = (count: number): Row[] =>
  Array.from({length: count}, (_, index) => ({id: (index * 7919) % count}));

describe('transactions', () => {
  test('a store method notifies synchronous subscribers once, after it returns', () => {
    class Cart {
      items: number[] = [];
      total = 0;

      add(price: number) {
        this.items.push(price);
        this.total += price;
      }
    }
    const store = createClassyStore(new Cart());
    const seen: number[] = [];
    subscribe(store, () => seen.push(snapshot(store).total), {sync: true});

    store.add(5);

    // One notification, and it never observes the half-applied state.
    expect(seen).toEqual([5]);
    expect(snapshot(store).items).toEqual([5]);
  });

  test('direct writes outside a method still notify one by one', () => {
    const store = createClassyStore({a: 0, b: 0});
    const listener = mock(() => {});
    subscribe(store, listener, {sync: true});

    store.a = 1;
    store.b = 1;

    expect(listener).toHaveBeenCalledTimes(2);
  });

  test.each([
    ['unshift', (items: Row[]) => items.unshift({id: -1})],
    ['splice', (items: Row[]) => items.splice(0, 1)],
    ['sort', (items: Row[]) => items.sort((a, b) => a.id - b.id)],
    ['reverse', (items: Row[]) => items.reverse()],
    ['fill', (items: Row[]) => items.fill({id: 0})],
    ['copyWithin', (items: Row[]) => items.copyWithin(0, 1)],
    [
      'forEach that edits every row',
      (items: Row[]) =>
        items.forEach((row) => {
          row.id += 1;
        }),
    ],
  ] as const)(
    '%s on a large array is one synchronous notification',
    (_name, run) => {
      const store = createClassyStore({items: rows(500)});
      const listener = mock(() => {
        snapshot(store);
      });
      subscribe(store, listener, {sync: true});

      run(store.items);

      expect(listener).toHaveBeenCalledTimes(1);
    },
  );

  test('a plain loop of row writes outside any method notifies per write', () => {
    const store = createClassyStore({items: rows(5)});
    const listener = mock(() => {});
    subscribe(store, listener, {sync: true});

    for (const row of store.items) row.id += 1;

    expect(listener).toHaveBeenCalledTimes(5);
  });

  test('nested calls notify once, when the outermost call returns', () => {
    class Board {
      cells = [0, 0, 0];
      moves = 0;

      mark(index: number) {
        this.cells[index] = 1;
        this.moves++;
      }

      markAll() {
        this.cells.forEach((_, index) => {
          this.mark(index);
        });
      }
    }
    const store = createClassyStore(new Board());
    const listener = mock(() => {});
    subscribe(store, listener, {sync: true});

    store.markAll();

    expect(listener).toHaveBeenCalledTimes(1);
    expect(store.moves).toBe(3);
  });

  test('a method that throws still reports the writes it made', () => {
    class Form {
      step = 0;

      advance() {
        this.step++;
        throw new Error('validation failed');
      }
    }
    const store = createClassyStore(new Form());
    const listener = mock(() => {});
    subscribe(store, listener, {sync: true});

    expect(() => store.advance()).toThrow('validation failed');
    expect(listener).toHaveBeenCalledTimes(1);
    expect(store.step).toBe(1);

    // The failed call left no transaction open.
    store.step = 5;
    expect(listener).toHaveBeenCalledTimes(2);
  });

  test('an async method is a transaction only up to its first await', async () => {
    class Loader {
      loading = false;
      data: string | null = null;
      attempts = 0;

      async load() {
        this.loading = true;
        this.attempts++;
        await Promise.resolve();
        this.data = 'ready';
        this.loading = false;
      }
    }
    const store = createClassyStore(new Loader());
    const listener = mock(() => {});
    subscribe(store, listener, {sync: true});

    const pending = store.load();
    expect(listener).toHaveBeenCalledTimes(1);
    await pending;
    expect(listener).toHaveBeenCalledTimes(3);
  });

  test('a subscriber may call a store method while being notified', () => {
    class Counter {
      count = 0;
      echo = 0;

      increment() {
        this.count++;
      }

      mirror() {
        this.echo = this.count;
      }
    }
    const store = createClassyStore(new Counter());
    subscribe(
      store,
      () => {
        if (store.echo !== store.count) store.mirror();
      },
      {sync: true},
    );

    store.increment();

    expect(store.echo).toBe(1);
  });

  test('batched subscribers still receive one notification per microtask', async () => {
    class Counter {
      count = 0;

      bump() {
        this.count++;
        this.count++;
      }
    }
    const store = createClassyStore(new Counter());
    const listener = mock(() => {});
    subscribe(store, listener);

    store.bump();
    store.bump();
    await Promise.resolve();

    expect(listener).toHaveBeenCalledTimes(1);
  });

  test('a class stored as data stays constructible', () => {
    class Model {
      constructor(readonly name: string) {}
    }
    const store = createClassyStore({Model});
    const instance = new store.Model('row');
    expect(instance).toBeInstanceOf(Model);
    expect(instance.name).toBe('row');
  });

  test('a later transaction does not notify a store written by an earlier one', () => {
    class Counter {
      count = 0;

      increment() {
        this.count++;
      }
    }
    const first = createClassyStore(new Counter());
    const second = createClassyStore(new Counter());
    const onFirst = mock(() => {});
    const onSecond = mock(() => {});
    subscribe(first, onFirst, {sync: true});
    subscribe(second, onSecond, {sync: true});

    first.increment();
    second.increment();
    batch(() => {
      second.count = 5;
    });

    expect(onFirst).toHaveBeenCalledTimes(1);
    expect(onSecond).toHaveBeenCalledTimes(2);
  });

  describe('a class setter', () => {
    class Person {
      first = 'Ada';
      last = 'Lovelace';
      friend = {name: 'Grace', nick: 'Amazing'};

      get full() {
        return `${this.first} ${this.last}`;
      }

      set full(value: string) {
        const [first, last] = value.split(' ');
        this.first = first;
        if (!last) throw new Error('a last name is needed');
        this.last = last;
      }

      set friendName(value: string) {
        this.friend.name = value;
        this.friend.nick = value;
      }
    }

    test('that writes two fields notifies a synchronous subscriber once, with both written', () => {
      const store = createClassyStore(new Person());
      const seen: string[] = [];
      subscribe(store, () => seen.push(snapshot(store).full), {sync: true});

      store.full = 'Grace Hopper';

      expect(seen).toEqual(['Grace Hopper']);
    });

    test('that writes a nested object notifies once, at the root and on the child', () => {
      const store = createClassyStore(new Person());
      const onRoot = mock(() => {});
      const onFriend = mock(() => {});
      subscribe(store, onRoot, {sync: true});
      subscribe(store.friend, onFriend, {sync: true});

      store.friendName = 'Alan';

      expect(onRoot).toHaveBeenCalledTimes(1);
      expect(onFriend).toHaveBeenCalledTimes(1);
      expect(snapshot(store).friend).toEqual({name: 'Alan', nick: 'Alan'});
    });

    test('that throws closes its transaction: it reports the write it made, and the next write notifies at once', () => {
      const store = createClassyStore(new Person());
      const seen: string[] = [];
      subscribe(store, () => seen.push(snapshot(store).full), {sync: true});

      expect(() => {
        store.full = 'Grace';
      }).toThrow('a last name is needed');
      expect(seen).toEqual(['Grace Lovelace']);

      store.last = 'Hopper';

      expect(seen).toEqual(['Grace Lovelace', 'Grace Hopper']);
    });

    test('inside a method or batch() is part of the outer transaction', () => {
      const store = createClassyStore(new Person());
      const listener = mock(() => {});
      subscribe(store, listener, {sync: true});

      batch(() => {
        store.full = 'Grace Hopper';
        store.friendName = 'Alan';
      });

      expect(listener).toHaveBeenCalledTimes(1);
    });
  });
});

describe('batch()', () => {
  test('a loop of direct writes is one synchronous notification', () => {
    const store = createClassyStore({items: rows(3)});
    const lengths: number[] = [];
    subscribe(store, () => lengths.push(snapshot(store).items.length), {
      sync: true,
    });

    batch(() => {
      for (let index = 0; index < 500; index++) {
        store.items.push({id: index});
      }
    });

    // One notification, and it sees every write.
    expect(lengths).toEqual([503]);
  });

  test('groups writes to several fields and never exposes a partial state', () => {
    const store = createClassyStore({first: '', last: ''});
    const seen: string[] = [];
    subscribe(
      store,
      () => {
        const snap = snapshot(store);
        seen.push(`${snap.first} ${snap.last}`);
      },
      {sync: true},
    );

    batch(() => {
      store.first = 'Ada';
      store.last = 'Lovelace';
    });

    expect(seen).toEqual(['Ada Lovelace']);
  });

  test('reads inside the batch are current', () => {
    const store = createClassyStore({
      count: 0,
      get doubled() {
        return this.count * 2;
      },
    });

    batch(() => {
      store.count = 2;
      expect(store.doubled).toBe(4);
      expect(snapshot(store).count).toBe(2);
    });
  });

  test('passes the return value through', () => {
    const store = createClassyStore({count: 1});
    const result = batch(() => {
      store.count++;
      return store.count * 10;
    });
    expect(result).toBe(20);
  });

  test('nested batches and store methods notify once, at the outermost batch', () => {
    class Counter {
      count = 0;

      increment() {
        this.count++;
      }
    }
    const store = createClassyStore(new Counter());
    const listener = mock(() => {});
    subscribe(store, listener, {sync: true});

    batch(() => {
      store.increment();
      batch(() => {
        store.increment();
        store.count += 10;
      });
      expect(listener).not.toHaveBeenCalled();
    });

    expect(listener).toHaveBeenCalledTimes(1);
    expect(store.count).toBe(12);
  });

  test('notifies each store that was written, once', () => {
    const first = createClassyStore({value: 0});
    const second = createClassyStore({value: 0});
    const untouched = createClassyStore({value: 0});
    const onFirst = mock(() => {});
    const onSecond = mock(() => {});
    const onUntouched = mock(() => {});
    subscribe(first, onFirst, {sync: true});
    subscribe(second, onSecond, {sync: true});
    subscribe(untouched, onUntouched, {sync: true});

    batch(() => {
      first.value = 1;
      second.value = 1;
      first.value = 2;
    });

    expect(onFirst).toHaveBeenCalledTimes(1);
    expect(onSecond).toHaveBeenCalledTimes(1);
    expect(onUntouched).not.toHaveBeenCalled();
  });

  test('a batch that throws still reports the writes it made, then rethrows', () => {
    const store = createClassyStore({step: 0});
    const listener = mock(() => {});
    subscribe(store, listener, {sync: true});

    expect(() =>
      batch(() => {
        store.step = 1;
        throw new Error('stop');
      }),
    ).toThrow('stop');

    expect(listener).toHaveBeenCalledTimes(1);
    // The failed batch left no transaction open.
    store.step = 2;
    expect(listener).toHaveBeenCalledTimes(2);
  });

  test('a batch with no effective write notifies no one', () => {
    const store = createClassyStore({count: 1});
    const listener = mock(() => {});
    subscribe(store, listener, {sync: true});

    batch(() => {
      store.count = 1;
    });

    expect(listener).not.toHaveBeenCalled();
  });

  test('refuses by its type a callback that returns a promise', () => {
    const store = createClassyStore({loading: false});
    const save = () => Promise.resolve();
    // Read by the compiler only: never called.
    const refused = () => {
      // @ts-expect-error An async callback's writes after an await are not grouped.
      batch(async () => {
        store.loading = true;
      });
      // @ts-expect-error A callback that returns a promise is refused as well.
      batch(() => {
        store.loading = true;
        return save();
      });
    };

    expect(refused).toBeInstanceOf(Function);
    expect(store.loading).toBe(false);
  });

  test('throws batch-async for an async function its type does not show, before anything is written', async () => {
    const store = createClassyStore({loading: false, data: ''});
    const listener = mock(() => {});
    subscribe(store, listener, {sync: true});
    // An async function held under a type that hides it, as JavaScript does.
    const run: () => void = async () => {
      store.loading = true;
      await Promise.resolve();
      store.data = 'ready';
      store.loading = false;
    };

    expect(() => batch(run)).toThrow(
      new TypeError('@codebelt/classy-store [batch-async]'),
    );
    await Promise.resolve();

    expect(store.loading).toBe(false);
    expect(store.data).toBe('');
    expect(listener).not.toHaveBeenCalled();
  });

  test('throws batch-async for an async store method, before it runs', () => {
    class Loader {
      loading = false;
      async load() {
        this.loading = true;
      }
      reload = async () => {
        await this.load();
      };
    }
    const store = createClassyStore(new Loader());
    for (const run of [store.load, store.reload]) {
      expect(() => batch(run as () => void)).toThrow('[batch-async]');
    }
    expect(store.loading).toBe(false);
  });

  test('accepts at run time a callback that returns a promise without being async, and groups its writes', async () => {
    const store = createClassyStore({loading: false, saving: false});
    const listener = mock(() => {});
    subscribe(store, listener, {sync: true});
    const saved = Promise.resolve('saved');
    // The second shape, as a JavaScript caller passes it.
    const run: () => unknown = () => {
      store.loading = true;
      store.saving = true;
      return saved;
    };

    const result = batch(run);

    expect(result).toBe(saved);
    expect(await result).toBe('saved');
    expect(listener).toHaveBeenCalledTimes(1);
  });

  test('accepts a mock function of the test runner', () => {
    const store = createClassyStore({a: 0, b: 0});
    const listener = mock(() => {});
    subscribe(store, listener, {sync: true});
    const run = mock(() => {
      store.a = 1;
      store.b = 1;
      return 'done';
    });

    expect(batch(run)).toBe('done');
    expect(run).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  test('batched subscribers still receive one notification per microtask', async () => {
    const store = createClassyStore({count: 0});
    const listener = mock(() => {});
    subscribe(store, listener);

    batch(() => {
      store.count++;
    });
    batch(() => {
      store.count++;
    });
    await Promise.resolve();

    expect(listener).toHaveBeenCalledTimes(1);
  });
});

describe('the method hook (decision 27)', () => {
  test('runs each method call, given the method, the proxy, the arguments and the key it was first read under', () => {
    class Counter {
      count = 0;
      add(step: number) {
        this.count += step;
        return this.count;
      }
    }
    const store = createClassyStore(new Counter());
    const calls: unknown[][] = [];
    setMethodHook((method, receiver, args, key) => {
      calls.push([method, receiver, args, key]);
      return batch(() => Reflect.apply(method, receiver, args));
    });
    try {
      const add = store.add;
      expect(add(2)).toBe(2);
      expect(calls).toEqual([[Counter.prototype.add, store, [2], 'add']]);
    } finally {
      setMethodHook(undefined);
    }
    // Emptied, a call runs the core's own transaction again.
    const seen = mock(() => {});
    subscribe(store, seen, {sync: true});
    expect(store.add(3)).toBe(5);
    expect(calls).toHaveLength(1);
    expect(seen).toHaveBeenCalledTimes(1);
  });

  test('is not asked to construct a function held as data', () => {
    function Point(this: {x: number}, x: number) {
      this.x = x;
    }
    const store = createClassyStore({Point});
    const hook = mock(() => undefined);
    setMethodHook(hook);
    try {
      const point = new (
        store.Point as unknown as new (
          x: number,
        ) => {
          x: number;
        }
      )(4);
      expect(point.x).toBe(4);
      expect(hook).not.toHaveBeenCalled();
    } finally {
      setMethodHook(undefined);
    }
  });
});
