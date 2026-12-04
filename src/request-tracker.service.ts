import { Inject, Injectable, Logger, LoggerService } from '@nestjs/common';
import type { AxiosError, AxiosInstance, AxiosResponse, InternalAxiosRequestConfig } from 'axios';
import { REQUEST_TRACKER_OPTIONS } from './constants.js';
import { currentTrackingContext, TrackingContext } from './context.js';
import { buildRedactSet, sanitize, SanitizeOptions } from './sanitize.js';
import {
  DEFAULT_REDACT_KEYS,
  IncomingRequestRecord,
  OutgoingRequestRecord,
  RecordId,
  RequestStore,
  RequestTrackerErrorContext,
  RequestTrackerOptions,
} from './types.js';

const AXIOS_META = Symbol('nestjs-request-tracker:axios');
const MAX_REASON_LENGTH = 1000;

interface AxiosCallMeta {
  startedAt: Date;
  start: number;
  requestBody: unknown;
  context: TrackingContext | undefined;
}

export interface TrackAxiosOptions {
  /** Logical name of the called system, stored as `OutgoingRequestRecord.target`. */
  target: string;
}

export type ManualOutgoingRecord = Omit<OutgoingRequestRecord, 'userId' | 'reason' | 'requestBody' | 'responseBody'> &
  Partial<Pick<OutgoingRequestRecord, 'userId' | 'reason' | 'requestBody' | 'responseBody'>>;

/** Persistence and outgoing-call tracking API. Inject it to attach tracking to HTTP clients. */
@Injectable()
export class RequestTracker {
  private readonly store: RequestStore<any>;
  private readonly logger: LoggerService;
  private readonly sanitizeOptions: SanitizeOptions;

  constructor(@Inject(REQUEST_TRACKER_OPTIONS) private readonly options: RequestTrackerOptions<any>) {
    this.store = options.store;
    this.logger = options.logger ?? new Logger('RequestTracker');
    this.sanitizeOptions = {
      redactKeys: buildRedactSet(options.redactKeys ?? DEFAULT_REDACT_KEYS),
      redactValue: options.redactValue ?? '[REDACTED]',
      maxBodyLength: options.maxBodyLength ?? 100_000,
    };
  }

  /**
   * Records every request made through `instance` as an outgoing call.
   * Works with `HttpService.axiosRef` from `@nestjs/axios` or any plain axios instance.
   *
   * @returns function that detaches tracking.
   */
  trackAxios(instance: AxiosInstance, { target }: TrackAxiosOptions): () => void {
    const requestId = instance.interceptors.request.use((config: InternalAxiosRequestConfig) => {
      const meta: AxiosCallMeta = {
        startedAt: new Date(),
        start: performance.now(),
        requestBody: config.data,
        context: currentTrackingContext(),
      };
      Object.defineProperty(config, AXIOS_META, { value: meta, enumerable: false, configurable: true });
      return config;
    });

    const responseId = instance.interceptors.response.use(
      (response: AxiosResponse) => {
        this.recordAxiosCall(instance, target, response.config, response, null);
        return response;
      },
      (error: AxiosError) => {
        if (error?.config) this.recordAxiosCall(instance, target, error.config, error.response, error);
        return Promise.reject(error);
      },
    );

    return () => {
      instance.interceptors.request.eject(requestId);
      instance.interceptors.response.eject(responseId);
    };
  }

  /** Records an outgoing call made with a client other than axios (e.g. `fetch`). */
  recordOutgoing(record: ManualOutgoingRecord): void {
    const context = currentTrackingContext();
    this.enqueueOutgoing(
      {
        ...record,
        requestBody: this.sanitize(record.requestBody),
        responseBody: this.sanitize(record.responseBody),
        reason: truncateReason(record.reason ?? null),
        userId: record.userId ?? context?.userId ?? null,
      },
      context,
    );
  }

  /** @internal */
  resolveUserId(req: any): RecordId | null {
    try {
      const id = this.options.getUserId ? this.options.getUserId(req) : req?.user?.id;
      return id ?? null;
    } catch (error) {
      this.reportError(error, { stage: 'resolveUserId' });
      return null;
    }
  }

  /** @internal */
  sanitize(value: unknown): unknown {
    return sanitize(value, this.sanitizeOptions);
  }

  /** @internal Persists the incoming request, then every outgoing call buffered in its context. */
  async persist(record: IncomingRequestRecord<any>, context: TrackingContext): Promise<void> {
    let incomingId: RecordId | null = null;
    try {
      incomingId = await this.store.saveIncoming(record);
    } catch (error) {
      this.reportError(error, { stage: 'saveIncoming', record });
    }

    context.incomingId = incomingId;
    context.flushed = true;
    const outgoing = context.outgoing.splice(0);
    if (outgoing.length > 0) await this.saveOutgoing(outgoing, incomingId);
  }

  /** @internal */
  reportError(error: unknown, context: RequestTrackerErrorContext): void {
    try {
      if (this.options.onError) {
        this.options.onError(error, context);
        return;
      }
      const message = error instanceof Error ? (error.stack ?? error.message) : String(error);
      this.logger.error(`Request tracking failed at ${context.stage}: ${message}`);
    } catch {
      // Error reporting must never break the request.
    }
  }

  private recordAxiosCall(
    instance: AxiosInstance,
    target: string,
    config: InternalAxiosRequestConfig,
    response: AxiosResponse | undefined,
    error: AxiosError | null,
  ): void {
    const meta = (config as unknown as Record<symbol, AxiosCallMeta | undefined>)[AXIOS_META];
    // Request interceptor did not run (e.g. tracking attached mid-flight); nothing reliable to record.
    if (!meta) return;

    let url: string;
    try {
      url = instance.getUri(config);
    } catch {
      url = config.url ?? '';
    }

    this.enqueueOutgoing(
      {
        target,
        method: (config.method ?? 'GET').toUpperCase(),
        url,
        requestBody: this.sanitize(parseIfJson(meta.requestBody)),
        responseBody: this.sanitize(response?.data ?? null),
        statusCode: response?.status ?? null,
        reason: error ? truncateReason(error.code ? `${error.code}: ${error.message}` : error.message) : null,
        userId: meta.context?.userId ?? null,
        startedAt: meta.startedAt,
        durationMs: Math.round(performance.now() - meta.start),
      },
      meta.context,
    );
  }

  private enqueueOutgoing(record: OutgoingRequestRecord, context: TrackingContext | undefined): void {
    if (!context) {
      if ((this.options.untrackedOutgoing ?? 'save') === 'save') void this.saveOutgoing([record], null);
      return;
    }
    if (!context.flushed) {
      context.outgoing.push(record);
      return;
    }
    // Call finished after the incoming request was already persisted (fire-and-forget calls).
    void this.saveOutgoing([record], context.incomingId ?? null);
  }

  private async saveOutgoing(records: OutgoingRequestRecord[], incomingId: RecordId | null): Promise<void> {
    try {
      await this.store.saveOutgoing(records, incomingId);
    } catch (error) {
      this.reportError(error, { stage: 'saveOutgoing', record: records });
    }
  }
}

function truncateReason(reason: string | null): string | null {
  if (reason === null) return null;
  return reason.length > MAX_REASON_LENGTH ? `${reason.slice(0, MAX_REASON_LENGTH - 1)}…` : reason;
}

function parseIfJson(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  if (!(trimmed.startsWith('{') || trimmed.startsWith('['))) return value;
  try {
    return JSON.parse(trimmed);
  } catch {
    return value;
  }
}
