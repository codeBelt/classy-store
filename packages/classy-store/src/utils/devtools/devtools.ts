import {batch, setMethodHook, snapshot, subscribe} from '../../storeRuntime';
import {findGetterDescriptor} from '../internal/internal';

// ── Redux DevTools types (minimal subset) ────────────────────────────────────

type DevToolsMessage = {
  type: string;
  payload?: {type?: string};
  state?: string;
};

type DevToolsConnection = {
  init: (state: unknown) => void;
  send: (action: string | {type: string}, state: unknown) => void;
  subscribe: (listener: (message: DevToolsMessage) => void) => () => void;
};

type DevToolsExtension = {
  connect: (options: Omit<DevtoolsOptions, 'enabled'>) => DevToolsConnection;
};

// Read the extension through a local type. Declaring it on the global `Window`
// would reach every consumer's program and can clash with their own typings.
type DevToolsHost = {__REDUX_DEVTOOLS_EXTENSION__?: DevToolsExtension};

// ── Options ──────────────────────────────────────────────────────────────────

export type DevtoolsOptions = {
  /** Display name in the DevTools panel. Defaults to `'ClassyStore'`. */
  name?: string;
  /** Set to `false` to disable the integration (returns an inert handle). Defaults to `true`. */
  enabled?: boolean;
  /** How many entries the extension keeps. Its own default is 50. */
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
 * Listens for `DISPATCH` messages (`JUMP_TO_STATE`, `JUMP_TO_ACTION`) and applies
 * the received state back to the store proxy, skipping getters and methods.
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
    enabled = true,
    ...extensionOptions
  } = options ?? {};

  const extension =
    enabled && typeof window !== 'undefined'
      ? (window as unknown as DevToolsHost).__REDUX_DEVTOOLS_EXTENSION__
      : undefined;
  // Guard: no extension or disabled
  if (!extension) return {dispose() {}};

  const connection = extension.connect({name, ...extensionOptions});
  if (!connections++) setMethodHook(named);

  // Send initial state
  connection.init(snapshot(proxyStore));

  // Track whether we're currently applying time-travel state to avoid
  // re-sending the state we just applied.
  let isTimeTraveling = false;
  let disposed = false;
  // A direct write is waiting for this task's `STORE_UPDATE` entry.
  let directWrites = false;

  const unsubscribeFromStore = subscribe(
    proxyStore,
    () => {
      if (isTimeTraveling) return;
      if (currentAction !== undefined) {
        // A direct write still waiting in this task is part of this entry.
        directWrites = false;
        connection.send({type: currentAction}, snapshot(proxyStore));
        return;
      }
      // Direct writes outside a method: one entry per task, so a loop of
      // writes takes one snapshot and not one per write.
      if (directWrites) return;
      directWrites = true;
      queueMicrotask(() => {
        if (!directWrites || disposed) return;
        directWrites = false;
        connection.send({type: 'STORE_UPDATE'}, snapshot(proxyStore));
      });
    },
    {sync: true},
  );

  // Listen for DevTools dispatches (time-travel)
  const devToolsUnsub = connection.subscribe((message: DevToolsMessage) => {
    if (message.type === 'DISPATCH' && message.state) {
      const payloadType = message.payload?.type;
      if (payloadType === 'JUMP_TO_STATE' || payloadType === 'JUMP_TO_ACTION') {
        try {
          const newState = JSON.parse(message.state) as Record<string, unknown>;
          isTimeTraveling = true;

          // Apply state back to the proxy, skipping getters and methods
          for (const key of Object.keys(newState)) {
            // Skip getters
            if (findGetterDescriptor(proxyStore, key)?.get) continue;
            // Skip methods
            if (
              typeof (proxyStore as Record<string, unknown>)[key] === 'function'
            ) {
              continue;
            }
            (proxyStore as Record<string, unknown>)[key] = newState[key];
          }
        } catch {
          // JSON.parse or property assignment failed — ignore.
        } finally {
          // Reset after microtask so the batched subscription callback
          // (which fires via queueMicrotask) still sees the flag as true.
          queueMicrotask(() => {
            isTimeTraveling = false;
          });
        }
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
