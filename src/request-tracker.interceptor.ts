import {
  CallHandler,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Observable } from 'rxjs';
import { REQUEST_TRACKER_OPTIONS, TRACK_REQUEST_METADATA } from './constants.js';
import { TrackingContext, trackingStorage } from './context.js';
import type { TrackRequestMetadata } from './decorators.js';
import { extractFallback, extractFromResponse } from './relations.js';
import { RequestTracker } from './request-tracker.service.js';
import type { IncomingRequestRecord, RelationIds, RequestTrackerOptions } from './types.js';

const TRACKED = Symbol('nestjs-request-tracker:tracked');
const CLIENT_CLOSED_REQUEST = 499;

interface Outcome {
  responseBody: unknown;
  statusCode: number;
  reason: string | null;
  succeeded: boolean;
}

@Injectable()
export class RequestTrackerInterceptor implements NestInterceptor {
  constructor(
    // Explicit tokens: DI must not depend on emitted decorator metadata (bundlers, esbuild, Vitest).
    @Inject(RequestTracker) private readonly tracker: RequestTracker,
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(REQUEST_TRACKER_OPTIONS) private readonly options: RequestTrackerOptions<any>,
  ) {}

  intercept(execution: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (execution.getType() !== 'http') return next.handle();

    const config = this.reflector.getAllAndOverride<TrackRequestMetadata | undefined>(TRACK_REQUEST_METADATA, [
      execution.getHandler(),
      execution.getClass(),
    ]);
    if (config?.skip || (!config && !this.options.trackAllRoutes)) return next.handle();

    const http = execution.switchToHttp();
    const req = http.getRequest();
    const res = http.getResponse();
    // Guards against double tracking when both the global and the decorator interceptor apply.
    if (!req || req[TRACKED]) return next.handle();
    req[TRACKED] = true;

    const context: TrackingContext = { outgoing: [], userId: this.tracker.resolveUserId(req) };
    const startedAt = new Date();
    const start = performance.now();

    const finish = (outcome: Outcome) => {
      const record: IncomingRequestRecord = {
        method: String(req.method ?? '').toUpperCase(),
        url: req.originalUrl ?? req.url ?? '',
        handler: `${execution.getClass().name}.${execution.getHandler().name}`,
        requestBody: this.tracker.sanitize(req.body ?? null),
        query: (this.tracker.sanitize(req.query ?? {}) ?? {}) as Record<string, unknown>,
        params: (this.tracker.sanitize(req.params ?? {}) ?? {}) as Record<string, unknown>,
        responseBody: this.tracker.sanitize(outcome.responseBody),
        statusCode: outcome.statusCode,
        reason: outcome.reason === null ? null : outcome.reason.slice(0, 1000),
        userId: context.userId,
        relations: this.extractRelations(config ?? {}, req, outcome),
        startedAt,
        durationMs: Math.round(performance.now() - start),
        ...(config?.metadata ? { metadata: config.metadata } : {}),
      };
      void this.tracker.persist(record, context);
    };

    return new Observable((subscriber) => {
      let settled = false;
      let lastValue: unknown = null;

      const subscription = trackingStorage.run(context, () =>
        next.handle().subscribe({
          next: (value) => {
            lastValue = value;
            subscriber.next(value);
          },
          error: (error: unknown) => {
            settled = true;
            finish(describeError(error));
            subscriber.error(error);
          },
          complete: () => {
            settled = true;
            finish({
              responseBody: lastValue ?? null,
              statusCode: res?.statusCode ?? 200,
              reason: null,
              succeeded: true,
            });
            subscriber.complete();
          },
        }),
      );

      return () => {
        subscription.unsubscribe();
        if (!settled) {
          settled = true;
          finish({
            responseBody: null,
            statusCode: CLIENT_CLOSED_REQUEST,
            reason: 'Request aborted',
            succeeded: false,
          });
        }
      };
    });
  }

  private extractRelations(config: TrackRequestMetadata, req: any, outcome: Outcome): RelationIds {
    try {
      if (outcome.succeeded && config.relations) {
        const fromResponse = extractFromResponse(outcome.responseBody, config.relations);
        if (Object.keys(fromResponse).length > 0) return fromResponse;
      }
      return config.fallback ? extractFallback(config.fallback, req) : {};
    } catch (error) {
      this.tracker.reportError(error, { stage: 'extractRelations' });
      return {};
    }
  }
}

function describeError(error: unknown): Outcome {
  if (error instanceof HttpException) {
    return {
      responseBody: error.getResponse(),
      statusCode: error.getStatus(),
      reason: describeCause(error) ?? error.message,
      succeeded: false,
    };
  }
  const reason = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  return {
    responseBody: { statusCode: HttpStatus.INTERNAL_SERVER_ERROR, message: 'Internal server error' },
    statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
    reason,
    succeeded: false,
  };
}

function describeCause(error: HttpException): string | null {
  const cause = error.cause;
  if (typeof cause === 'string') return cause;
  if (cause instanceof Error) return cause.message;
  return null;
}
