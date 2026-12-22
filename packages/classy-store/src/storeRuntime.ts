// Both package formats resolve this peer-free entry through #store-runtime.
export {createProxy, isChanged} from 'proxy-compare';
export {
  batch,
  ClassyStore,
  codedMessage,
  createClassyStore,
  getInternal,
  getVersion,
  identityOf,
  isTrackingProxy,
  registerTrackingProxy,
  setMethodHook,
  snapshotNode,
  subscribe,
  unwrap,
} from './core/core';
export {hydrationSnapshots} from './frameworks/react/utils/hydrationSnapshots/hydrationSnapshots';
export {
  originalSnapshotAccessor,
  originalSnapshotPrototype,
  snapshot,
} from './snapshot/snapshot';
