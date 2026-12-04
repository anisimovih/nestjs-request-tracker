import { AsyncLocalStorage } from 'node:async_hooks';
import type { OutgoingRequestRecord, RecordId } from './types.js';

export interface TrackingContext {
  /** Outgoing calls buffered until the incoming request is persisted. */
  outgoing: OutgoingRequestRecord[];
  userId: RecordId | null;
  /** Set once the incoming request is persisted; later outgoing calls are saved immediately. */
  flushed?: boolean;
  incomingId?: RecordId | null;
}

/** Shared across all module instances so outgoing tracking works regardless of DI boundaries. */
export const trackingStorage = new AsyncLocalStorage<TrackingContext>();

export function currentTrackingContext(): TrackingContext | undefined {
  return trackingStorage.getStore();
}
