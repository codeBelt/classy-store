import {describe, expect, it} from 'bun:test';
import {createClassyStore, snapshot} from '../../index';
import {withHistory} from '../index';

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe('withHistory() — which fields a restore touches', () => {
  it('undo removes a function that was added to a field after the entry', async () => {
    const store = createClassyStore<{count: number; describe?: () => string}>({
      count: 0,
    });
    const history = withHistory(store);
    store.count = 1;
    await flush();
    store.describe = () => 'added later';
    await flush();

    history.undo();
    expect(store.count).toBe(1);
    expect('describe' in store).toBe(false);
    history.undo();
    expect(store.count).toBe(0);
    history.redo();
    history.redo();
    expect(store.describe?.()).toBe('added later');
    history.dispose();
  });

  it('undo puts back a function that was replaced, by reference', async () => {
    const first = () => 'first';
    const second = () => 'second';
    const store = createClassyStore<{count: number; describe: () => string}>({
      count: 0,
      describe: first,
    });
    const history = withHistory(store);
    const handedOut = store.describe;
    store.describe = second;
    store.count = 1;
    await flush();

    history.undo();

    expect(store.count).toBe(0);
    expect(store.describe()).toBe('first');
    expect(snapshot(store).describe).toBe(first);
    expect(store.describe).toBe(handedOut);
    history.redo();
    expect(snapshot(store).describe).toBe(second);
    history.dispose();
  });

  it('undo puts back a callback whose key was deleted', async () => {
    const onSave = () => 'saved';
    const store = createClassyStore<{count: number; onSave?: () => string}>({
      count: 0,
      onSave,
    });
    const history = withHistory(store);
    delete store.onSave;
    await flush();

    history.undo();
    const restored: {onSave?: () => string} = store;

    expect(snapshot(store).onSave).toBe(onSave);
    expect(restored.onSave?.()).toBe('saved');
    history.dispose();
  });

  it('undo puts back the recorded function over one written while paused', async () => {
    const first = () => 'first';
    const store = createClassyStore<{count: number; describe: () => string}>({
      count: 0,
      describe: first,
    });
    const history = withHistory(store);
    store.count = 1;
    await flush();
    history.pause();
    store.describe = () => 'while paused';

    history.undo();

    expect(store.count).toBe(0);
    expect(snapshot(store).describe).toBe(first);
    history.dispose();
  });

  it('undo leaves a method of the prototype alone, and its own field shadowing it goes', async () => {
    class Form {
      name = '';
      describe(): string {
        return `form ${this.name}`;
      }
    }
    const store = createClassyStore(new Form());
    const history = withHistory(store);
    store.describe = () => 'own';
    await flush();

    history.undo();

    expect(Object.hasOwn(store, 'describe')).toBe(false);
    expect(store.describe()).toBe('form ');
    expect(Object.hasOwn(Form.prototype, 'describe')).toBe(true);
    history.dispose();
  });

  it('undo brings back a removed field whose value was undefined', async () => {
    const store = createClassyStore<{note?: string; count: number}>({
      note: undefined,
      count: 0,
    });
    const history = withHistory(store);
    delete store.note;
    await flush();
    expect('note' in store).toBe(false);

    history.undo();

    expect('note' in store).toBe(true);
    expect(store.note).toBeUndefined();
    history.dispose();
  });
});
