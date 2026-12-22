import {batch, setMethodHook, snapshot, subscribe} from '../../storeRuntime';
import {restoreState} from '../cloneSnapshot/cloneSnapshot';

// ── Redux DevTools types (minimal subset) ────────────────────────────────────

type DevToolsMessage = {
  type: string;
  payload?: {
    type?: string;
    actionId?: number;
    status?: boolean;
    nextLiftedState?: {
      nextActionId?: number;
      computedStates?: {state?: unknown}[];
    };
  };
  state?: string;
};

type DevToolsConnection = {
  init: (state: unknown) => void;
  send: (action: {type: string} | null, state: unknown) => void;
  subscribe: (listener: (message: DevToolsMessage) => void) => () => void;
};

type DevToolsExtension = {
  connect: (options: Omit<DevtoolsOptions, 'enabled'>) => DevToolsConnection;
};

// Read the extension through a local type. Declaring it on the global `Window`
// would reach every consumer's program and can clash with their own typings.
// The extension puts its own settings in the second one, after the page has
// connected.
type DevToolsHost = {
  __REDUX_DEVTOOLS_EXTENSION__?: DevToolsExtension;
  devToolsOptions?: {filter?: string};
};

// The one global of Node read here, typed locally for the same reason: a
// program without Node's types compiles this file too.
declare const process: {env: {NODE_ENV?: string}};

// ── Options ──────────────────────────────────────────────────────────────────

export type DevtoolsOptions = {
  /** Display name in the DevTools panel. Defaults to `'ClassyStore'`. */
  name?: string;
  /**
   * Set to `false` to disable the integration (returns an inert handle), or
   * `true` to enable it in any build. Defaults to on only where
   * `process.env.NODE_ENV` can be read, or a bundler replaced it, and is not
   * `'production'`.
   */
  enabled?: boolean;
  /** How many entries the panel keeps. Defaults to 50. */
  maxAge?: number;
  /** Passed to the extension's `connect()` as it is. */
  trace?: boolean;
  /** Passed to the extension's `connect()` as it is. */
  traceLimit?: number;
  /** Passed to the extension's `connect()` as it is. */
  actionsDenylist?: string | string[];
  /** Passed to the extension's `connect()` as it is. */
  actionsAllowlist?: string | string[];
};

export type DevtoolsHandle = {
  /** Disconnect from DevTools and stop observing the store. Safe to call repeatedly. */
  dispose: () => void;
};

// ── Implementation ───────────────────────────────────────────────────────────

/** Open connections, in this copy of the module. */
let connections = 0;
/** The key of the outermost store method running now, while connected. */
let currentAction: string | undefined;

/**
 * The core's method hook (decision 27): it runs every store method call while
 * at least one connection is open, and names the entry after the key the
 * outermost method was first read under.
 */
function named(
  method: (...args: unknown[]) => unknown,
  receiver: object,
  args: unknown[],
  key: string | symbol,
): unknown {
  const outer = currentAction;
  currentAction ??= String(key);
  try {
    return batch(() => Reflect.apply(method, receiver, args));
  } finally {
    currentAction = outer;
  }
}

/**
 * Connect a store proxy to Redux DevTools for state inspection and time-travel debugging.
 *
 * Each outermost store method sends one entry, named after the key the method
 * was first read under, when it returns. Direct writes made in one task send
 * one `STORE_UPDATE` entry, from a microtask.
 * A jump, `RESET`, `ROLLBACK` and `IMPORT_STATE` restore the store's data
 * fields in one transaction, through the restore `withHistory` uses; a jump to
 * an entry this session sent restores the snapshot it sent. While the
 * panel's pause button is pressed, no entry is sent.
 *
 * @param proxyStore - A reactive proxy created by `createClassyStore()`.
 * @param options - Optional configuration.
 * @returns A handle whose `dispose()` disconnects from DevTools and unsubscribes.
 */
export function devtools<T extends object>(
  proxyStore: T,
  options?: DevtoolsOptions,
): DevtoolsHandle {
  const {
    name = 'ClassyStore',
    enabled,
    maxAge = 50,
    ...extensionOptions
  } = options ?? {};
  let on = enabled;
  if (on === undefined) {
    // On by default only where `NODE_ENV` can be read, or a bundler replaced
    // it, and is not `production`: the inline read inside `try` of decision
    // 36. Where there is no `process` and nothing replaced the read, nothing
    // says it is development: off.
    try {
      if (process.env.NODE_ENV !== 'production') {
        on = true;
      }
    } catch {
      // No `process`, and nothing replaced the read: production.
    }
  }

  const extension =
    on && typeof window !== 'undefined'
      ? (window as unknown as DevToolsHost).__REDUX_DEVTOOLS_EXTENSION__
      : undefined;
  // Guard: no extension or disabled
  if (!extension) return {dispose() {}};

  // The extension keeps every entry of a connection that names no `maxAge`.
  const connection = extension.connect({name, maxAge, ...extensionOptions});
  if (!connections++) setMethodHook(named);

  // A deny or an allow list, given here or in the settings of the extension,
  // makes it drop entries, and its ids then part from the ones counted here:
  // every jump is restored from its JSON.
  const exact = () =>
    !extensionOptions.actionsDenylist &&
    !extensionOptions.actionsAllowlist &&
    !/SPECIFIC/.test(
      (window as unknown as DevToolsHost).devToolsOptions?.filter as string,
    );
  // The snapshots sent, by the id the extension gives each entry, so that a
  // jump to one restores it exactly: a `Date` stays a `Date`.
  const sent = new Map<number, object>();
  let nextId = 0;
  const initial = snapshot(proxyStore);

  // A snapshot carries class getters on its prototype, so the extension's
  // serialiser does not see them (decision 43). The panel gets the values of
  // the root's class getters beside its fields, listed once here; a getter
  // that throws shows its error and the entry is still sent. Nested objects,
  // and a root without class getters, go as they are.
  const getters: string[] = [];
  for (
    let proto = Object.getPrototypeOf(proxyStore);
    proto && proto !== Object.prototype;
    proto = Object.getPrototypeOf(proto)
  ) {
    const descriptors = Object.getOwnPropertyDescriptors(proto);
    for (const key of Object.getOwnPropertyNames(descriptors)) {
      if (descriptors[key].get) getters.push(key);
    }
  }

  /** What the panel is sent for a snapshot. */
  function shown(state: object): object {
    if (!getters.length) return state;
    const copy: Record<string, unknown> = {...state};
    for (const key of getters) {
      try {
        copy[key] = (state as Record<string, unknown>)[key];
      } catch (error) {
        copy[key] = String(error);
      }
    }
    return copy;
  }

  /** Keep a sent snapshot under the next id, and drop one past `maxAge`. */
  function keep(state: object): object {
    sent.set(nextId, state);
    sent.delete(nextId - maxAge);
    nextId++;
    return state;
  }

  /** Start the panel again from the current state, as entry 0. */
  function init(): void {
    sent.clear();
    nextId = 0;
    connection.init(shown(keep(snapshot(proxyStore))));
  }

  // The panel's pause button: while it is paused, no entry is sent. The
  // extension drops an entry sent while it is paused, so one counted here would
  // part the ids. It stays paused through an `init()`, though its panel then
  // shows that it records, until the button sends `status: false`.
  let paused = false;

  function send(type: string): void {
    if (paused) return;
    connection.send({type}, shown(keep(snapshot(proxyStore))));
  }

  init();

  // Set while a restore runs, so that it is not sent back as an entry.
  let applying = false;
  let disposed = false;
  // A direct write is waiting for this task's `STORE_UPDATE` entry.
  let directWrites = false;

  const unsubscribeFromStore = subscribe(
    proxyStore,
    () => {
      if (applying) return;
      if (currentAction !== undefined) {
        // A direct write still waiting in this task is part of this entry.
        directWrites = false;
        send(currentAction);
        return;
      }
      // Direct writes outside a method: one entry per task, so a loop of
      // writes takes one snapshot and not one per write.
      if (directWrites) return;
      directWrites = true;
      queueMicrotask(() => {
        if (!directWrites || disposed) return;
        directWrites = false;
        send('STORE_UPDATE');
      });
    },
    {sync: true},
  );

  /**
   * Restore a state through the restore `withHistory` uses, in one
   * transaction. A state that is not an object changes nothing; a restore
   * that throws is logged, and the extension shows the entry it jumped to
   * until the next one arrives.
   */
  function restore(state: unknown, fromOutside: boolean): void {
    if (typeof state !== 'object' || state === null || Array.isArray(state))
      return;
    applying = true;
    try {
      restoreState(proxyStore, state, fromOutside);
    } catch (error) {
      console.error(error);
    } finally {
      applying = false;
    }
  }

  /**
   * The JSON the extension sent. An own `__proto__` key it holds is dropped
   * by the restore, at every depth, as for any state from outside.
   */
  function parse(text: string | undefined): unknown {
    try {
      return JSON.parse(text as string);
    } catch {
      // A malformed state changes nothing.
      return undefined;
    }
  }

  // Listen for DevTools dispatches (time travel and the panel's buttons)
  const devToolsUnsub = connection.subscribe((message: DevToolsMessage) => {
    if (message.type !== 'DISPATCH') return;
    const payload = message.payload ?? {};
    switch (payload.type) {
      case 'JUMP_TO_STATE':
      case 'JUMP_TO_ACTION': {
        const kept = exact() ? sent.get(payload.actionId as number) : undefined;
        if (kept) restore(kept, false);
        else restore(parse(message.state), true);
        return;
      }
      case 'RESET':
        restore(initial, false);
        init();
        return;
      case 'COMMIT':
        init();
        return;
      case 'PAUSE_RECORDING':
        // Jumps and the other buttons still work while paused.
        paused = !!payload.status;
        return;
      case 'ROLLBACK':
        restore(parse(message.state), true);
        init();
        return;
      case 'IMPORT_STATE': {
        const lifted = payload.nextLiftedState;
        const states = lifted?.computedStates ?? [];
        restore(states[states.length - 1]?.state, true);
        // Paused, the extension drops the history sent back and keeps its own.
        if (paused) return;
        // The snapshots kept so far are not the imported entries. Ids go on
        // from the import's next id; without one, NaN matches no id the
        // extension sends, and each snapshot kept under it is dropped at once.
        sent.clear();
        nextId = Number(lifted?.nextActionId);
        connection.send(null, lifted);
        return;
      }
    }
  });

  return {
    dispose() {
      if (disposed) return;
      disposed = true;
      if (!--connections) setMethodHook(undefined);
      unsubscribeFromStore();
      devToolsUnsub();
    },
  };
}
