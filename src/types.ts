import type { LoggerService } from '@nestjs/common';

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD' | 'OPTIONS' | (string & {});

export type RecordId = string | number;

/** IDs of domain entities a request touched, keyed by relation name (e.g. `{ orders: [1, 2] }`). */
export type RelationIds<R extends string = string> = Partial<Record<R, RecordId[]>>;

export interface IncomingRequestRecord<R extends string = string> {
  method: HttpMethod;
  /** Full original URL including query string. */
  url: string;
  /** `ControllerName.handlerName` of the route that served the request. */
  handler: string;
  requestBody: unknown;
  query: Record<string, unknown>;
  params: Record<string, unknown>;
  responseBody: unknown;
  statusCode: number;
  /** Short failure description; `null` for successful requests. */
  reason: string | null;
  userId: RecordId | null;
  relations: RelationIds<R>;
  startedAt: Date;
  durationMs: number;
  /** Free-form data from the `metadata` option of `@TrackRequest()`. */
  metadata?: Record<string, unknown>;
}

export interface OutgoingRequestRecord {
  /** Logical name of the called system (e.g. `'payments'`), set when attaching tracking to an HTTP client. */
  target: string;
  method: HttpMethod;
  url: string;
  requestBody: unknown;
  responseBody: unknown;
  /** `null` when no response was received (network error, timeout). */
  statusCode: number | null;
  reason: string | null;
  userId: RecordId | null;
  startedAt: Date;
  durationMs: number;
}

/**
 * Persistence backend. Implementations must never be relied upon to throw into request flow:
 * errors are caught by the tracker and reported through `onError`.
 */
export interface RequestStore<R extends string = string> {
  /** Persists an incoming request and returns its ID, which is passed to `saveOutgoing` for linking. */
  saveIncoming(record: IncomingRequestRecord<R>): Promise<RecordId>;
  /**
   * Persists outgoing calls. `incomingId` is `null` for calls made outside a tracked request
   * (cron jobs, queue consumers, untracked routes).
   */
  saveOutgoing(records: OutgoingRequestRecord[], incomingId: RecordId | null): Promise<void>;
}

export interface RequestTrackerErrorContext {
  stage: 'resolveUserId' | 'saveIncoming' | 'saveOutgoing' | 'extractRelations';
  record?: IncomingRequestRecord<any> | OutgoingRequestRecord[];
}

export interface RequestTrackerOptions<R extends string = string> {
  store: RequestStore<R>;
  /**
   * Track every HTTP route, not only those decorated with `@TrackRequest()`.
   * Opt out per route with `@SkipRequestTracking()`. Default: `false`.
   */
  trackAllRoutes?: boolean;
  /** Resolves the acting user's ID. Default: `req.user?.id ?? null`. */
  getUserId?: (req: any) => RecordId | null | undefined;
  /**
   * Keys removed (case-insensitive, at any depth) from bodies, queries and params before saving.
   * Default: {@link DEFAULT_REDACT_KEYS}. Pass `[]` to disable.
   */
  redactKeys?: string[];
  /** Replacement value for redacted keys. Default: `'[REDACTED]'`. */
  redactValue?: unknown;
  /** Serialized bodies longer than this (in characters) are replaced by a truncation marker. Default: 100_000. */
  maxBodyLength?: number;
  /**
   * What to do with outgoing calls made outside a tracked request.
   * `'save'` stores them with `incomingId = null`; `'ignore'` drops them. Default: `'save'`.
   */
  untrackedOutgoing?: 'save' | 'ignore';
  /** Called when storing or relation extraction fails. Default: logs via `logger`. */
  onError?: (error: unknown, context: RequestTrackerErrorContext) => void;
  /** Logger for internal diagnostics. Default: Nest `Logger` with context `RequestTracker`. */
  logger?: LoggerService;
}

export const DEFAULT_REDACT_KEYS = [
  'password',
  'passwd',
  'secret',
  'token',
  'accessToken',
  'refreshToken',
  'authorization',
  'apiKey',
  'api_key',
  'cookie',
];
