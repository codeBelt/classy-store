import {describe, expect, it} from 'bun:test';
import {createClassyStore, subscribe} from '../index';

// Getters that read getters of another object: a nested object, a getter that
// leads into a cycle, and another store. A `FINDING` comment marks behaviour
// that looks like a bug: it is pinned as it is, not endorsed.

/** The message of the error a read throws. */
function messageThrownBy(read: () => unknown): string {
  try {
    read();
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  return 'no error';
}

describe('a getter that reads a getter of the same name on a nested object', () => {
  it('returns its result: two getters that share a name on different objects are not a cycle', () => {
    const store = createClassyStore({
      lines: {
        prices: [2, 3],
        get total(): number {
          return this.prices.reduce((sum, price) => sum + price, 0);
        },
      },
      shipping: 4,
      get total(): number {
        return this.lines.total + this.shipping;
      },
    });

    expect(store.total).toBe(9);

    store.lines.prices.push(1);

    expect(store.total).toBe(10);
  });
});

describe('a cycle of getters that is reached through a getter outside it', () => {
  it('is reported from the getter where it closes, without the getter that led into it', () => {
    const store = createClassyStore({
      get entry(): number {
        return this.first;
      },
      get first(): number {
        return this.second;
      },
      get second(): number {
        return this.first;
      },
    });

    expect(messageThrownBy(() => store.entry)).toBe(
      '@codebelt/classy-store [getter-cycle]: first → second → first',
    );
  });
});

describe('a getter that reads a getter of another store', () => {
  // FINDING: a getter that reads another store is never re-run by a write to that store, also when what it reads there is a getter that has itself recomputed.
  it('keeps its result after the other store changes and its getter has recomputed', () => {
    const rates = createClassyStore({
      tax: 1,
      get doubled(): number {
        return this.tax * 2;
      },
    });
    const cart = createClassyStore({
      net: 1,
      get gross(): number {
        return this.net + rates.doubled;
      },
    });
    expect(cart.gross).toBe(3);

    rates.tax = 5;

    expect(rates.doubled).toBe(10);
    expect(cart.gross).toBe(3);

    // A write to one of its own fields re-runs it, and it then sees both.
    cart.net = 2;
    expect(cart.gross).toBe(12);
  });
});

describe('a getter that returns a node of its own store, read by another getter', () => {
  it('gives the reader the new result after a write below the node, a push and a replacement', () => {
    class Table {
      rows = [{price: 1}];

      get first(): {price: number} {
        return this.rows[0];
      }

      get firstPrice(): number {
        return this.first.price;
      }

      get list(): {price: number}[] {
        return this.rows;
      }

      get sum(): number {
        let total = 0;
        for (const row of this.list) total += row.price;
        return total;
      }
    }
    const store = createClassyStore(new Table());
    expect([store.firstPrice, store.sum]).toEqual([1, 1]);

    store.rows[0].price = 2;
    expect([store.firstPrice, store.sum]).toEqual([2, 2]);

    store.rows.push({price: 5});
    expect([store.firstPrice, store.sum]).toEqual([2, 7]);

    store.rows = [{price: 9}];
    expect([store.firstPrice, store.sum]).toEqual([9, 9]);
  });

  it('gives a getter that iterates a child array returned by another getter the new result', () => {
    class Model {
      rows = [{p: 1}, {p: 2}];
      filter = 0;

      get visible(): {p: number}[] {
        return this.filter
          ? this.rows.filter((row) => row.p > this.filter)
          : this.rows;
      }

      get total(): number {
        let sum = 0;
        for (const row of this.visible) sum += row.p;
        return sum;
      }
    }
    const store = createClassyStore(new Model());
    const results = [store.total];
    store.rows[1].p = 10;
    results.push(store.total);
    store.rows.push({p: 100});
    results.push(store.total);
    store.filter = 5;
    results.push(store.total);
    store.rows[0].p = 50;
    results.push(store.total);
    store.rows = [];
    results.push(store.total);

    expect(results).toEqual([3, 11, 111, 110, 160, 0]);
  });
});

describe('a getter on an object that has left the store', () => {
  it('sees writes below it while nobody observes it, and after it is put back', () => {
    const store = createClassyStore({
      slot: {
        n: 1,
        child: {x: 1, leaf: {y: 1}},
        get sum(): number {
          return this.n + this.child.x + this.child.leaf.y;
        },
      } as {
        n: number;
        child: {x: number; leaf: {y: number}};
        readonly sum: number;
      },
    });
    const slot = store.slot;
    const child = slot.child;
    const leaf = child.leaf;
    const results = [slot.sum];
    delete (store as {slot?: unknown}).slot;
    results.push(slot.sum);
    leaf.y = 10;
    results.push(slot.sum);
    child.x = 20;
    results.push(slot.sum);
    slot.n = 30;
    results.push(slot.sum);
    store.slot = slot;
    leaf.y = 100;
    results.push(slot.sum, store.slot.sum);

    expect(results).toEqual([3, 3, 12, 31, 60, 150, 150]);
  });

  it('sees a write to a child it shares with an object still in the store', () => {
    const shared = {x: 1};
    const store = createClassyStore({
      keep: shared,
      slot: {
        shared,
        get value(): number {
          return this.shared.x;
        },
      },
    });
    const slot = store.slot;
    const results = [slot.value];
    delete (store as {slot?: unknown}).slot;
    store.keep.x = 2;
    results.push(slot.value);
    store.keep.x = 3;
    store.keep.x = 4;
    results.push(slot.value);

    expect(results).toEqual([1, 2, 4]);
  });

  it('sees writes to a child that was observed while it left, and after the child is no longer observed', () => {
    const store = createClassyStore({
      slot: {
        child: {x: 1},
        get value(): number {
          return this.child.x;
        },
      },
    });
    const slot = store.slot;
    const child = slot.child;
    const stop = subscribe(child, () => {});
    const results = [slot.value];
    delete (store as {slot?: unknown}).slot;
    child.x = 2;
    results.push(slot.value);
    stop();
    child.x = 3;
    results.push(slot.value);
    child.x = 4;
    results.push(slot.value, slot.value);

    expect(results).toEqual([1, 2, 3, 4, 4]);
  });

  it('gives nested getters the new result after writes to its rows and to a list it no longer holds', () => {
    const store = createClassyStore({
      slot: {
        rows: [{p: 1}, {p: 2}],
        get total(): number {
          let sum = 0;
          for (const row of this.rows) sum += row.p;
          return sum;
        },
        get label(): string {
          return `total ${this.total}`;
        },
      },
    });
    const slot = store.slot;
    const row = slot.rows[0];
    const results = [slot.label];
    delete (store as {slot?: unknown}).slot;
    row.p = 5;
    results.push(slot.label);
    const rows = slot.rows;
    slot.rows = [{p: 100}];
    rows[1].p = 50; // the old list, now out of the slot too
    results.push(slot.label);
    slot.rows = rows;
    results.push(slot.label);

    expect(results).toEqual(['total 3', 'total 7', 'total 100', 'total 55']);
  });
});
