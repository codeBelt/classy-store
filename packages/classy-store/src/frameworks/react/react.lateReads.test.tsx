import {afterEach, describe, expect, it} from 'bun:test';
import {
  act,
  memo,
  type ReactNode,
  StrictMode,
  Suspense,
  startTransition,
  useDeferredValue,
  useMemo,
  useState,
} from 'react';
import {createRoot, type Root} from 'react-dom/client';
import {createClassyStore} from '../../index';
import type {Snapshot} from '../../types';
import {createStoreHook, useClassyStore} from './react';

// A read counts whenever it happens and whichever render made the object it is
// made on: in a memoized calculation, in a child that opens later, or while
// another render is pending. Each case below showed old data before.

type Row = {id: number; label: string; detail: string; seen: number};

const roots: Root[] = [];

async function show(node: ReactNode): Promise<HTMLElement> {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  roots.push(root);
  await act(async () => root.render(node));
  return container;
}

afterEach(async () => {
  await act(async () => {
    for (const root of roots.splice(0)) root.unmount();
  });
  document.body.innerHTML = '';
});

function rowStore() {
  const row = (id: number, label: string): Row => ({
    id,
    label,
    detail: 'old',
    seen: 0,
  });
  return createClassyStore({hits: 0, rows: [row(1, 'one'), row(2, 'two')]});
}

function Detail({row}: {row: Snapshot<Row>}) {
  return <em>{row.detail}</em>;
}

const ExpandableRow = memo(function ExpandableRow({row}: {row: Snapshot<Row>}) {
  const [open, setOpen] = useState(false);
  return (
    <button type="button" onClick={() => setOpen(!open)}>
      {row.label}
      {open ? <Detail row={row} /> : null}
    </button>
  );
});

describe('auto-tracked reads are never lost', () => {
  it.each([
    ['StrictMode', true],
    ['no StrictMode', false],
  ])('a useMemo over a list follows its rows (%s)', async (_, strict) => {
    const store = rowStore();
    function Labels() {
      const {rows} = useClassyStore(store);
      const labels = useMemo(
        () => rows.map((row) => row.label).join(' '),
        [rows],
      );
      return (
        <p>
          {rows.length} items: {labels}
        </p>
      );
    }
    const view = await show(
      strict ? (
        <StrictMode>
          <Labels />
        </StrictMode>
      ) : (
        <Labels />
      ),
    );
    await act(async () => {
      store.rows[0].label = 'EDITED';
    });
    expect(view.textContent).toBe('2 items: EDITED two');
    await act(async () => {
      store.rows[1].label = 'TOO';
    });
    expect(view.textContent).toBe('2 items: EDITED TOO');
  });

  it('a bound hook with a memoized calculation follows it in StrictMode', async () => {
    const store = rowStore();
    const useRows = createStoreHook(store);
    function Labels() {
      const snap = useRows();
      const first = useMemo(() => snap.rows[0].label, [snap.rows]);
      return (
        <p>
          {snap.hits} {first}
        </p>
      );
    }
    const view = await show(
      <StrictMode>
        <Labels />
      </StrictMode>,
    );
    await act(async () => {
      store.rows[0].label = 'EDITED';
    });
    expect(view.textContent).toBe('0 EDITED');
  });

  function MemoizedRows({store}: {store: ReturnType<typeof rowStore>}) {
    const snap = useClassyStore(store);
    const {rows} = snap;
    const list = useMemo(
      () => rows.map((row) => <ExpandableRow key={row.id} row={row} />),
      [rows],
    );
    return (
      <div>
        <i>{snap.hits}</i>
        {list}
      </div>
    );
  }

  it('a child that opens after its parent rendered again follows what it reads', async () => {
    const store = rowStore();
    const view = await show(<MemoizedRows store={store} />);
    await act(async () => {
      store.hits++;
    });
    await act(async () => {
      store.rows[0].seen = 1;
    });
    await act(async () => view.querySelector('button')?.click());
    expect(view.querySelector('em')?.textContent).toBe('old');
    await act(async () => {
      store.rows[0].detail = 'NEW';
    });
    expect(view.querySelector('em')?.textContent).toBe('NEW');
  });

  it('a child that opens shows a field that changed while nothing read it', async () => {
    const store = rowStore();
    const view = await show(<MemoizedRows store={store} />);
    await act(async () => {
      store.rows[0].detail = 'NEW';
    });
    await act(async () => view.querySelector('button')?.click());
    expect(view.querySelector('em')?.textContent).toBe('NEW');
  });

  it('a child reads a new field while a transition of its parent is pending', async () => {
    const store = createClassyStore({user: {name: 'Ada', role: 'old'}});
    type User = Snapshot<typeof store>['user'];
    const never = new Promise<void>(() => {});
    function Slow(): ReactNode {
      throw never;
    }
    function Card({user}: {user: User}) {
      const [open, setOpen] = useState(false);
      return (
        <button type="button" onClick={() => setOpen(true)}>
          {user.name} {open ? user.role : ''}
        </button>
      );
    }
    function Tabs() {
      const snap = useClassyStore(store);
      const [tab, setTab] = useState(0);
      return (
        <div>
          <Card user={snap.user} />
          <button
            type="button"
            className="go"
            onClick={() => startTransition(() => setTab(1))}
          >
            go
          </button>
          {tab ? <Slow /> : null}
        </div>
      );
    }
    const view = await show(
      <Suspense fallback="loading">
        <Tabs />
      </Suspense>,
    );
    await act(async () => view.querySelector<HTMLElement>('.go')?.click());
    await act(async () => view.querySelector('button')?.click());
    expect(view.querySelector('button')?.textContent).toBe('Ada old');
    await act(async () => {
      store.user.role = 'NEW';
    });
    expect(view.querySelector('button')?.textContent).toBe('Ada NEW');
  });

  it('a late read of a field that did not change renders nothing again', async () => {
    const store = rowStore();
    let renders = 0;
    function Rows() {
      renders++;
      const {rows} = useClassyStore(store);
      const list = useMemo(
        () => rows.map((row) => <ExpandableRow key={row.id} row={row} />),
        [rows],
      );
      return <div>{list}</div>;
    }
    const view = await show(<Rows />);
    await act(async () => {
      store.rows[0].seen = 1;
    });
    await act(async () => view.querySelector('button')?.click());
    await act(async () => view.querySelector('button')?.click());
    await act(async () => view.querySelector('button')?.click());
    expect(view.querySelector('em')?.textContent).toBe('old');
    expect(renders).toBe(1);
    await act(async () => {
      store.rows[0].detail = 'NEW';
    });
    expect(view.querySelector('em')?.textContent).toBe('NEW');
    expect(renders).toBe(2);
  });

  it('a list that is deferred shows a change made before it was rendered', async () => {
    const store = rowStore();
    function Rows() {
      const {rows} = useClassyStore(store);
      const deferred = useDeferredValue(rows);
      const labels = useMemo(
        () => deferred.map((row) => row.label).join(' '),
        [deferred],
      );
      return (
        <p>
          {rows.length}: {labels}
        </p>
      );
    }
    const view = await show(
      <StrictMode>
        <Rows />
      </StrictMode>,
    );
    await act(async () => {
      store.rows.push({id: 3, label: 'three', detail: 'old', seen: 0});
    });
    expect(view.textContent).toBe('3: one two three');
    await act(async () => {
      store.rows[2].label = 'EDITED';
    });
    expect(view.textContent).toBe('3: one two EDITED');
  });

  it('a late read checks the store the component was given last', async () => {
    const first = rowStore();
    const second = rowStore();
    const container = await show(<MemoizedRows store={first} />);
    await act(async () => roots[0].render(<MemoizedRows store={second} />));
    await act(async () => {
      first.rows[0].detail = 'FIRST';
      second.rows[0].detail = 'SECOND';
    });
    await act(async () => container.querySelector('button')?.click());
    expect(container.querySelector('em')?.textContent).toBe('SECOND');
  });

  it('a late read just before the component unmounts does nothing', async () => {
    const store = rowStore();
    let row: Snapshot<Row> | undefined;
    function First() {
      row = useClassyStore(store).rows[0];
      return <p>{row.label}</p>;
    }
    const view = await show(<First />);
    await act(async () => {
      store.rows[0].detail = 'NEW';
    });
    await act(async () => {
      expect(row?.detail).toBe('old');
      roots.splice(0)[0].unmount();
    });
    expect(view.textContent).toBe('');
  });
});
