import { createRequestTracking } from 'nestjs-request-tracker';

/**
 * Relation names used across the app. Every `@TrackRequest()` mapping is checked against them,
 * and `PrismaRequestStore` maps each one to a relation field on `IncomingRequest`.
 */
export type TrackedRelation = 'orders' | 'customers';

export const { TrackRequest, SkipRequestTracking } = createRequestTracking<TrackedRelation>();
