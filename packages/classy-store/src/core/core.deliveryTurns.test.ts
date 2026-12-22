import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  type Mock,
  spyOn,
} from 'bun:test';
import {batch, createClassyStore, subscribe} from '../index';

// Delivery goes through one queue (decision 13). A write made while
// subscribers are being called waits for the round that is running to end,
// then is delivered in a round of its own: before the outermost write returns
// on the synchronous path, and in the same microtask on the batched path.
// Delivery stops after 100 rounds and reports `delivery-loop` once.

/** Let the microtasks that serve ordinary (batched) subscribers run. */
const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/** Both kinds of subscriber, for behaviour the two have in common. */
const kinds = [
  {kind: 'sync', options: {sync: true}},
  {kind: 'batched', options: {}},
] as const;

const loopReport = '@codebelt/classy-store [delivery-loop]';

/** The messages of the errors passed to `console.error`. */
const messagesOf = (report: Mock<typeof console.error>) =>
  report.mock.calls.map(([error]) => (error as Error).message);

describe('several writes in one turn, answered by a write from the subscriber', () => {
  it('are delivered once, and the answering write in the same microtask, before one that was queued in between', async () => {
    const store = createClassyStore({count: 0});
    const calls: string[] = [];
    subscribe(store, () => {
      calls.push(`subscriber sees ${store.count}`);
      if (store.count === 2) store.count = 3;
    });

    store.count = 1;
    store.count = 2;
    queueMicrotask(() => calls.push('microtask queued after the writes'));
    await flush();

    expect(calls).toEqual([
      'subscriber sees 2',
      'subscriber sees 3',
      'microtask queued after the writes',
    ]);
  });
});

describe('the bound of 100 rounds', () => {
  let report: Mock<typeof console.error>;

  beforeEach(() => {
    report = spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    report.mockRestore();
  });

  it.each(kinds)(
    'stops a $kind subscriber that writes on every call, reports once, keeps the writes and works afterwards',
    async ({options}) => {
      const store = createClassyStore({count: 0});
      let writes = true;
      const seen: number[] = [];
      subscribe(
        store,
        () => {
          seen.push(store.count);
          if (writes) store.count++;
        },
        options,
      );

      store.count = 1;
      await flush();

      expect(seen).toHaveLength(100);
      expect(seen.at(-1)).toBe(100);
      expect(store.count).toBe(101);
      expect(messagesOf(report)).toEqual([loopReport]);

      writes = false;
      store.count = 0;
      await flush();

      expect(seen).toHaveLength(101);
      expect(seen.at(-1)).toBe(0);
      expect(report).toHaveBeenCalledTimes(1);
    },
  );

  it('counts 100 rounds too for a loop that starts when a transaction closes', () => {
    const store = createClassyStore({count: 0});
    const seen: number[] = [];
    subscribe(
      store,
      () => {
        seen.push(store.count);
        store.count++;
      },
      {sync: true},
    );

    batch(() => {
      store.count = 1;
    });

    expect(seen).toHaveLength(100);
    expect(store.count).toBe(101);
    expect(messagesOf(report)).toEqual([loopReport]);
  });

  it('calls a subscriber that was waiting when delivery stopped at the next write, not before', () => {
    const looping = createClassyStore({count: 0});
    const other = createClassyStore({count: 0});
    let writes = true;
    const otherSeen: number[] = [];
    subscribe(
      looping,
      () => {
        if (!writes) return;
        other.count++;
        looping.count++;
      },
      {sync: true},
    );
    subscribe(other, () => otherSeen.push(other.count), {sync: true});

    looping.count = 1;

    // In each round the subscriber of `other` hears the write of the round
    // before. The last write is kept, and nobody hears of it.
    expect(otherSeen).toHaveLength(99);
    expect(otherSeen.at(-1)).toBe(99);
    expect(other.count).toBe(100);
    expect(messagesOf(report)).toEqual([loopReport]);

    writes = false;
    looping.count = 0;

    expect(otherSeen).toHaveLength(99);

    other.count = 7;

    expect(otherSeen.at(-1)).toBe(7);
    expect(otherSeen).toHaveLength(100);
  });

  it('stops two stores whose sync subscribers write to each other, and delivery works afterwards', () => {
    const ping = createClassyStore({n: 0});
    const pong = createClassyStore({n: 0});
    subscribe(ping, () => pong.n++, {sync: true});
    subscribe(pong, () => ping.n++, {sync: true});

    ping.n = 1;

    // 100 rounds, alternating: 50 calls to each subscriber.
    expect(ping.n).toBe(51);
    expect(pong.n).toBe(50);
    expect(messagesOf(report)).toEqual([loopReport]);

    const quiet = createClassyStore({n: 0});
    const seen: number[] = [];
    subscribe(quiet, () => seen.push(quiet.n), {sync: true});
    quiet.n = 5;

    expect(seen).toEqual([5]);
  });

  it('lets a timer that is already due run after a batched subscriber that writes on every call', async () => {
    const store = createClassyStore({count: 0});
    let calls = 0;
    subscribe(store, () => {
      calls++;
      store.count++;
    });
    let timerSaw = -1;
    setTimeout(() => {
      timerSaw = store.count;
    }, 0);

    store.count = 1;
    await flush();

    expect(calls).toBe(100);
    expect(timerSaw).toBe(101);
    expect(messagesOf(report)).toEqual([loopReport]);
  });

  it('counts the rounds of each delivery afresh', () => {
    const store = createClassyStore({count: 0});
    subscribe(
      store,
      () => {
        if (store.count % 60) store.count++;
      },
      {sync: true},
    );

    // Each write causes 60 rounds or fewer.
    store.count = 1;
    store.count = 61;

    expect(store.count).toBe(120);
    expect(report).not.toHaveBeenCalled();
  });
});

describe('a write made during a synchronous round', () => {
  it('is delivered after the round, to every subscriber once, and a writing subscriber hears of its own write', () => {
    const store = createClassyStore({count: 0});
    const calls: string[] = [];
    subscribe(
      store,
      () => {
        calls.push(`first:${store.count}`);
        if (store.count === 1) store.count = 2;
      },
      {sync: true},
    );
    subscribe(store, () => calls.push(`second:${store.count}`), {
      sync: true,
    });

    store.count = 1;

    expect(calls).toEqual(['first:1', 'second:2', 'first:2']);
  });

  it('to a second store makes that store current at once, and its subscribers hear a round later', () => {
    const first = createClassyStore({value: 0});
    const second = createClassyStore({value: 0});
    const calls: string[] = [];
    subscribe(
      first,
      () => {
        second.value = 1;
        calls.push(`first subscriber reads second: ${second.value}`);
      },
      {sync: true},
    );
    subscribe(first, () => calls.push('next first subscriber'), {sync: true});
    subscribe(second, () => calls.push(`second subscriber: ${second.value}`), {
      sync: true,
    });

    first.value = 1;
    calls.push('write returned');

    expect(calls).toEqual([
      'first subscriber reads second: 1',
      'next first subscriber',
      'second subscriber: 1',
      'write returned',
    ]);
  });

  it('inside a transaction the subscriber opens and closes, is delivered once, after the round', () => {
    const store = createClassyStore({a: 0, b: 0});
    const calls: string[] = [];
    subscribe(store, () => calls.push(`other: a=${store.a} b=${store.b}`), {
      sync: true,
    });
    subscribe(
      store,
      () => {
        if (store.a) return;
        batch(() => {
          store.a = 1;
          store.b = 1;
        });
        calls.push('batch returned');
      },
      {sync: true},
    );

    store.b = 5;

    expect(calls).toEqual([
      'other: a=0 b=5',
      'batch returned',
      'other: a=1 b=1',
    ]);
  });

  it.each(kinds)(
    'does not reach a $kind subscriber added after it during the round; the next write does',
    async ({options}) => {
      const store = createClassyStore({count: 0});
      const calls: string[] = [];
      let added = false;
      subscribe(
        store,
        () => {
          if (added) return;
          added = true;
          store.count = 2;
          subscribe(store, () => calls.push(`late:${store.count}`), options);
        },
        options,
      );

      store.count = 1;
      await flush();

      expect(calls).toEqual([]);

      store.count = 3;
      await flush();

      expect(calls).toEqual(['late:3']);
    },
  );

  it.each(kinds)(
    'does not reach a $kind subscriber that an earlier one removed',
    async ({options}) => {
      const store = createClassyStore({count: 0});
      const calls: string[] = [];
      let unsubscribeSecond = () => {};
      subscribe(
        store,
        () => {
          calls.push('first');
          unsubscribeSecond();
        },
        options,
      );
      unsubscribeSecond = subscribe(store, () => calls.push('second'), options);

      store.count = 1;
      await flush();

      expect(calls).toEqual(['first']);
    },
  );
});

describe('a console.error that throws while a round is reported', () => {
  let report: Mock<typeof console.error>;

  beforeEach(() => {
    report = spyOn(console, 'error').mockImplementation(() => {
      throw new Error('console.error is not allowed here');
    });
  });

  afterEach(() => {
    report.mockRestore();
  });

  it('leaves synchronous delivery working for the next write', () => {
    const store = createClassyStore({count: 0});
    let fails = true;
    const seen: number[] = [];
    subscribe(
      store,
      () => {
        if (fails) throw new Error('subscriber failed');
      },
      {sync: true},
    );
    subscribe(store, () => seen.push(store.count), {sync: true});

    // The report is guarded, so the writer is not told (decision 14).
    try {
      store.count = 1;
    } catch {
      seen.push(-1);
    }
    fails = false;
    report.mockRestore();
    store.count = 2;

    expect(seen.at(-1)).toBe(2);
  });

  it('lets the round go on, and delivers what it queued before the write returns', () => {
    const store = createClassyStore({count: 0});
    const other = createClassyStore({count: 0});
    const third = createClassyStore({count: 0});
    const calls: string[] = [];
    subscribe(store, () => other.count++, {sync: true});
    subscribe(
      store,
      () => {
        throw new Error('subscriber failed');
      },
      {sync: true},
    );
    subscribe(other, () => calls.push(`other:${other.count}`), {sync: true});
    subscribe(third, () => calls.push(`third:${third.count}`), {sync: true});

    // The error of console.error is swallowed; `other` hears in the next round.
    try {
      store.count = 1;
    } catch {
      calls.push('the round stopped');
    }
    expect(report).toHaveBeenCalledTimes(1);
    report.mockRestore();
    third.count = 1;

    expect(calls).toEqual(['other:1', 'third:1']);
  });

  it.each(kinds)(
    'calls the $kind subscribers after the one that threw, and the writer is not told',
    async ({options}) => {
      const store = createClassyStore({count: 0});
      const failure = new Error('subscriber failed');
      const seen: number[] = [];
      subscribe(
        store,
        () => {
          throw failure;
        },
        options,
      );
      subscribe(store, () => seen.push(store.count), options);

      expect(() => {
        store.count = 1;
      }).not.toThrow();
      await flush();

      expect(seen).toEqual([1]);
      expect(report.mock.calls).toEqual([[failure]]);
    },
  );

  it('keeps the writes of a delivery that reached the bound, and the writer is not told', () => {
    const store = createClassyStore({count: 0});
    subscribe(store, () => store.count++, {sync: true});

    expect(() => {
      store.count = 1;
    }).not.toThrow();
    expect(store.count).toBe(101);
    expect(messagesOf(report)).toEqual([loopReport]);
  });

  it.each(kinds)(
    'catches the rejection of an async $kind subscriber, and leaves nothing unhandled',
    async ({options}) => {
      const store = createClassyStore({count: 0});
      const failure = new Error('async subscriber failed');
      subscribe(
        store,
        async () => {
          throw failure;
        },
        options,
      );

      store.count = 1;
      await flush();

      // An unhandled rejection would fail this test.
      expect(report.mock.calls).toEqual([[failure]]);
    },
  );
});

describe('a subscriber that fails', () => {
  let report: Mock<typeof console.error>;

  beforeEach(() => {
    report = spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    report.mockRestore();
  });

  it.each(kinds)(
    'by rejecting, as an async $kind subscriber, is logged with what it rejected with',
    async ({options}) => {
      const store = createClassyStore({count: 0});
      const failure = new Error('async subscriber failed');
      const seen: number[] = [];
      subscribe(
        store,
        async () => {
          seen.push(store.count);
          await Promise.resolve();
          throw failure;
        },
        options,
      );

      store.count = 1;
      await flush();

      expect(seen).toEqual([1]);
      expect(report.mock.calls).toEqual([[failure]]);
    },
  );

  it('leaves untouched what a store method returns, and the error a method throws', () => {
    class Counter {
      count = 0;
      bump() {
        this.count++;
        return 'done';
      }
      fail() {
        this.count++;
        throw new Error('the method failed');
      }
    }
    const store = createClassyStore(new Counter());
    subscribe(
      store,
      () => {
        throw new Error('subscriber failed');
      },
      {sync: true},
    );

    expect(store.bump()).toBe('done');
    expect(() => store.fail()).toThrow('the method failed');
    expect(batch(() => store.bump())).toBe('done');
    expect(store.count).toBe(3);
    expect(messagesOf(report)).toEqual([
      'subscriber failed',
      'subscriber failed',
      'subscriber failed',
    ]);
  });

  it('that returns a value that is not a promise is not reported', async () => {
    const store = createClassyStore({count: 0});
    subscribe(store, () => ({done: true}), {sync: true});
    subscribe(store, () => 1);

    store.count = 1;
    await flush();

    expect(report).not.toHaveBeenCalled();
  });
});
