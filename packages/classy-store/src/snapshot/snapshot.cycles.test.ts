import {describe, expect, it} from 'bun:test';
import {createClassyStore, shallowEqual, snapshot} from '../index';
import {cloneSnapshotValue} from '../utils/cloneSnapshot/cloneSnapshot';
import {persist, subscribeKey, withHistory} from '../utils/index';

// Decision 44: a snapshot of a store that refers to itself keeps the cycle.

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/** Every object reachable from a snapshot through its data, each once. */
function reach(root: object): Set<object> {
  const seen = new Set<object>([root]);
  for (const node of seen) {
    for (const key of Reflect.ownKeys(node)) {
      const descriptor = Object.getOwnPropertyDescriptor(node, key);
      const value = descriptor?.value;
      if (typeof value === 'object' && value !== null) seen.add(value);
    }
  }
  return seen;
}

const everyFrozen = (root: object) =>
  [...reach(root)].every((node) => Object.isFrozen(node));

type Self = {n: number; other: {m: number}; self?: Self};

function selfStore() {
  const store = createClassyStore<Self>({n: 1, other: {m: 1}});
  store.self = store;
  return store;
}

describe('a snapshot keeps a cycle', () => {
  it('a store that holds itself gives a frozen snapshot that holds itself', () => {
    const store = selfStore();

    const snap = snapshot(store);

    expect(snap.self).toBe(snap);
    expect(everyFrozen(snap)).toBe(true);
    expect(snapshot(store)).toBe(snap);
    expect(snapshot(store.self as Self)).toBe(snap);
  });

  it('a write gives a new root that holds itself; the old one still holds itself', () => {
    const store = selfStore();
    const before = snapshot(store);

    store.n = 2;
    const after = snapshot(store);

    expect(after).not.toBe(before);
    expect(after.self).toBe(after);
    expect(before.self).toBe(before);
    expect(before.n).toBe(1);
    expect(after.n).toBe(2);
    // `other` is not on the cycle: it keeps its snapshot.
    expect(after.other).toBe(before.other);
  });

  it('a snapshot taken before the cycle is untouched, and one after the cycle is broken has no self', () => {
    const store = createClassyStore<Self>({n: 1, other: {m: 1}});
    const before = snapshot(store);
    store.self = store;
    expect(snapshot(store).self).toBe(snapshot(store));

    delete store.self;

    const after = snapshot(store);
    expect('self' in before).toBe(false);
    expect('self' in after).toBe(false);
    expect(after.other).toBe(before.other);
  });

  it('a cycle made before the store is created is kept', () => {
    const raw = {name: 'root'} as {name: string; self: unknown};
    raw.self = raw;
    const store = createClassyStore(raw);

    const snap = snapshot(store);

    expect(snap.self).toBe(snap);
    expect(Object.isFrozen(snap)).toBe(true);
  });

  it('a ring of two keeps both edges, and each node is the one inside the root', () => {
    const store = createClassyStore<{
      a: {name: string; b?: unknown};
      b: {name: string; a?: unknown};
    }>({a: {name: 'a'}, b: {name: 'b'}});
    store.a.b = store.b;
    store.b.a = store.a;

    const snap = snapshot(store);

    expect(snap.a.b).toBe(snap.b);
    expect(snap.b.a).toBe(snap.a);
    expect(everyFrozen(snap)).toBe(true);
    expect(snapshot(store.a)).toBe(snap.a);
    expect(snapshot(store.b)).toBe(snap.b);
  });

  it('a ring of two first taken from one of its nodes is the ring inside the root', () => {
    const store = createClassyStore<{
      a: {name: string; b?: unknown};
      b: {name: string; a?: unknown};
    }>({a: {name: 'a'}, b: {name: 'b'}});
    store.a.b = store.b;
    store.b.a = store.a;

    const a = snapshot(store.a) as {b: {a: unknown}};

    expect(a.b.a).toBe(a);
    expect(snapshot(store).a as unknown).toBe(a);
  });

  it('a list that holds itself keeps its length and holds itself', () => {
    const store = createClassyStore<{list: unknown[]}>({list: [1]});
    store.list.push(store.list);

    const snap = snapshot(store);

    expect(snap.list.length).toBe(2);
    expect(snap.list[0]).toBe(1);
    expect(snap.list[1]).toBe(snap.list);
    expect(Object.isFrozen(snap.list)).toBe(true);
    expect(Array.isArray(snap.list)).toBe(true);
  });

  it('a sparse list that holds itself keeps its holes', () => {
    const raw: unknown[] = [];
    raw[3] = raw;
    const store = createClassyStore({list: raw});

    const snap = snapshot(store);

    expect(snap.list.length).toBe(4);
    expect(0 in snap.list).toBe(false);
    expect(snap.list[3]).toBe(snap.list);
  });

  it('a cycle inside a nested object that was never read is kept', () => {
    const inner = {self: null as unknown};
    inner.self = inner;
    const store = createClassyStore({outer: {nested: inner}});

    const snap = snapshot(store);

    expect(snap.outer.nested.self).toBe(snap.outer.nested);
    expect(everyFrozen(snap)).toBe(true);
  });

  it('two stores that hold each other give snapshots that hold each other', () => {
    type Peer = {name: string; peer?: Peer};
    const left = createClassyStore<Peer>({name: 'left'});
    const right = createClassyStore<Peer>({name: 'right'});
    left.peer = right;
    right.peer = left;

    const snap = snapshot(left);

    expect(snap.peer?.peer).toBe(snap);
    expect(snapshot(right)).toBe(snap.peer as Peer);
  });
});

describe('what a cycle costs: structural sharing', () => {
  type Row = {id: number; value: number; parent?: unknown};

  function tree(rows: number, withParents: boolean) {
    const store = createClassyStore<{
      plain: {x: number};
      children: Row[];
    }>({
      plain: {x: 1},
      children: Array.from({length: rows}, (_, id) => ({id, value: 0})),
    });
    if (withParents) for (const child of store.children) child.parent = store;
    return store;
  }

  it('everything on a cycle gets a new snapshot on a write to any of it', () => {
    const store = tree(5, true);
    const before = snapshot(store);
    expect(before.children.every((row) => row.parent === before)).toBe(true);

    store.children[3].value = 1;
    const after = snapshot(store);

    expect(after.children.every((row) => row.parent === after)).toBe(true);
    expect(
      after.children.filter((row, i) => row === before.children[i]),
    ).toEqual([]);
    // `plain` is not on the cycle: it keeps its snapshot.
    expect(after.plain).toBe(before.plain);
  });

  it('without the cycle, only the written row gets a new snapshot', () => {
    const store = tree(5, false);
    const before = snapshot(store);

    store.children[3].value = 1;
    const after = snapshot(store);

    expect(
      after.children.filter((row, i) => row !== before.children[i]),
    ).toEqual([after.children[3]]);
    expect(after.plain).toBe(before.plain);
  });

  it('an object held by a node on a cycle, and not on it, keeps its snapshot', () => {
    const store = createClassyStore<{
      a: {x: {v: number}; b?: unknown};
      b: {n: number; a?: unknown};
    }>({a: {x: {v: 1}}, b: {n: 0}});
    store.a.b = store.b;
    store.b.a = store.a;
    const before = snapshot(store);

    store.b.n = 1;
    const after = snapshot(store);

    expect(after.a).not.toBe(before.a);
    expect(after.b).not.toBe(before.b);
    expect(after.a.x).toBe(before.a.x);
  });
});

describe('a build that fails part-way', () => {
  /** A raw object whose key list can be made to throw. */
  function failingObject() {
    const state = {armed: false};
    const object = new Proxy(
      {x: 1},
      {
        ownKeys(target) {
          if (state.armed) throw new Error('ownKeys failed');
          return Reflect.ownKeys(target);
        },
      },
    );
    return {state, object};
  }

  it('leaves nothing cached that points to an unfinished snapshot', () => {
    const failing = failingObject();
    const store = createClassyStore<{
      a: {root?: unknown; n: number};
      bad: {x: number};
    }>({a: {n: 1}, bad: failing.object});
    store.a.root = store;
    snapshot(store);
    store.a.n = 2;
    // `bad` must be built again too, so that the build reaches its key list
    // after `a` is finished.
    store.bad.x = 2;

    failing.state.armed = true;
    expect(() => snapshot(store)).toThrow('ownKeys failed');
    failing.state.armed = false;

    const next = snapshot(store);
    expect(next.a.root).toBe(next);
    expect(Object.isFrozen(next.a)).toBe(true);
    expect(Object.isFrozen(next.a.root)).toBe(true);
    expect(next.a.n).toBe(2);
    expect(next.bad.x).toBe(2);
  });

  it('keeps what an earlier call cached', () => {
    const failing = failingObject();
    const store = createClassyStore<{
      kept: {v: number};
      bad: {x: number};
    }>({kept: {v: 1}, bad: failing.object});
    const before = snapshot(store);
    store.bad.x = 2;

    failing.state.armed = true;
    expect(() => snapshot(store)).toThrow('ownKeys failed');
    failing.state.armed = false;

    expect(snapshot(store).kept).toBe(before.kept);
  });
});

describe('getters and utilities on a snapshot with a cycle', () => {
  class Model {
    n = 1;
    me?: Model;

    get double() {
      return this.n * 2;
    }

    get viaCycle() {
      return (this.me as Model).n + 1;
    }
  }

  it('getters read through the cycle', () => {
    const store = createClassyStore(new Model());
    store.me = store;

    const snap = snapshot(store);

    expect(snap.me).toBe(snap);
    expect(snap.double).toBe(2);
    expect(snap.viaCycle).toBe(2);
    expect((snap.me as Model).double).toBe(2);
    expect(shallowEqual(snap, snapshot(store))).toBe(true);
  });

  it('a mutable copy and a structured clone keep the cycle', () => {
    const snap = snapshot(selfStore());

    const copy = cloneSnapshotValue(snap, new WeakMap()) as Self;
    const clone = structuredClone(snap) as Self;

    expect(copy.self).toBe(copy);
    expect(Object.isFrozen(copy)).toBe(false);
    expect(clone.self).toBe(clone);
  });

  it('JSON.stringify throws a TypeError, as it does for the store', () => {
    const store = selfStore();

    expect(() => JSON.stringify(snapshot(store))).toThrow(TypeError);
    expect(() => JSON.stringify(store)).toThrow(TypeError);
  });

  it('subscribeKey hears a write', () => {
    const store = selfStore();
    const seen: number[] = [];
    const stop = subscribeKey(store, 'n', (value) => seen.push(value), {
      sync: true,
    });

    store.n++;
    stop();

    expect(seen).toEqual([2]);
  });

  function memoryStorage() {
    const memory = new Map<string, string>();
    return {
      memory,
      storage: {
        getItem: (key: string) => memory.get(key) ?? null,
        setItem: (key: string, value: string) => void memory.set(key, value),
        removeItem: (key: string) => void memory.delete(key),
      },
    };
  }

  it('persist reports the JSON failure through onError and stores nothing', async () => {
    const {memory, storage} = memoryStorage();
    const store = selfStore();
    const errors: [unknown, string][] = [];
    const handle = persist(store, {
      name: 'cyclic',
      storage,
      onError: (error, operation) => void errors.push([error, operation]),
    });
    await handle.hydrated;

    store.n = 2;
    await flush();

    expect(memory.has('cyclic')).toBe(false);
    expect(errors).toHaveLength(1);
    expect(errors[0][0]).toBeInstanceOf(TypeError);
    expect(errors[0][1]).toBe('write');
    handle.dispose();
  });

  it('persist stores the fields that leave the cycle out', async () => {
    const {memory, storage} = memoryStorage();
    const store = selfStore();
    const handle = persist(store, {
      name: 'picked',
      storage,
      properties: ['n', 'other'],
    });
    await handle.hydrated;

    store.n = 3;
    await flush();

    expect(JSON.parse(memory.get('picked') as string).state).toEqual({
      n: 3,
      other: {m: 1},
    });
    handle.dispose();
  });
});

describe('withHistory on a store that holds itself', () => {
  it('undo and redo put the store back as its own field', async () => {
    const store = selfStore();
    const history = withHistory(store);
    store.n = 2;
    await flush();
    store.n = 3;
    await flush();

    history.undo();
    expect(store.n).toBe(2);
    expect(store.self).toBe(store);
    expect(snapshot(store).self).toBe(snapshot(store));

    history.redo();
    expect(store.n).toBe(3);
    expect(store.self).toBe(store);
    history.dispose();
  });

  it('undo removes a cycle made after the entry, and redo makes it again', async () => {
    const store = createClassyStore<Self>({n: 1, other: {m: 1}});
    const history = withHistory(store);
    store.self = store;
    await flush();

    history.undo();
    expect('self' in store).toBe(false);

    history.redo();
    expect(store.self).toBe(store);
    history.dispose();
  });

  it('undo on a class store that holds itself puts back the store, not its snapshot', async () => {
    class Node {
      n = 1;
      me?: Node;
    }
    const store = createClassyStore(new Node());
    store.me = store;
    const history = withHistory(store);
    store.n = 2;
    await flush();

    history.undo();

    expect(store.n).toBe(1);
    expect(store.me).toBe(store);
    history.dispose();
  });
});
