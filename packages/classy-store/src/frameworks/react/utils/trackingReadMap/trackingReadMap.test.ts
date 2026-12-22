import {describe, expect, mock, test} from 'bun:test';
import {createProxy, isChanged} from 'proxy-compare';
import {TrackingReadMap} from './trackingReadMap';

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe('TrackingReadMap', () => {
  test('keeps the reads of every render of the same snapshot object', () => {
    const reads = new TrackingReadMap();
    const proxies = new WeakMap<object, unknown>();
    const source = Object.freeze({first: 1, second: 2, third: 3});
    const first = createProxy(source, reads, proxies);
    expect(first.first).toBe(1);
    const next = createProxy(source, reads, proxies);
    expect(next).toBe(first);
    expect(next.second).toBe(2);
    expect(isChanged(source, {first: 3, second: 2, third: 3}, reads)).toBe(
      true,
    );
    expect(isChanged(source, {first: 1, second: 3, third: 3}, reads)).toBe(
      true,
    );
    expect(isChanged(source, {first: 1, second: 2, third: 4}, reads)).toBe(
      false,
    );
  });

  test('a read through a proxy an earlier render handed out counts', () => {
    const reads = new TrackingReadMap();
    const proxies = new WeakMap<object, unknown>();
    const row = Object.freeze({label: 'one', detail: 'old'});
    const earlier = createProxy(Object.freeze({hits: 0, row}), reads, proxies);
    const held = earlier.row;
    const later = Object.freeze({hits: 1, row});
    expect(createProxy(later, reads, proxies).row).toBe(held);
    expect(held.detail).toBe('old');
    const changed = {hits: 1, row: {label: 'one', detail: 'NEW'}};
    expect(isChanged(later, changed, reads)).toBe(true);
    const unread = {hits: 1, row: {label: 'two', detail: 'old'}};
    expect(isChanged(later, unread, reads)).toBe(false);
  });

  test('a new snapshot object starts with no reads', () => {
    const reads = new TrackingReadMap();
    expect(createProxy(Object.freeze({a: 1, b: 2}), reads).a).toBe(1);
    const next = Object.freeze({a: 1, b: 3});
    expect(createProxy(next, reads).b).toBe(3);
    expect(isChanged(next, {a: 2, b: 3}, reads)).toBe(false);
  });

  test('a read made while the render is behind checks once per task', async () => {
    const reads = new TrackingReadMap();
    const check = mock(() => {});
    const state = createProxy(Object.freeze({a: 1, b: 2}), reads);
    let behind = false;
    reads.check = check;
    expect(state.a).toBe(1);
    reads.isBehind = () => behind;
    expect(state.a).toBe(1);
    await flush();
    expect(check).not.toHaveBeenCalled();

    behind = true;
    expect(state.a + state.b).toBe(3);
    expect(check).not.toHaveBeenCalled();
    await flush();
    expect(check).toHaveBeenCalledTimes(1);
    expect(state.b).toBe(2);
    await flush();
    expect(check).toHaveBeenCalledTimes(2);
  });

  test('a read made while nothing is subscribed checks nothing', async () => {
    const reads = new TrackingReadMap();
    const check = mock(() => {});
    reads.isBehind = () => true;
    reads.check = check;
    expect(createProxy(Object.freeze({a: 1}), reads).a).toBe(1);
    reads.check = undefined;
    await flush();
    expect(check).not.toHaveBeenCalled();
  });
});
