import {afterAll, describe, expect, expectTypeOf, it, spyOn} from 'bun:test';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {
  ClassyStore,
  createClassyStore,
  PROXYABLE,
  type Snapshot,
  snapshot,
  subscribe,
} from './index';
import type {Clock} from './testHelpers/classyStoreClock/classyStoreClock';
import {withHistory} from './utils/index';

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
const wait = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

// ── One subclass, compiled the ways the repository can (decision 11) ─────────

const fixture = join(
  import.meta.dir,
  'testHelpers/classyStoreClock/classyStoreClock.ts',
);
const source = readFileSync(fixture, 'utf8');
const tsc = join(import.meta.dir, '../node_modules/.bin/tsc');
const outDir = mkdtempSync(join(tmpdir(), 'classy-store-compilations-'));
afterAll(() => rmSync(outDir, {recursive: true, force: true}));

const outputs = new Map<string, string>();

/** TypeScript's own compiler, ES2022, with class fields both ways. */
function typescript(useDefineForClassFields: boolean): string {
  const dir = join(outDir, `tsc-${useDefineForClassFields}`);
  const known = outputs.get(dir);
  if (known) return known;
  mkdirSync(dir);
  writeFileSync(join(dir, 'clock.ts'), source);
  const run = Bun.spawnSync(
    [
      tsc,
      'clock.ts',
      '--ignoreConfig',
      '--noCheck',
      '--noResolve',
      '--target',
      'es2022',
      '--module',
      'esnext',
      '--useDefineForClassFields',
      String(useDefineForClassFields),
      '--types',
      '',
      '--outDir',
      'out',
    ],
    {cwd: dir},
  );
  expect(run.stdout.toString()).toBe('');
  expect(run.exitCode).toBe(0);
  const code = readFileSync(join(dir, 'out/clock.js'), 'utf8');
  outputs.set(dir, code);
  return code;
}

/** Bun's transpiler, which the unit suite runs, with class fields both ways. */
function bun(useDefineForClassFields: boolean): string {
  return new Bun.Transpiler({
    loader: 'ts',
    tsconfig: {compilerOptions: {useDefineForClassFields}},
  }).transformSync(source);
}

const compilations = [
  {
    name: 'TypeScript, class fields as definitions',
    fields: 'defined',
    compile: () => typescript(true),
  },
  {
    name: 'TypeScript, class fields as assignments',
    fields: 'assigned',
    compile: () => typescript(false),
  },
  {
    name: "Bun's transpiler, class fields as definitions",
    fields: 'defined',
    compile: () => bun(true),
  },
  {
    name: "Bun's transpiler, class fields as assignments",
    fields: 'assigned',
    compile: () => bun(false),
  },
] as const;

/**
 * Run an output as a function given this entry's `ClassyStore`, so that it is
 * not a module of its own, which coverage would count as a source file.
 */
function load(code: string): typeof Clock {
  const body = code
    .replace(/^import .*$/m, '')
    .replace('export class Clock', 'return class Clock');
  expect(body).not.toContain('import ');
  return new Function('ClassyStore', body)(ClassyStore);
}

describe('ClassyStore on each compilation of one subclass', () => {
  it.each(compilations)(
    '$name: fields are emitted as expected',
    ({fields, compile}) => {
      const code = compile();
      expect(code).toContain('extends ClassyStore');
      // A definition is a field of the class; an assignment writes `this`.
      expect(code.includes('this.ticks = 0')).toBe(fields === 'assigned');
      expect(code.includes('addTwo = (')).toBe(true);
      expect(code.includes('this.addTwo = (')).toBe(fields === 'assigned');
    },
  );

  it.each(compilations)('$name: the four checks of V1', async ({compile}) => {
    const Compiled = load(compile());
    const clock = new Compiled('a', 5);

    // 1. The first snapshot is right.
    const first = snapshot(clock);
    expect(Object.isFrozen(first)).toBe(true);
    expect(Object.isFrozen(first.items)).toBe(true);
    expect(first).toMatchObject({ticks: 0, label: 'a', delay: 5, count: 0});
    expect(first.items).toEqual([]);
    expect(first instanceof Compiled && first instanceof ClassyStore).toBe(
      true,
    );
    expect(clock instanceof Compiled && clock instanceof ClassyStore).toBe(
      true,
    );

    // 2. An arrow method that pushes twice notifies once.
    let calls = 0;
    subscribe(clock, () => calls++, {sync: true});
    clock.addTwo('x', 'y');
    expect(calls).toBe(1);
    expect(snapshot(clock).count).toBe(2);
    expect(first.items).toEqual([]);

    // A prototype method is one notification too.
    calls = 0;
    clock.addOne('z');
    expect(calls).toBe(1);

    // 3. A field write is seen.
    calls = 0;
    clock.label = 'b';
    expect(calls).toBe(1);
    expect(snapshot(clock).label).toBe('b');

    // 4. The write of the timer the constructor started is seen.
    calls = 0;
    await wait(20);
    expect(calls).toBe(1);
    expect(snapshot(clock).ticks).toBe(1);
  });
});

// ── What a subclass is ───────────────────────────────────────────────────────

describe('a class that extends ClassyStore', () => {
  it('is a store from its first line: field initialisers and the constructor body write through it', () => {
    const seen: number[] = [];
    class Counter extends ClassyStore {
      count = 1;
      double = this.count * 2;
      constructor() {
        super();
        this.count = 3;
        seen.push(snapshot(this).count);
      }
    }
    const counter = new Counter();
    expect(seen).toEqual([3]);
    expect(snapshot(counter)).toMatchObject({count: 3, double: 2});
    expect(createClassyStore(counter)).toBe(counter);
  });

  it('a method bound in the constructor and an arrow field are one transaction each', () => {
    class Counter extends ClassyStore {
      count = 0;
      constructor() {
        super();
        this.twice = this.twice.bind(this);
      }
      twice() {
        this.count++;
        this.count++;
      }
      thrice = () => {
        this.count++;
        this.count++;
        this.count++;
      };
    }
    const counter = new Counter();
    let calls = 0;
    subscribe(counter, () => calls++, {sync: true});
    const {twice, thrice} = counter;
    twice();
    thrice();
    expect(calls).toBe(2);
    expect(counter.count).toBe(5);
  });

  it('a promise the constructor starts writes through the store', async () => {
    class Loader extends ClassyStore {
      rows: string[] = [];
      constructor() {
        super();
        Promise.resolve(['a', 'b']).then((rows) => {
          this.rows = rows;
        });
      }
    }
    const loader = new Loader();
    let calls = 0;
    subscribe(loader, () => calls++);
    await flush();
    expect(calls).toBe(1);
    expect(snapshot(loader).rows).toEqual(['a', 'b']);
  });

  it('is reactive wherever it is placed, with no marker', () => {
    class Row extends ClassyStore {
      done = false;
      toggle = () => {
        this.done = !this.done;
      };
    }
    const row = new Row();
    const list = createClassyStore({rows: [row], byId: {a: row}});
    expect(list.rows[0]).toBe(row);
    expect(list.byId.a).toBe(row);
    let calls = 0;
    subscribe(list, () => calls++, {sync: true});
    row.toggle();
    expect(calls).toBe(1);
    expect(snapshot(list).rows[0].done).toBe(true);
    expect(snapshot(list).rows[0]).toBe(snapshot(list).byId.a);
  });

  it('the same class without the base, through createClassyStore, loses the writes of an arrow field, which development reports', () => {
    class Plain {
      count = 0;
      inc = () => {
        this.count++;
      };
    }
    const warn = spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const plain = createClassyStore(new Plain());
      const before = snapshot(plain);
      let calls = 0;
      subscribe(plain, () => calls++, {sync: true});
      plain.inc();
      expect(calls).toBe(0);
      expect(snapshot(plain)).toBe(before);
      expect(before.count).toBe(0);
      expect(plain.count).toBe(1);
      // The lost write is reported (decision 36).
      expect(warn.mock.calls).toEqual([
        ['@codebelt/classy-store [lost-write]: count'],
      ]);
    } finally {
      warn.mockRestore();
    }
  });
});

// ── A #private field is never state (decision 11) ────────────────────────────

describe('a #private field', () => {
  class Vault extends ClassyStore {
    #secret = 1;
    shown = 0;
    bumpSecret() {
      this.#secret++;
    }
    reveal() {
      this.shown = this.#secret;
    }
    hasSecret() {
      return #secret in this;
    }
    get secret() {
      return this.#secret;
    }
  }

  it('can be used on the live store, and a write to it notifies no one', () => {
    const vault = new Vault();
    let calls = 0;
    subscribe(vault, () => calls++, {sync: true});
    vault.bumpSecret();
    expect(calls).toBe(0);
    expect(vault.hasSecret()).toBe(true);
    vault.reveal();
    expect(calls).toBe(1);
    expect(vault.shown).toBe(2);
  });

  it('is not in a snapshot: its keys leave it out, and a getter that reads it throws', () => {
    const snap = snapshot(new Vault());
    expect(Reflect.ownKeys(snap)).toEqual(['shown']);
    expect(() => snap.secret).toThrow(TypeError);
  });
});

// ── Nested class instances stay opt-in (decision 11) ─────────────────────────

describe('static [PROXYABLE] = false', () => {
  it('keeps an instance opaque on purpose: held by reference, never proxied', () => {
    class Opaque {
      static [PROXYABLE] = false;
      n = 0;
      bump() {
        this.n++;
      }
    }
    const raw = new Opaque();
    const store = createClassyStore({item: raw});
    expect(store.item).toBe(raw);
    expect(snapshot(store).item).toBe(raw);
    let calls = 0;
    subscribe(store, () => calls++, {sync: true});
    store.item.bump();
    expect(calls).toBe(0);
    expect(raw.n).toBe(1);
  });
});

// ── Shapes and types (spike-classes-2.md, V6) ────────────────────────────────

class Todos extends ClassyStore {
  items: {text: string; done: boolean}[] = [];
  get open(): number {
    return this.items.filter((item) => !item.done).length;
  }
  add = (text: string): void => {
    this.items.push({text, done: false});
  };
  clear(): void {
    this.items = [];
  }
}

class Box<T> extends ClassyStore {
  value: T;
  constructor(value: T) {
    super();
    this.value = value;
  }
  put = (value: T): void => {
    this.value = value;
  };
}

abstract class Shape extends ClassyStore {
  size = 1;
  abstract get area(): number;
  grow = (): void => {
    this.size++;
    this.size++;
  };
}
class Square extends Shape {
  get area(): number {
    return this.size * this.size;
  }
}

class Base extends ClassyStore {
  a = 1;
  incA = (): void => {
    this.a++;
  };
}
class Mid extends Base {
  b = 2;
  incB = (): void => {
    this.b++;
    this.a++;
  };
}
class Leaf extends Mid {
  c = 3;
  constructor(c: number) {
    super();
    this.c = c;
  }
  get sum(): number {
    return this.a + this.b + this.c;
  }
}

class Counted extends ClassyStore {
  static made = 0;
  static create(): Counted {
    return new Counted();
  }
  static get kind(): string {
    return 'counted';
  }
  n = 0;
  constructor() {
    super();
    Counted.made++;
  }
}

class Marked extends ClassyStore {
  static [PROXYABLE] = true;
  done = false;
  toggle = (): void => {
    this.done = !this.done;
  };
}

describe('ClassyStore shapes and types', () => {
  it('is typed as a constructor of an object that takes no arguments', () => {
    expectTypeOf(ClassyStore).toEqualTypeOf<new () => object>();
    class Named extends ClassyStore {
      constructor(readonly name: string) {
        // @ts-expect-error The base class takes no arguments.
        super(name);
      }
    }
    expect(new Named('a').name).toBe('a');
  });

  it('Snapshot<Sub> keeps fields read-only, getters and the signatures of methods', () => {
    expectTypeOf(new Todos()).toEqualTypeOf<Todos>();
    expectTypeOf<Snapshot<Todos>['items']>().toEqualTypeOf<
      readonly {readonly text: string; readonly done: boolean}[]
    >();
    expectTypeOf<Snapshot<Todos>['open']>().toEqualTypeOf<number>();
    expectTypeOf<Snapshot<Todos>['add']>().toEqualTypeOf<
      (text: string) => void
    >();
    expectTypeOf<Snapshot<Todos>['clear']>().toEqualTypeOf<() => void>();
    const todos = new Todos();
    expectTypeOf(snapshot(todos)).toEqualTypeOf<Snapshot<Todos>>();
    expectTypeOf(createClassyStore(todos)).toEqualTypeOf<Todos>();
    todos.add('a');
    expect(snapshot(todos).open).toBe(1);
  });

  it('a generic subclass keeps its type parameter', () => {
    const box = new Box(1);
    expectTypeOf(box).toEqualTypeOf<Box<number>>();
    expectTypeOf<Parameters<typeof box.put>[0]>().toEqualTypeOf<number>();
    expectTypeOf<Snapshot<Box<{n: number}>>['value']>().toEqualTypeOf<{
      readonly n: number;
    }>();
    // @ts-expect-error A string is not a number.
    box.put('x');
    box.put(2);
    expect(snapshot(box).value).toBe(2);
  });

  it('an abstract subclass cannot be made by type; a concrete one works on both layers', () => {
    // @ts-expect-error An abstract class cannot be made.
    expect(() => new Shape()).not.toThrow();
    const square = new Square();
    let calls = 0;
    subscribe(square, () => calls++, {sync: true});
    square.grow();
    expect(calls).toBe(1);
    expect(square.area).toBe(9);
    expect(snapshot(square).area).toBe(9);
    expect(square instanceof Shape && square instanceof ClassyStore).toBe(true);
  });

  it('a subclass of a subclass: the arrow methods of each level are one transaction each', () => {
    const leaf = new Leaf(10);
    expectTypeOf(leaf).toEqualTypeOf<Leaf>();
    expectTypeOf<Snapshot<Leaf>['incA']>().toEqualTypeOf<() => void>();
    let calls = 0;
    subscribe(leaf, () => calls++, {sync: true});
    leaf.incA();
    leaf.incB();
    expect(calls).toBe(2);
    expect(snapshot(leaf)).toMatchObject({a: 3, b: 3, c: 10, sum: 16});
    expect(leaf instanceof Leaf && leaf instanceof Mid).toBe(true);
    expect(leaf instanceof Base && leaf instanceof ClassyStore).toBe(true);
    const snap = snapshot(leaf);
    expect(snap instanceof Leaf && snap instanceof ClassyStore).toBe(true);
  });

  it('static members: a factory, a counter the constructor writes, a static getter', () => {
    const before = Counted.made;
    const counted = Counted.create();
    expectTypeOf(counted).toEqualTypeOf<Counted>();
    expect(Counted.made).toBe(before + 1);
    expect(Counted.kind).toBe('counted');
    expect(counted.constructor).toBe(Counted);
    expect((counted.constructor as typeof Counted).kind).toBe('counted');
    expect((snapshot(counted).constructor as typeof Counted).kind).toBe(
      'counted',
    );
    expect(createClassyStore(counted)).toBe(counted);
  });

  it('instanceof holds on the store and its snapshot, and createClassyStore returns the same store', () => {
    const todos = new Todos();
    expect(todos instanceof Todos).toBe(true);
    expect(todos instanceof ClassyStore).toBe(true);
    expect(snapshot(todos) instanceof Todos).toBe(true);
    expect(snapshot(todos) instanceof ClassyStore).toBe(true);
    expect(createClassyStore(todos)).toBe(todos);
    expect(createClassyStore(createClassyStore(todos))).toBe(todos);
  });

  it('a subclass that also sets static [PROXYABLE] = true is the same store, and undo keeps its row', async () => {
    const marked = new Marked();
    expect(createClassyStore(marked)).toBe(marked);
    const holder = createClassyStore({rows: [marked]});
    expect(holder.rows[0]).toBe(marked);
    let calls = 0;
    subscribe(holder, () => calls++, {sync: true});
    marked.toggle();
    expect(calls).toBe(1);
    expect(snapshot(holder).rows[0].done).toBe(true);
    const history = withHistory(holder);
    marked.toggle();
    await flush();
    history.undo();
    expect(holder.rows[0]).toBe(marked);
    expect(marked.done).toBe(true);
    history.dispose();
  });
});
