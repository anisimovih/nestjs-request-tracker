import { SetMetadata } from '@nestjs/common';
import { TRACK_REQUEST_METADATA } from './constants.js';
import type { RelationFallback, RelationMapping } from './relations.js';

export interface TrackRequestOptions<TResponse = any, R extends string = string> {
  /** Where to find related entity IDs in a successful response body. */
  relations?: RelationMapping<TResponse, R>;
  /** Used when the response yields no IDs, e.g. for failed requests or empty responses. */
  fallback?: RelationFallback<R>;
  /** Copied to `IncomingRequestRecord.metadata`. */
  metadata?: Record<string, unknown>;
}

export interface TrackRequestMetadata {
  skip?: boolean;
  relations?: object;
  fallback?: RelationFallback;
  metadata?: Record<string, unknown>;
}

/**
 * Persists the request (and outgoing calls it makes) through the configured `RequestStore`.
 * Applicable to a controller class or a single route handler; handler options win.
 */
export function TrackRequest<TResponse = any, R extends string = string>(
  options: TrackRequestOptions<TResponse, R> = {},
): ClassDecorator & MethodDecorator {
  const metadata: TrackRequestMetadata = {
    relations: options.relations as object | undefined,
    fallback: options.fallback,
    metadata: options.metadata,
  };
  return SetMetadata(TRACK_REQUEST_METADATA, metadata);
}

/** Disables tracking for a handler inside a tracked controller or with `trackAllRoutes` enabled. */
export function SkipRequestTracking(): ClassDecorator & MethodDecorator {
  return SetMetadata(TRACK_REQUEST_METADATA, { skip: true } satisfies TrackRequestMetadata);
}

/**
 * Binds relation names once so every decorator usage is checked against them.
 *
 * @example
 * export const { TrackRequest } = createRequestTracking<'orders' | 'customers'>();
 *
 * @TrackRequest<OrderDto>({ relations: { id: 'orders', customerId: 'customers' } })
 */
export function createRequestTracking<R extends string>() {
  return {
    TrackRequest: <TResponse = any>(options?: TrackRequestOptions<TResponse, R>) => TrackRequest<TResponse, R>(options),
    SkipRequestTracking,
  };
}
