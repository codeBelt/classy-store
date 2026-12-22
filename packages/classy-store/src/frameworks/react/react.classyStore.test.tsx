import {afterEach, describe, expect, it, mock} from 'bun:test';
import {act, type ReactNode, StrictMode} from 'react';
import {createRoot, type Root} from 'react-dom/client';
import {ClassyStore} from '../../index';
import {createStoreHook, useClassyStore, useLocalStore} from './react';

// A store of a class that extends `ClassyStore`, with the React hooks
// (decision 11; `spike-classes-2.md`, V2).

class Counter extends ClassyStore {
  count = 0;
  constructor(start = 0) {
    super();
    this.count = start;
  }
  get double() {
    return this.count * 2;
  }
  incTwice = () => {
    this.count++;
    this.count++;
  };
}

const roots = new Map<Root, HTMLDivElement>();
function mount(element: ReactNode): HTMLDivElement {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  roots.set(root, container);
  act(() => root.render(element));
  return container;
}
afterEach(() => {
  for (const [root, container] of roots) {
    act(() => root.unmount());
    container.remove();
  }
  roots.clear();
});

const click = (container: HTMLElement) =>
  act(() => (container.querySelector('button') as HTMLButtonElement).click());

describe('a ClassyStore subclass with React', () => {
  it('createStoreHook with a selector re-renders once for an arrow method that writes twice', () => {
    const store = new Counter();
    const useCounter = createStoreHook(store);
    const renders = mock(() => {});
    function View() {
      const double = useCounter((state) => state.double);
      renders();
      return <span>{double}</span>;
    }
    const container = mount(<View />);
    expect(container.textContent).toBe('0');
    const before = renders.mock.calls.length;
    act(() => store.incTwice());
    expect(container.textContent).toBe('4');
    expect(renders.mock.calls.length - before).toBe(1);
  });

  it('createStoreHook without a selector: the arrow method taken from the snapshot is a handler', () => {
    const store = new Counter();
    const useCounter = createStoreHook(store);
    function View() {
      const state = useCounter();
      return (
        <button type="button" onClick={state.incTwice}>
          {state.count}
        </button>
      );
    }
    const container = mount(<View />);
    click(container);
    expect(container.textContent).toBe('2');
    expect(store.count).toBe(2);
  });

  it('useLocalStore under StrictMode makes two stores in development and keeps one of them', () => {
    const made: Counter[] = [];
    let kept: Counter | undefined;
    function View() {
      const store = useLocalStore(() => {
        const counter = new Counter(5);
        made.push(counter);
        return counter;
      });
      kept = store;
      const state = useClassyStore(store);
      return (
        <button type="button" onClick={state.incTwice}>
          {state.count}:{state.double}
        </button>
      );
    }
    const container = mount(
      <StrictMode>
        <View />
      </StrictMode>,
    );
    expect(container.textContent).toBe('5:10');
    click(container);
    expect(container.textContent).toBe('7:14');
    expect(kept?.count).toBe(7);
    expect(made.length).toBe(2);
    expect(made).toContain(kept as Counter);
  });
});

describe('a ClassyStore getter that calls an arrow helper, with React', () => {
  class Cart extends ClassyStore {
    items: number[] = [1, 2];
    sum = () => this.items.reduce((a, b) => a + b, 0);
    get total() {
      return this.sum();
    }
    add = (n: number) => {
      this.items.push(n);
    };
  }

  function SelectorView({cart}: {cart: Cart}) {
    return <span>{useClassyStore(cart, (state) => state.total)}</span>;
  }
  function AutoView({cart}: {cart: Cart}) {
    return <span>{useClassyStore(cart).total}</span>;
  }

  it.each([
    ['selector', SelectorView],
    ['auto-tracked', AutoView],
  ] as const)('renders the new total after each write (%s)', (_, View) => {
    const cart = new Cart();
    const container = mount(<View cart={cart} />);
    expect(container.textContent).toBe('3');
    act(() => cart.add(10));
    expect(container.textContent).toBe('13');
    act(() => cart.add(5));
    expect(container.textContent).toBe('18');
  });
});
