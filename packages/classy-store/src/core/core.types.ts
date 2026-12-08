// ── Computed getter memoization types ─────────────────────────────────────────

/**
 * What a property of a getter's own node gave the first time a run of the
 * getter read it: a plain value, a child's proxy, another getter's result, or
 * a marker for a property that was missing.
 */
export type DepEntry = {
  prop: string | symbol;
  value: unknown;
  /**
   * The version of the store node `value` is, -1 when it is not one, or `NaN`
   * for a getter that threw.
   */
  version: number;
};

/** Cached result of a memoized computed getter, together with its dependencies. */
export type ComputedEntry = {
  value: unknown;
  /** One entry per property read, in the order of the first read. */
  deps: DepEntry[];
  /** The owning node's version when this entry was last found valid. */
  stamp: number;
};
