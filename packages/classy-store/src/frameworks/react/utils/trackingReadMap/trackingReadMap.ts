/**
 * What the readers of one hook read, by the snapshot object they read it on.
 *
 * Every render of the hook shares this map, because every render shares its
 * tracking proxies: a memoized calculation, or a child that was not rendered
 * again, reads through a proxy that an earlier render handed out. With a map
 * per render such a read went to a map that no longer counted, and its update
 * was lost (decision 48). A read made by a render that was abandoned stays, so
 * it can cost one render that was not needed; a new snapshot object starts
 * with no reads.
 */
export class TrackingReadMap extends WeakMap<object, unknown> {
  /**
   * Whether the committed render shows a snapshot the store has moved on
   * from, because no property read until then had changed.
   */
  isBehind?: () => boolean;

  /** Compares the committed render with the store, while it is subscribed. */
  check?: () => void;

  private queued = false;

  /**
   * proxy-compare calls this for each read of a tracking proxy. A read made
   * while the committed render is behind, such as one by a child that opens
   * later, can be of a property that has changed since: compare once more.
   */
  override get(target: object): unknown {
    if (!this.queued && this.isBehind?.()) {
      this.queued = true;
      queueMicrotask(() => {
        this.queued = false;
        this.check?.();
      });
    }
    return super.get(target);
  }
}
