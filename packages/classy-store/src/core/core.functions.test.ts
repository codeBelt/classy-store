import {describe, expect, it} from 'bun:test';
import {
  batch,
  ClassyStore,
  createClassyStore,
  shallowEqual,
  snapshot,
  subscribe,
} from '../index';
import {setMethodHook} from './core';

// Which function read through a store is a method (decision 1). A method is
// bound to the proxy of the object that holds it and runs as one transaction.
// It is a function found on the prototype chain under any key but
// `constructor`, or a function held in an own data property of an object that
// is not an array, read through the store. A class, a built-in constructor, a
// method a store handed out, a frozen function, a store and the value of a
// read-only, non-configurable property are handed out as they are. The object
// and its snapshots always hold the function as it was written.
//
// A test under an `UNSPECIFIED:` comment pins the answer of the build for a
// case the spec leaves open. It is a change detector, not a promise.

/** Count the synchronous notifications that `run` causes. */
function syncCalls(store: object, run: () => unknown): number {
  let calls = 0;
  const stop = subscribe(store, () => calls++, {sync: true});
  try {
    run();
  } finally {
    stop();
  }
  return calls;
}

describe('a function on the prototype chain', () => {
  class Counter {
    static label = 'counter';
    count = 0;
    other = 0;

    inc() {
      this.count++;
      this.other++;
    }

    get formatter() {
      return (n: number) => `#${n}`;
    }
  }

  it('is a method: one transaction, the same function on every read, and it works detached', () => {
    const store = createClassyStore(new Counter());

    expect(store.inc).toBe(store.inc);
    expect(syncCalls(store, () => store.inc())).toBe(1);
    const {inc} = store;
    inc();
    expect(store.count).toBe(2);
    expect(store.inc.name).toBe('inc');
  });

  it('is an array method, the same function on every read of one array', () => {
    const store = createClassyStore({list: [1, 2], other: [3]});

    expect(store.list.push).toBe(store.list.push);
    expect(store.list.push).not.toBe(store.other.push);
    expect(store.list.push.name).toBe('push');
    expect(syncCalls(store, () => store.list.push(3, 4))).toBe(1);
    expect(snapshot(store).list).toEqual([1, 2, 3, 4]);
  });

  it('is a method also when the function on the prototype is frozen', () => {
    const proto = {
      n: 0,
      bump: Object.freeze(function (this: {n: number}) {
        this.n++;
      }),
    };
    const store = createClassyStore(Object.create(proto) as typeof proto);
    const {bump} = store;

    expect(bump).not.toBe(proto.bump);
    (bump as () => void)();
    expect(store.n).toBe(1);
  });

  it('is `constructor`, handed out as the class on the store and on the snapshot', () => {
    const store = createClassyStore(new Counter());

    expect(store.constructor).toBe(Counter);
    expect(snapshot(store).constructor).toBe(store.constructor);
    expect((store.constructor as typeof Counter).label).toBe('counter');
  });

  it('returned by a getter is the getter result, memoized', () => {
    const store = createClassyStore(new Counter());

    expect(store.formatter).toBe(store.formatter);
    expect(store.formatter(2)).toBe('#2');
  });

  it('written back is stored as an own key holding the function it wraps, which is a write', () => {
    const store = createClassyStore(new Counter());
    const method = store.inc;

    expect(
      syncCalls(store, () => {
        store.inc = method;
      }),
    ).toBe(1);
    expect(Object.hasOwn(store, 'inc')).toBe(true);
    expect(snapshot(store).inc).toBe(Counter.prototype.inc);
    expect(store.inc).toBe(method);
  });
});

describe('a function held in an own field and read through the store', () => {
  it('a `function` declaration is a method: not the function stored, bound to the store', () => {
    function handler(this: unknown) {
      return this;
    }
    const store = createClassyStore({handler});

    expect(store.handler).not.toBe(handler);
    expect(store.handler()).toBe(store);
    expect(store.handler.call({other: true})).toBe(store);
  });

  it('a shorthand method is one transaction and works detached', () => {
    const store = createClassyStore({
      count: 0,
      other: 0,
      inc() {
        this.count++;
        this.other++;
      },
    });

    expect(syncCalls(store, () => store.inc())).toBe(1);
    const {inc} = store;
    inc();
    expect(store.count).toBe(2);
  });

  it('an arrow function is a method: not the function stored, and one transaction', () => {
    const arrow = () => 1;
    const s = createClassyStore({arrow});
    const store = createClassyStore({
      n: 0,
      m: 0,
      both: () => {
        store.n++;
        store.m++;
      },
    });

    expect(s.arrow).not.toBe(arrow);
    expect(s.arrow()).toBe(1);
    expect(syncCalls(store, () => store.both())).toBe(1);
  });

  it('a bound function is a method that keeps its own `this`', () => {
    const target = {n: 7};
    const bound = function (this: {n: number}) {
      return this.n;
    }.bind(target);
    const store = createClassyStore({bound});

    expect(store.bound).not.toBe(bound);
    expect(store.bound()).toBe(7);
  });

  it('`inc: function () {…}` is one transaction, the same on every read, and the snapshot holds the raw function', () => {
    const raw = {
      count: 0,
      other: 0,
      inc: function (this: {count: number; other: number}) {
        this.count++;
        this.other++;
      },
    };
    const original = raw.inc;
    const store = createClassyStore(raw);

    expect(syncCalls(store, () => store.inc())).toBe(1);
    expect(store.inc).toBe(store.inc);
    expect(snapshot(store).inc).toBe(original);
    expect(snapshot(store).inc).not.toBe(store.inc);
    expect(raw.inc).toBe(original);
    // Detached, in strict code: still bound to the store.
    const detached = store.inc as () => void;
    detached();
    expect(store.count).toBe(2);
  });

  it('a `function` written in code that is not strict, called detached, writes the store and not `globalThis`', () => {
    const sloppy = new Function('this.count++; this.other++;') as () => void;
    const store = createClassyStore({count: 0, other: 0, inc: sloppy});
    const global = globalThis as Record<string, unknown>;
    const before = Object.hasOwn(global, 'count');
    try {
      const detached = store.inc;
      detached();
      expect(store.count).toBe(1);
      expect(Object.hasOwn(global, 'count')).toBe(before);
    } finally {
      if (!before) delete global.count;
      if (!Object.hasOwn(global, 'other')) delete global.other;
    }
  });

  it('a generator method is the same on every read, its body writes one at a time, and it works detached', () => {
    const store = createClassyStore({
      n: 0,
      m: 0,
      *gen(this: {n: number; m: number}) {
        this.n++;
        this.m++;
        yield this.n;
      },
    });

    expect(store.gen).toBe(store.gen);
    expect(syncCalls(store, () => [...store.gen()])).toBe(2);
    const detached = store.gen as () => Generator<number>;
    expect([...detached()]).toEqual([2]);
    expect(store.n).toBe(2);
  });

  it('an `async` method is one transaction up to its first `await`, and works detached', async () => {
    const store = createClassyStore({
      a: 0,
      b: 0,
      async load(this: {a: number; b: number}) {
        this.a++;
        this.b++;
      },
    });
    let heard = 0;
    const stop = subscribe(store, () => heard++, {sync: true});
    const pending = store.load();
    expect(heard).toBe(1);
    await pending;
    stop();
    const detached = store.load as () => Promise<void>;
    await detached();
    expect(store.a).toBe(2);
  });

  it('a method of a nested plain object is one transaction, also when the object is placed after creation', () => {
    const store = createClassyStore({
      counter: {
        n: 0,
        m: 0,
        inc() {
          this.n++;
          this.m++;
        },
      },
    });
    expect(syncCalls(store, () => store.counter.inc())).toBe(1);
    const {inc} = store.counter;
    inc();
    expect(store.counter.n).toBe(2);

    const later = createClassyStore<{child: null | typeof obj}>({child: null});
    const obj = {
      n: 0,
      m: 0,
      inc() {
        this.n++;
        this.m++;
      },
    };
    const original = obj.inc;
    later.child = obj;
    expect(syncCalls(later, () => later.child?.inc())).toBe(1);
    expect(obj.inc).toBe(original);
  });

  it('a callback is not the function stored, but the snapshot holds it, at creation and after a write', () => {
    const cb = () => {};
    const store = createClassyStore<{
      onSave: () => void;
      onLater: null | (() => void);
      handlers: Record<string, () => void>;
    }>({onSave: cb, onLater: null, handlers: {}});

    expect(store.onSave).not.toBe(cb);
    expect(snapshot(store).onSave).toBe(cb);
    store.onLater = cb;
    expect(store.onLater).not.toBe(cb);
    expect(store.onLater).toBe(store.onLater);
    expect(snapshot(store).onLater).toBe(cb);
    store.handlers.a = cb;
    expect(store.handlers.a).not.toBe(cb);
    expect(snapshot(store).handlers.a).toBe(cb);
  });

  it('a method read through the store ignores the `this` its caller passes; the snapshot and the raw object do not', () => {
    const options = {
      ticks: {
        callback(this: {prefix?: string}, v: number) {
          return `${this.prefix}${v}`;
        },
      },
    };
    const handlers = {onClick() {}};
    const registered = handlers.onClick;
    const store = createClassyStore({options});
    createClassyStore({handlers});
    const scale = {prefix: '$'};

    expect(options.ticks.callback.call(scale, 1)).toBe('$1');
    expect(handlers.onClick).toBe(registered);
    // UNSPECIFIED: what a function read from a snapshot does when it is called.
    expect(snapshot(store).options.ticks.callback.call(scale, 1)).toBe('$1');
    expect(store.options.ticks.callback.call(scale, 1)).toBe('undefined1');
  });

  it('a method read from the raw object or a snapshot is the plain function; a snapshot call that writes `this` throws', () => {
    const raw = {
      count: 0,
      inc() {
        this.count++;
      },
    };
    const original = raw.inc;
    const store = createClassyStore(raw);
    const first = snapshot(store);

    expect(raw.inc).toBe(original);
    expect(raw.inc).not.toBe(store.inc);
    expect(first.inc).not.toBe(store.inc);
    expect(() => first.inc()).toThrow(TypeError);
    expect(store.count).toBe(0);
    store.count = 5;
    expect(shallowEqual({inc: first.inc}, {inc: snapshot(store).inc})).toBe(
      true,
    );
  });

  it('replaced by another function, hands out a method of the new one', () => {
    const store = createClassyStore({
      n: 0,
      inc() {
        this.n++;
      },
    });
    const before = store.inc;
    const replacement = () => {
      store.n += 10;
    };
    store.inc = replacement;

    expect(store.inc).not.toBe(before);
    expect(store.inc).not.toBe(replacement);
    expect(snapshot(store).inc).toBe(replacement);
    store.inc();
    expect(store.n).toBe(10);
  });

  it('in a property that is read-only but configurable is still a method', () => {
    const fn = () => 1;
    const raw = {};
    Object.defineProperty(raw, 'f', {
      value: fn,
      writable: false,
      configurable: true,
    });
    const store = createClassyStore(raw as {f: () => number});

    expect(store.f).not.toBe(fn);
    expect(store.f).toBe(store.f);
  });
});

describe('a function handed out as it is', () => {
  it('a function in a list: found by includes() and indexOf(), and read back as itself', () => {
    const first = () => 'first';
    const second = () => 'second';
    const store = createClassyStore({fns: [first, second]});

    expect(store.fns[0]).toBe(first);
    expect(store.fns.indexOf(first)).toBe(0);
    expect(store.fns.includes(second)).toBe(true);
    expect(store.fns[1]()).toBe('second');
  });

  it('an own function property of an array is handed out as it is', () => {
    const fn = () => 1;
    const list = Object.assign([1], {fn});
    const store = createClassyStore({list});

    expect(store.list.fn).toBe(fn);
  });

  it('a class held as a value: itself, its statics, `new` and `instanceof`', () => {
    class Model {
      static label = 'model';
      static make() {
        return new Model();
      }
      v = 1;
    }
    const store = createClassyStore({Model});

    expect(store.Model).toBe(Model);
    expect(store.Model.label).toBe('model');
    expect(typeof store.Model.make).toBe('function');
    const made = new store.Model();
    expect(made).toBeInstanceOf(Model);
    expect(made).toBeInstanceOf(store.Model);
  });

  it('a built-in constructor held as a value is itself', () => {
    const store = createClassyStore({D: Date});

    expect(store.D).toBe(Date);
    expect(new store.D(0)).toBeInstanceOf(Date);
    expect(typeof store.D.now).toBe('function');
  });

  it('a class in the shape Babel emits for ES5, with a read-only `prototype`, is itself', () => {
    const BabelModel = (() => {
      function babelModel(this: {v: number}) {
        this.v = 1;
      }
      babelModel.label = 'babel';
      Object.defineProperty(babelModel, 'prototype', {writable: false});
      return babelModel;
    })();
    const store = createClassyStore({BabelModel});

    expect(store.BabelModel).toBe(BabelModel);
    expect(store.BabelModel.label).toBe('babel');
  });

  it('a frozen function is itself', () => {
    const frozen = Object.freeze(() => 2);
    const store = createClassyStore({frozen});

    expect(store.frozen).toBe(frozen);
  });

  it('a store made from a function, held by another store, is itself', () => {
    const fnStore = createClassyStore(Object.assign(() => 'called', {uses: 0}));
    const holder = createClassyStore({fn: fnStore});

    expect(holder.fn).toBe(fnStore);
  });

  it('the value of a read-only, non-configurable property is itself', () => {
    const fn = () => 1;
    const raw = {};
    Object.defineProperty(raw, 'f', {
      value: fn,
      writable: false,
      configurable: false,
      enumerable: true,
    });
    const store = createClassyStore(raw as {f: () => number});

    expect(store.f).toBe(fn);
  });

  it('a read-only definition through the store is no error, and the read is the function', () => {
    const store = createClassyStore<{n: number; toJSON?: () => string}>({
      n: 1,
    });
    let calls = 0;
    subscribe(store, () => calls++, {sync: true});
    const fn = () => 'json';

    Object.defineProperty(store, 'toJSON', {value: fn});

    expect(store.toJSON).toBe(fn);
    expect(calls).toBe(1);
    expect(JSON.stringify(store)).toBe('"json"');
  });

  it('after Object.freeze(store), an own function is itself, unbound', () => {
    const raw = {
      n: 0,
      inc() {
        this.n++;
      },
      arrow: () => 1,
    };
    const original = raw.inc;
    const store = createClassyStore(raw);
    const before = store.inc;

    Object.freeze(store);

    expect(store.inc).toBe(original);
    expect(store.inc).not.toBe(before);
    expect(store.arrow()).toBe(1);
  });

  it('after Object.freeze(raw), with no read before, an own function is itself', () => {
    const raw = {
      n: 0,
      inc() {
        this.n++;
      },
    };
    const store = createClassyStore(raw);
    Object.freeze(raw);

    expect(store.inc).toBe(raw.inc);
  });
});

describe('a constructor written as a `function`, held as a value', () => {
  type Ctor = {
    new (x: number): {x: number};
    (x: number): void;
    kind: string;
  };

  function makeCtor(): Ctor {
    function Ctor(this: {x: number}, x: number) {
      this.x = x;
    }
    Ctor.kind = 'ctor';
    return Ctor as unknown as Ctor;
  }

  it('is a method: not itself, without its statics', () => {
    const Ctor = makeCtor();
    const store = createClassyStore({x: 0, Ctor});

    expect(store.Ctor).not.toBe(Ctor);
    expect(store.Ctor.kind).toBeUndefined();
  });

  it('`new` on it builds a real instance and leaves the store alone', () => {
    const Ctor = makeCtor();
    const store = createClassyStore({x: 0, Ctor});
    let made: {x: number} | undefined;

    const heard = syncCalls(store, () => {
      made = new store.Ctor(5);
    });

    expect(made).toBeInstanceOf(Ctor);
    expect(made instanceof store.Ctor).toBe(false);
    expect(made?.x).toBe(5);
    expect(store.x).toBe(0);
    expect(heard).toBe(0);
  });

  it('called as a function, it writes the store', () => {
    const Ctor = makeCtor();
    const store = createClassyStore({x: 0, Ctor});

    store.Ctor(7);

    expect(store.x).toBe(7);
  });

  it('in the shape TypeScript emits for an ES5 class, with a writable `prototype`, is a method', () => {
    const TsModel = (() => {
      function tsModel(this: {v: number}) {
        this.v = 1;
      }
      tsModel.label = 'ts';
      return tsModel;
    })();
    const store = createClassyStore({
      n: 0,
      m: 0,
      TsModel,
      // The ES5 output of a shorthand method.
      inc: function (this: {n: number; m: number}) {
        this.n++;
        this.m++;
      },
    });

    expect(store.TsModel).not.toBe(TsModel);
    expect(store.TsModel.label).toBeUndefined();
    expect(syncCalls(store, () => store.inc())).toBe(1);
  });
});

describe('one method per object and function', () => {
  it('takes the name of the key it was first read under', () => {
    const shared = () => {};
    const store = createClassyStore({a: shared, b: shared});

    expect(store.b.name).toBe('b');
    expect(store.a.name).toBe('b');
    expect(store.a).toBe(store.b);
  });

  it('is named after the key for a shorthand method and an anonymous arrow', () => {
    const literal = createClassyStore({n: 0, inc() {}});
    const anonymous = createClassyStore({n: 0, go: (() => () => {})()});

    expect(literal.inc.name).toBe('inc');
    expect(anonymous.go.name).toBe('go');
  });

  // UNSPECIFIED: the name of a method read under a symbol key.
  it('is named after a symbol key by its description in the form `String()` gives', () => {
    const key = Symbol('tag');
    const store = createClassyStore({[key]: () => 1});

    expect(store[key].name).toBe('Symbol(tag)');
  });

  it('is bound to the store that holds it, whatever object the first read came through', () => {
    const store = createClassyStore({
      n: 0,
      inc() {
        this.n++;
      },
    });
    const other = {n: 0};

    const method = Reflect.get(store, 'inc', other) as () => void;
    method();

    expect(store.n).toBe(1);
    expect(other.n).toBe(0);
    expect(store.inc).toBe(method);
  });

  it('one function held by two stores writes the store it is called on', () => {
    const touch = {
      touch(this: {n: number}) {
        this.n++;
      },
    }.touch;
    const a = createClassyStore({n: 0, t: touch});
    const b = createClassyStore({n: 0, t: touch});

    b.t();

    expect(a.n).toBe(0);
    expect(b.n).toBe(1);
    expect(a.t).not.toBe(b.t);
  });

  it('`function` methods passed to another store and called there write their own store', () => {
    const store = createClassyStore({
      n: 0,
      m: 0,
      inc() {
        this.n++;
        this.m++;
      },
      f: function (this: {n: number; m: number}) {
        this.n++;
        this.m++;
      },
    });
    const other = createClassyStore<{
      fn: null | (() => void);
      fx: null | (() => void);
      list: (() => void)[];
    }>({fn: null, fx: null, list: []});

    other.fn = store.inc;
    other.fx = store.f;
    other.list.push(store.inc, store.f);

    expect(other.fn).toBe(store.inc);
    expect(other.list[0]).toBe(store.inc);
    expect(other.fx).toBe(store.f);
    expect(other.list[1]).toBe(store.f);
    expect(snapshot(other).fn).toBe(store.inc);
    const heard = syncCalls(store, () => {
      other.fn?.();
      other.fx?.();
      other.list[0]();
      other.list[1]();
    });
    expect(store.n).toBe(4);
    expect(heard).toBe(4);
  });
});

describe('a method written back', () => {
  it('to its own key is no change, and the read is the same method', () => {
    const store = createClassyStore({
      n: 0,
      a() {
        this.n++;
      },
      f: function (this: {n: number}) {
        this.n++;
      },
    });
    const readA = store.a;
    const readF = store.f;

    expect(
      syncCalls(store, () => {
        store.a = readA;
      }),
    ).toBe(0);
    expect(store.a).toBe(readA);
    expect(
      syncCalls(store, () => {
        store.f = readF;
      }),
    ).toBe(0);
    expect(store.f).toBe(readF);
  });

  it('to another key stores the function it wraps, and reads back as the same method', () => {
    const store = createClassyStore<{
      n: number;
      a(): void;
      f(): void;
      b: null | (() => void);
      c: null | (() => void);
      d?: () => void;
    }>({
      n: 0,
      a() {
        this.n++;
      },
      f: function (this: {n: number}) {
        this.n++;
      },
      b: null,
      c: null,
    });

    store.b = store.a;
    store.c = store.f;
    store.d = store.a;

    expect(store.b).toBe(store.a);
    expect(snapshot(store).b).toBe(snapshot(store).a);
    expect(store.c).toBe(store.f);
    expect(snapshot(store).c).toBe(snapshot(store).f);
    expect(snapshot(store).d).toBe(snapshot(store).a);
    expect(store.b?.name).toBe('a');
  });

  it('by a definition through the store stores the function it wraps', () => {
    const store = createClassyStore<{n: number; a(): void; b?: () => void}>({
      n: 0,
      a() {
        this.n++;
      },
    });

    Object.defineProperty(store, 'b', {
      value: store.a,
      writable: true,
      enumerable: true,
      configurable: true,
    });

    expect(snapshot(store).b).toBe(snapshot(store).a);
    expect(store.b).toBe(store.a);
  });

  it('a method of another object is stored as it is, and stays bound to it', () => {
    const source = createClassyStore({
      n: 0,
      inc() {
        this.n++;
      },
    });
    const other = createClassyStore<{fn: null | (() => void)}>({fn: null});

    other.fn = source.inc;
    other.fn?.();

    expect(snapshot(other).fn).toBe(source.inc);
    expect(source.n).toBe(1);
  });

  it('a method copied, pushed, or read by a copy of the proxy stays bound to its store', () => {
    const store = createClassyStore<{
      count: number;
      inc(): void;
      copy: null | (() => void);
      list: (() => void)[];
    }>({
      count: 0,
      inc() {
        this.count++;
      },
      copy: null,
      list: [],
    });
    store.copy = store.inc;
    store.list.push(store.inc);

    expect(store.copy).toBe(store.inc);
    expect(store.list[0]).toBe(store.inc);
    expect(store.list.includes(store.inc)).toBe(true);
    store.list[0]();
    expect(store.count).toBe(1);

    const g = createClassyStore({
      n: 0,
      inc() {
        this.n++;
      },
    });
    const h = createClassyStore({...g});
    h.inc();
    expect(g.n).toBe(1);
    expect(h.n).toBe(0);
  });

  it('a copy of a snapshot or of the raw object holds plain functions, so a store made from it is independent', () => {
    const defaults = {
      n: 0,
      inc() {
        this.n++;
      },
    };
    const c = createClassyStore(defaults);
    const d = createClassyStore({...defaults});
    d.inc();
    expect(c.n).toBe(0);
    expect(d.n).toBe(1);

    const e = createClassyStore({
      n: 0,
      inc() {
        this.n++;
      },
    });
    const f = createClassyStore({...snapshot(e)});
    f.inc();
    expect(e.n).toBe(0);
    expect(f.n).toBe(1);
  });

  it('a callback restored by assignment or by a definition is the same function on the snapshot', () => {
    const cb = () => {};
    const store = createClassyStore<{onSave?: null | (() => void)}>({
      onSave: null,
    });
    store.onSave = cb;
    const recorded = snapshot(store).onSave;
    delete store.onSave;
    store.onSave = recorded;
    expect(recorded).toBe(cb);
    expect(snapshot(store).onSave).toBe(cb);

    delete store.onSave;
    Object.defineProperty(store, 'onSave', {
      value: cb,
      writable: true,
      enumerable: true,
      configurable: true,
    });
    expect(snapshot(store).onSave).toBe(cb);
  });
});

describe('a getter that calls a function held in a field', () => {
  it('sees an arrow field replaced, on the store and on the snapshot', () => {
    class Label {
      count = 1;
      format = (n: number) => `a${n}`;

      get label() {
        return this.format(this.count);
      }
    }
    const store = createClassyStore(new Label());
    expect(store.label).toBe('a1');

    store.format = (n: number) => `b${n}`;

    expect(store.label).toBe('b1');
    expect(snapshot(store).label).toBe('b1');
  });

  it('sees a `function` expression field replaced', () => {
    const store = createClassyStore({
      fmt: ((x: number) => `a${x}`) as (x: number) => string,
      x: 1,
      get label() {
        return this.fmt(this.x);
      },
    });
    expect(store.label).toBe('a1');

    store.fmt = (x: number) => `b${x}`;

    expect(store.label).toBe('b1');
  });

  it('on a snapshot does not write the live store through an own method', () => {
    const store = createClassyStore({
      count: 0,
      hits: 0,
      touch() {
        this.hits++;
      },
      get doubled() {
        this.touch();
        return this.count * 2;
      },
    });
    let calls = 0;
    subscribe(store, () => calls++, {sync: true});

    try {
      snapshot(store).doubled;
    } catch {
      // Whether the write to the frozen snapshot throws is another rule's.
    }
    expect(store.hits).toBe(0);
    expect(calls).toBe(0);
  });
});

describe('a property made read-only after a first read', () => {
  it('by Object.freeze(raw): the read is the function', () => {
    const fa = () => 1;
    const a = {f: fa};
    const store = createClassyStore(a);
    store.f;

    Object.freeze(a);

    expect(store.f).toBe(fa);
  });

  it('by a definition through the store: the read is the function', () => {
    const fb = () => 1;
    const store = createClassyStore({f: fb, g: () => 2});
    store.f;

    Object.defineProperty(store, 'f', {writable: false, configurable: false});

    expect(store.f).toBe(fb);
  });

  it('by a definition through the store of another key: the read of a function already handed out is the method still', () => {
    const fb = () => 1;
    const store = createClassyStore({f: fb, g: 2});
    const first = store.f;

    Object.defineProperty(store, 'g', {writable: false, configurable: false});

    expect(store.f).toBe(first);
  });

  // UNSPECIFIED: what is done to the raw object behind a store. The short path cannot see this definition.
  it('by a definition on the raw object, behind the store: the next read throws a TypeError', () => {
    const fc = () => 1;
    const c = {f: fc};
    const store = createClassyStore(c);
    store.f;

    Object.defineProperty(c, 'f', {writable: false, configurable: false});

    expect(() => store.f).toThrow(TypeError);
  });

  // UNSPECIFIED: what is done to the raw object behind a store. Only a definition through the store that leaves a property read-only turns the short path off.
  it('by a definition on the raw object, after a writable definition through the store: the next read throws a TypeError', () => {
    const fw = () => 1;
    const w = {f: fw, g: 0};
    const store = createClassyStore(w);
    store.f;

    Object.defineProperty(store, 'g', {value: 1, writable: true});
    Object.defineProperty(w, 'f', {writable: false, configurable: false});

    expect(() => store.f).toThrow(TypeError);
  });

  // UNSPECIFIED: what is done to the raw object behind a store. A raw object that is not extensible but not frozen takes the short path too.
  it('by a definition on a raw object that is no longer extensible: the next read throws a TypeError', () => {
    const fe = () => 1;
    const e = {f: fe, n: 0};
    const store = createClassyStore(e);
    store.f;

    Object.preventExtensions(e);
    Object.defineProperty(e, 'f', {writable: false, configurable: false});

    expect(() => store.f).toThrow(TypeError);
  });

  it('by Object.seal(raw) and then a definition through the store: the read is the function', () => {
    const fs = () => 1;
    const raw = {f: fs};
    const store = createClassyStore(raw);
    store.f;

    Object.seal(raw);
    Object.defineProperty(store, 'f', {writable: false});

    expect(store.f).toBe(fs);
  });

  it('when the function itself is frozen after a first read: the read is the function', () => {
    const fd = () => 1;
    const store = createClassyStore({f: fd});
    const first = store.f;

    Object.freeze(fd);

    expect(first).not.toBe(fd);
    expect(store.f).toBe(fd);
  });

  it('an object no longer extensible still hands out the method of a writable property', () => {
    const fn = () => 1;
    const raw = {f: fn};
    const store = createClassyStore(raw);
    const first = store.f;

    Object.preventExtensions(raw);

    expect(store.f).toBe(first);
  });
});

describe('an arrow-function field of a ClassyStore subclass', () => {
  /**
   * A parent with an arrow field and a subclass whose arrow field overrides
   * it, compiled by Bun's transpiler with class fields as definitions or as
   * assignments, and run with this entry's `ClassyStore`.
   */
  function compileOverride(useDefineForClassFields: boolean) {
    const code = new Bun.Transpiler({
      loader: 'ts',
      tsconfig: {compilerOptions: {useDefineForClassFields}},
    }).transformSync(`
      class Parent extends ClassyStore {
        count = 0;
        bump = () => {
          this.count++;
        };
      }
      export class Child extends Parent {
        bump = () => {
          this.count++;
          this.count++;
        };
      }
    `);
    const Child = new Function(
      'ClassyStore',
      code.replace('export class Child', 'return class Child'),
    )(ClassyStore) as new () => {count: number; bump(): void};
    return {code, Child};
  }

  it('is one transaction, read through the store or taken from it', () => {
    class Counter extends ClassyStore {
      count = 0;
      bump = () => {
        this.count++;
        this.count++;
      };
    }
    const counter = new Counter();
    const {bump} = counter;

    expect(syncCalls(counter, () => counter.bump())).toBe(1);
    expect(syncCalls(counter, bump)).toBe(1);
    expect(counter.count).toBe(4);
  });

  it.each([
    {fields: 'definitions', useDefineForClassFields: true},
    {fields: 'assignments', useDefineForClassFields: false},
  ])(
    "overriding the parent's is one transaction, with class fields as $fields",
    ({useDefineForClassFields}) => {
      const {code, Child} = compileOverride(useDefineForClassFields);
      expect(code.includes('this.bump = ')).toBe(!useDefineForClassFields);
      const child = new Child();

      expect(syncCalls(child, () => child.bump())).toBe(1);
      expect(child.count).toBe(2);
    },
  );

  it('is named after its key, which is the name devtools gives its call', () => {
    class Counter extends ClassyStore {
      count = 0;
      set: (value: number) => void;
      constructor() {
        super();
        this.set = (value) => {
          this.count = value;
        };
      }
      bump = () => {
        this.count++;
      };
    }
    const counter = new Counter();
    const keys: (string | symbol)[] = [];
    setMethodHook((method, receiver, args, key) => {
      keys.push(key);
      return batch(() => Reflect.apply(method, receiver, args));
    });
    try {
      counter.bump();
      counter.set(5);
    } finally {
      setMethodHook(undefined);
    }

    expect(keys).toEqual(['bump', 'set']);
    expect(counter.bump.name).toBe('bump');
    expect(counter.set.name).toBe('set');
    expect(counter.count).toBe(5);
  });

  it("taken from a snapshot is the function stored, not the store's method", () => {
    class Counter extends ClassyStore {
      count = 0;
      bump = () => {
        this.count++;
        this.count++;
      };
    }
    const counter = new Counter();

    expect(snapshot(counter).bump).not.toBe(counter.bump);
    expect(snapshot(counter).bump).toBe(snapshot(counter).bump);
  });

  // UNSPECIFIED: how many notifications a call taken from a snapshot sends.
  it('called from a snapshot writes the live store, one notification per write', () => {
    class Counter extends ClassyStore {
      count = 0;
      bump = () => {
        this.count++;
        this.count++;
      };
    }
    const counter = new Counter();
    const taken = snapshot(counter).bump;

    expect(syncCalls(counter, taken)).toBe(2);
    expect(counter.count).toBe(2);
    expect(snapshot(counter).count).toBe(2);
  });
});
