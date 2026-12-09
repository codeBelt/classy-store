import {describe, expect, it, mock} from 'bun:test';
import {createClassyStore, subscribe} from '../../index';
import {withHistory} from '../index';

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe('withHistory() — edits in the same tick as another step', () => {
  it('a change made just before history is attached is the starting point, not an undo step', async () => {
    const store = createClassyStore({count: 0});
    const seen = mock(() => {});
    // Another subscriber, so the edit below still has a notification pending
    // when history subscribes.
    subscribe(store, seen);
    store.count = 1;

    const history = withHistory(store);
    await flush();

    expect(seen).toHaveBeenCalledTimes(1);
    expect(history.canUndo).toBe(false);
    history.undo();
    expect(store.count).toBe(1);
    history.dispose();
  });

  it('an edit made in the same tick after an undo is recorded, and clears redo', async () => {
    const store = createClassyStore({value: 0});
    const history = withHistory(store);
    store.value = 1;
    await flush();

    history.undo();
    store.value = 9;
    await flush();

    expect(history.canRedo).toBe(false);
    expect(history.canUndo).toBe(true);
    history.redo();
    expect(store.value).toBe(9);
    history.undo();
    expect(store.value).toBe(0);
    expect(history.canUndo).toBe(false);
    history.redo();
    expect(store.value).toBe(9);
    history.dispose();
  });

  it('an edit made in the same tick after a redo is recorded, and clears redo', async () => {
    const store = createClassyStore({value: 0});
    const history = withHistory(store);
    store.value = 1;
    await flush();
    store.value = 2;
    await flush();
    history.undo();
    history.undo();
    await flush();

    history.redo();
    store.value = 9;
    await flush();

    expect(history.canRedo).toBe(false);
    history.undo();
    expect(store.value).toBe(1);
    history.undo();
    expect(store.value).toBe(0);
    expect(history.canUndo).toBe(false);
    history.redo();
    history.redo();
    expect(store.value).toBe(9);
    history.dispose();
  });

  it('an undo with no edit after it records nothing when its notification arrives', async () => {
    const store = createClassyStore({value: 0});
    const history = withHistory(store);
    const status = mock(() => {});
    history.subscribe(status);
    store.value = 1;
    await flush();
    status.mockClear();

    history.undo();
    await flush();

    expect(status).toHaveBeenCalledTimes(1);
    expect(history.canRedo).toBe(true);
    history.redo();
    expect(store.value).toBe(1);
    expect(history.canRedo).toBe(false);
    history.dispose();
  });
});
