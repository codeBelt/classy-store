import {afterEach, describe, expect, it} from 'bun:test';
import {reactiveMap} from '../../collections/index';
import {
  ClassyStore,
  createClassyStore,
  PROXYABLE,
  snapshot,
  subscribe,
} from '../../index';
import {withHistory} from '../history/history';
import {persist} from './persist';
import type {PersistHandle, PersistOptions} from './persist.types';

// What a restore may write into. Data is replaced; an object with behaviour of
// its own, or one something subscribes to, is restored in place (decision 49).

const handles: PersistHandle[] = [];
const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

afterEach(() => {
  for (const handle of handles.splice(0)) handle.dispose();
});

function restore<T extends object>(
  store: T,
  state: Record<string, unknown>,
  options: Partial<PersistOptions<T>> = {},
) {
  const box = {saved: JSON.stringify({version: 0, state})};
  const handle = persist(store, {
    name: 'k',
    storage: {
      getItem: () => box.saved,
      setItem: (_name, value) => {
        box.saved = value;
      },
      removeItem: () => {},
    },
    ...options,
  });
  handles.push(handle);
  return {handle, saved: () => JSON.parse(box.saved).state};
}

describe('a restore gives every field the data that was saved', () => {
  type Tab = {id: number};
  class Tabs {
    active: Tab;
    tabs: Tab[] = [{id: 1}, {id: 2}];
    constructor() {
      this.active = this.tabs[0];
    }
  }
  class TabsListFirst {
    tabs: Tab[] = [{id: 1}, {id: 2}];
    active = this.tabs[0];
  }

  it.each([
    ['before the list', () => createClassyStore(new Tabs())],
    ['after the list', () => createClassyStore(new TabsListFirst())],
  ])('a row the store holds twice, declared %s', async (_, create) => {
    const store = create();
    const {saved} = restore(store, {active: {id: 2}, tabs: [{id: 1}, {id: 2}]});
    expect(snapshot(store).active).toEqual({id: 2});
    expect(snapshot(store).tabs).toEqual([{id: 1}, {id: 2}]);
    store.tabs.push({id: 3});
    await tick();
    expect(saved()).toEqual({
      active: {id: 2},
      tabs: [{id: 1}, {id: 2}, {id: 3}],
    });
  });

  it('a row the store holds twice stays one row while its data is the same', () => {
    const store = createClassyStore(new TabsListFirst());
    restore(store, {active: {id: 1}, tabs: [{id: 1}, {id: 5}]});
    expect(store.active).toBe(store.tabs[0]);
    expect(snapshot(store).tabs).toEqual([{id: 1}, {id: 5}]);
  });

  it('a field that is not persisted keeps its data', () => {
    const selected = createClassyStore(new TabsListFirst());
    restore(selected, {active: {id: 2}}, {properties: ['active']});
    expect(snapshot(selected).tabs).toEqual([{id: 1}, {id: 2}]);
    const listed = createClassyStore(new TabsListFirst());
    restore(
      listed,
      {tabs: [{id: 0}, {id: 1}, {id: 2}]},
      {properties: ['tabs']},
    );
    expect(snapshot(listed).active).toEqual({id: 1});
  });

  it('a list with holes, a key without a value and an object met twice', () => {
    const store = createClassyStore({
      slots: new Array(5) as unknown[],
      sparse: {b: 1} as Record<string, unknown>,
      first: {n: 1},
      second: {n: 5},
    });
    const {first} = store;
    const shared = {n: 1};
    restore(
      store,
      {slots: []},
      {
        merge: (saved) => ({
          ...saved,
          sparse: {a: undefined},
          first: shared,
          second: shared,
        }),
      },
    );
    expect(store.slots).toHaveLength(0);
    expect(Object.keys(store.sparse)).toEqual(['a']);
    expect(store.first).toBe(first);
    expect(store.second).toBe(first);
  });

  it('a plain object that has a key the record lacks is replaced', () => {
    const store = createClassyStore({
      filters: {a: 1, b: 2} as Record<string, number>,
    });
    restore(store, {filters: {a: 1}});
    expect(snapshot(store).filters).toEqual({a: 1});
  });

  it('a record of another kind than the field replaces it, also where the object has methods', () => {
    const doc = {n: 1, run: () => 1};
    const store = createClassyStore({doc: doc as unknown});
    restore(store, {doc: [1, 2]});
    expect(snapshot(store).doc).toEqual([1, 2]);
    expect(doc.n).toBe(1);
  });

  it('the second place of an object takes a key the object has as an accessor or a function', () => {
    const create = () => {
      const shared: Record<string, unknown> = {
        a: 1,
        c: 3,
        run: () => 1,
        get b() {
          return 2;
        },
      };
      return createClassyStore({first: shared, second: shared});
    };
    const byGetter = create();
    restore(byGetter, {first: {a: 1, c: 3}, second: {a: 1, b: 2}});
    expect(snapshot(byGetter).second).toEqual({a: 1, b: 2});

    const byFunction = create();
    const {run} = byFunction.first;
    restore(
      byFunction,
      {},
      {
        merge: () => ({first: {a: 1, c: 3}, second: {a: 1, run}}),
      },
    );
    expect(Object.keys(byFunction.second)).toEqual(['a', 'run']);
    expect(byFunction.first.c).toBe(3);
  });

  it('an object with methods held twice takes one value, and the other place gets its data', () => {
    class Item extends ClassyStore {
      id = 0;
      rename = (id: number) => {
        this.id = id;
      };
      static of(id: number) {
        const item = new Item();
        item.id = id;
        return item;
      }
    }
    class Items extends ClassyStore {
      list = [Item.of(1), Item.of(2)];
      active = this.list[0];
    }
    const same = new Items();
    restore(same, {list: [{id: 7}, {id: 2}], active: {id: 7}});
    expect(same.active).toBe(same.list[0]);
    same.active.rename(8);
    expect(same.list[0].id).toBe(8);

    const other = new Items();
    restore(other, {list: [{id: 1}, {id: 2}], active: {id: 2}});
    expect(JSON.parse(JSON.stringify(snapshot(other)))).toEqual({
      list: [{id: 1}, {id: 2}],
      active: {id: 2},
    });
  });
});

describe('a restore does not write into the objects a store was given', () => {
  it('a constant that holds the defaults keeps them', () => {
    const DEFAULTS = {
      status: 'all',
      tags: [] as string[],
      range: {from: 0, to: 9},
    };
    class Filters {
      filters = DEFAULTS;
      reset() {
        this.filters = DEFAULTS;
      }
    }
    const store = createClassyStore(new Filters());
    restore(store, {
      filters: {status: 'done', tags: ['x'], range: {from: 1, to: 9}},
    });
    expect(snapshot(store).filters).toEqual({
      status: 'done',
      tags: ['x'],
      range: {from: 1, to: 9},
    });
    expect(DEFAULTS).toEqual({
      status: 'all',
      tags: [],
      range: {from: 0, to: 9},
    });
    store.reset();
    expect(snapshot(store).filters.status).toBe('all');
    const second = createClassyStore(new Filters());
    expect(second.filters.status).toBe('all');
  });
});

describe('a restore keeps the objects something else relies on', () => {
  it('an object something subscribes to, and one a history records', async () => {
    const store = createClassyStore({
      doc: {title: 'draft'},
      settings: {theme: 'light'},
      rows: [{id: 1}],
    });
    const history = withHistory(store.doc);
    const {doc, settings, rows} = store;
    let told = 0;
    const stop = subscribe(settings, () => told++, {sync: true});
    const stopRow = subscribe(rows[0], () => {});
    const row = rows[0];
    restore(store, {
      doc: {title: 'saved'},
      settings: {theme: 'dark'},
      rows: [{id: 2}],
    });
    expect(store.doc).toBe(doc);
    expect(store.settings).toBe(settings);
    expect(settings.theme).toBe('dark');
    expect(told).toBe(1);
    await tick();
    history.undo();
    expect(store.doc.title).toBe('draft');
    // The place in a list says nothing about which row it is.
    expect(store.rows[0]).not.toBe(row);
    expect(row.id).toBe(1);
    stop();
    stopRow();
    history.dispose();
  });

  it('a list something subscribes to, but not a row of it', () => {
    const store = createClassyStore({rows: [{id: 1}, {id: 2}]});
    const {rows} = store;
    const [first] = rows;
    subscribe(rows, () => {});
    subscribe(first, () => {});
    restore(store, {rows: [{id: 2}, {id: 1}]});
    expect(store.rows).toBe(rows);
    expect(snapshot(rows)).toEqual([{id: 2}, {id: 1}]);
    expect(first.id).toBe(1);
    expect(store.rows[0]).not.toBe(first);
  });

  it('and gives such an object a key it did not have', () => {
    const store = createClassyStore({doc: {n: 1} as Record<string, number>});
    const {doc} = store;
    subscribe(doc, () => {});
    restore(store, {doc: {n: 2, extra: 3}});
    expect(store.doc).toBe(doc);
    expect(snapshot(doc)).toEqual({n: 2, extra: 3});
  });

  it('a store inside a plain object and inside a list', () => {
    class Child extends ClassyStore {
      count = 0;
      bump = () => {
        this.count++;
      };
    }
    const store = createClassyStore({
      group: {name: 'a', child: new Child()},
      list: [new Child()],
    });
    const {child} = store.group;
    const [first] = store.list;
    restore(store, {
      group: {name: 'b', child: {count: 4}},
      list: [{count: 5}, {count: 6}],
    });
    expect(store.group.name).toBe('b');
    expect(store.group.child).toBe(child);
    store.group.child.bump();
    expect(child.count).toBe(5);
    expect(store.list[0]).toBe(first);
    store.list[0].bump();
    expect(first.count).toBe(6);
    expect(snapshot(store).list[1]).toEqual({count: 6} as never);
  });
});

describe('a merge function that hands back a part of the current state', () => {
  class Child extends ClassyStore {
    count = 0;
    bump() {
      this.count++;
    }
    add = () => {
      this.count++;
    };
  }
  class Marked {
    static [PROXYABLE] = true;
    n = 1;
    up() {
      this.n++;
    }
  }
  class App extends ClassyStore {
    a = 1;
    child = new Child();
    list = [new Child()];
    marked = new Marked();
    map = reactiveMap([['x', 1]]);
    group = {deep: new Child()};
  }

  it('keeps the live objects of the fields the record lacks', () => {
    const app = new App();
    const {child, list, marked, map} = app;
    const {deep} = app.group;
    restore(app, {a: 2}, {merge: (saved, current) => ({...current, ...saved})});
    expect(app.a).toBe(2);
    expect(app.child).toBe(child);
    app.child.bump();
    app.child.add();
    expect(child.count).toBe(2);
    expect(app.list).toBe(list);
    app.list[0].bump();
    expect(app.marked).toBe(marked);
    expect(app.map).toBe(map);
    expect(app.group.deep).toBe(deep);
  });

  it('keeps a live object it puts elsewhere, in a new list, or takes over the record', () => {
    const app = new App();
    const {child} = app;
    const [row] = app.list;
    restore(
      app,
      {a: 2, child: {count: 9}, list: [{count: 3}]},
      {
        merge: (saved, current) => ({
          ...saved,
          child: current.child,
          list: [...(current.list as unknown[]), ...(saved.list as unknown[])],
          group: {deep: (current.list as unknown[])[0]},
        }),
      },
    );
    expect(app.child).toBe(child);
    expect(child.count).toBe(0);
    expect(app.list[0]).toBe(row);
    expect(app.list).toHaveLength(2);
    expect(app.group.deep).toBe(row);
  });

  it('keeps a plain live object it puts elsewhere, with what the restore wrote into it', () => {
    const store = createClassyStore({
      doc: {n: 1},
      settings: {dark: false},
      again: null as unknown,
      also: null as unknown,
    });
    const {doc, settings} = store;
    subscribe(doc, () => {});
    restore(
      store,
      {doc: {n: 2}},
      {
        merge: (saved, current) => ({
          ...saved,
          again: current.doc,
          also: current.settings,
        }),
      },
    );
    expect(store.doc).toBe(doc);
    expect(store.again).toBe(doc);
    expect(doc.n).toBe(2);
    expect(store.also).toBe(settings);
  });

  it('gets a changeable copy of an older snapshot whose object refuses the restore', () => {
    const store = createClassyStore({tags: reactiveMap([['a', 1]])});
    const {tags} = store;
    const older = snapshot(store).tags;
    tags.set('a', 2);
    Object.freeze(tags);
    restore(store, {}, {merge: () => ({tags: older})});
    expect(store.tags).not.toBe(tags);
    store.tags.set('b', 3);
    expect([...store.tags.entries()]).toEqual([
      ['a', 1],
      ['b', 3],
    ]);
  });

  it('takes an older snapshot of plain data as data, and one of a store as that store', () => {
    class Rows extends App {
      rows = [{n: 1}];
    }
    const app = new Rows();
    const initial = snapshot(app) as unknown as Record<string, unknown>;
    const {child, list, rows} = app;
    const [row] = rows;
    child.count = 5;
    app.group.deep.count = 6;
    app.list = [];
    list[0].count = 7;
    app.rows = [];
    row.n = 8;
    restore(app, {a: 2}, {merge: (saved) => ({...initial, ...saved})});
    expect(app.a).toBe(2);
    expect(app.child).toBe(child);
    expect(app.child.count).toBe(0);
    expect(app.group.deep.count).toBe(0);
    expect(app.list[0]).toBe(list[0]);
    app.list[0].bump();
    expect(app.list[0].count).toBe(1);
    // The plain row had left the store: nothing writes into it.
    expect(snapshot(app).rows).toEqual([{n: 1}]);
    expect(row.n).toBe(8);
    app.rows[0].n = 2;
    expect(app.rows[0].n).toBe(2);
  });

  it('is taken back when it returns a store that cannot be snapshotted', () => {
    let isBroken = false;
    const inner = new Proxy(
      {n: 1},
      {
        ownKeys(target) {
          if (isBroken) throw new Error('no keys');
          return Reflect.ownKeys(target);
        },
      },
    );
    const broken = createClassyStore({inner});
    isBroken = true;
    const store = createClassyStore({a: 1, held: null as unknown});
    const errors: unknown[] = [];
    restore(
      store,
      {a: 2},
      {
        merge: (saved) => ({...saved, held: broken}),
        onError: (error) => errors.push(String(error)),
      },
    );
    expect(errors).toEqual([
      'Error: @codebelt/classy-store [persist-invalid]: k',
    ]);
    expect(snapshot(store)).toEqual({a: 1, held: null});
  });

  it('writes a store it made, or a live store, as it is', () => {
    const app = new App();
    const made = new Child();
    restore(
      app,
      {a: 2},
      {merge: (saved) => ({...saved, child: made, list: [made, app.child]})},
    );
    expect(app.child).toBe(made);
    expect(app.list[0]).toBe(made);
    app.child.bump();
    expect(made.count).toBe(1);
  });

  it('writes a plain store or a collection it made as it is', () => {
    const store = createClassyStore({
      doc: {n: 0},
      tags: reactiveMap<string, number>(),
    });
    const doc = createClassyStore({n: 1});
    const tags = reactiveMap([['a', 1]]);
    restore(store, {}, {merge: () => ({doc, tags})});
    expect(store.doc).toBe(doc);
    expect(store.tags).toBe(createClassyStore(tags));
  });
});

describe('an edit made in the same tick as a restore, just before it', () => {
  it('is saved, when the restore leaves its field alone', async () => {
    const store = createClassyStore({a: 0, b: 0});
    const {handle, saved} = restore(store, {a: 1, b: 1}, {skipHydration: true});
    store.a = 5;
    await handle.rehydrate();
    expect(snapshot(store)).toEqual({a: 5, b: 1});
    await tick();
    expect(saved()).toEqual({a: 5, b: 1});
  });

  it('is saved, when the record lacks its field', async () => {
    const store = createClassyStore({a: 0, b: 0});
    const {handle, saved} = restore(store, {b: 1});
    store.a = 5;
    await handle.rehydrate();
    await tick();
    expect(saved()).toEqual({a: 5, b: 1});
  });

  it('is saved, when the store refuses the record', async () => {
    const data = {a: 0, fixed: 0};
    Object.defineProperty(data, 'fixed', {value: 0, writable: false});
    const store = createClassyStore(data);
    const {handle, saved} = restore(
      store,
      {a: 1, fixed: 2},
      {skipHydration: true, onError: () => {}},
    );
    store.a = 5;
    await expect(handle.rehydrate()).rejects.toThrow('[persist-invalid]');
    await tick();
    expect(saved()).toEqual({a: 5, fixed: 0});
  });

  it('does not make a restore with no edit write, however often it runs', async () => {
    const store = createClassyStore({a: 0});
    let writes = 0;
    let reads = 0;
    const handle = persist(store, {
      name: 'k',
      storage: {
        // Another writer changes the record between the reads.
        getItem: () => JSON.stringify({version: 0, state: {a: ++reads}}),
        setItem: () => {
          writes++;
        },
        removeItem: () => {},
      },
    });
    handles.push(handle);
    await Promise.all([handle.rehydrate(), handle.rehydrate()]);
    expect(store.a).toBe(3);
    await tick();
    await handle.rehydrate();
    await tick();
    expect(writes).toBe(0);
  });
});
