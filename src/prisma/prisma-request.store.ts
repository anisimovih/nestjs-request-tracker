import type { IncomingRequestRecord, OutgoingRequestRecord, RecordId, RelationIds, RequestStore } from '../types.js';

/** Minimal shape of a Prisma model delegate used by the store. */
export interface PrismaModelDelegate {
  create(args: { data: Record<string, unknown>; select?: Record<string, boolean> }): Promise<Record<string, unknown>>;
  createMany?(args: { data: Record<string, unknown>[] }): Promise<unknown>;
  findMany?(args: {
    where: Record<string, unknown>;
    select: Record<string, boolean>;
  }): Promise<Record<string, unknown>[]>;
}

export interface PrismaRelationConfig {
  /** Relation field on the incoming-request model (e.g. `'orders'`). */
  field: string;
  /** Model delegate name of the related entity (e.g. `'order'`). When set, unknown IDs are dropped before connecting. */
  model?: string;
  /** Primary key field of the related model. Default: `'id'`. */
  idField?: string;
}

type IncomingField = Exclude<keyof IncomingRequestRecord, 'relations'>;
type OutgoingField = keyof OutgoingRequestRecord;

export interface PrismaRequestStoreOptions<R extends string = string> {
  /** `PrismaClient` instance (or a subclass such as a Nest `PrismaService`). */
  client: object;
  /** Delegate name of the incoming-request model. Default: `'incomingRequest'`. */
  incomingModel?: string;
  /** Delegate name of the outgoing-request model. Default: `'outgoingRequest'`. */
  outgoingModel?: string;
  /** Maps relation names used in `@TrackRequest()` to relation fields on the incoming model. */
  relations?: Partial<Record<R, string | PrismaRelationConfig>>;
  /** Column renames for the incoming model. Set a field to `false` to skip it. */
  incomingFields?: Partial<Record<IncomingField, string | false>>;
  /** Column renames for the outgoing model. Set a field to `false` to skip it. */
  outgoingFields?: Partial<Record<OutgoingField, string | false>>;
  /** Scalar FK column on the outgoing model referencing the incoming request. Default: `'incomingRequestId'`. */
  incomingIdField?: string;
  /** Primary key field of the incoming model. Default: `'id'`. */
  idField?: string;
  /** Full control over the incoming `create` payload. Relation `connect` data is still merged in. */
  mapIncoming?: (record: IncomingRequestRecord<R>) => Record<string, unknown>;
  /** Full control over each outgoing `create` payload, including the incoming link. */
  mapOutgoing?: (record: OutgoingRequestRecord, incomingId: RecordId | null) => Record<string, unknown>;
}

/**
 * `RequestStore` backed by Prisma. Works with any provider supported by Prisma and does not
 * import `@prisma/client`; models are resolved by delegate name at runtime.
 *
 * `null` values are omitted from payloads, so optional `Json?` columns end up as database NULL
 * without requiring `Prisma.JsonNull`.
 */
export class PrismaRequestStore<R extends string = string> implements RequestStore<R> {
  private readonly incoming: PrismaModelDelegate;
  private readonly outgoing: PrismaModelDelegate;
  private readonly relations: [R, Required<Pick<PrismaRelationConfig, 'field' | 'idField'>> & { model?: string }][];

  constructor(private readonly options: PrismaRequestStoreOptions<R>) {
    this.incoming = this.delegate(options.incomingModel ?? 'incomingRequest');
    this.outgoing = this.delegate(options.outgoingModel ?? 'outgoingRequest');
    this.relations = Object.entries(options.relations ?? {}).map(([name, config]) => {
      const normalized = typeof config === 'string' ? { field: config } : (config as PrismaRelationConfig);
      return [name as R, { field: normalized.field, model: normalized.model, idField: normalized.idField ?? 'id' }];
    });
  }

  async saveIncoming(record: IncomingRequestRecord<R>): Promise<RecordId> {
    const idField = this.options.idField ?? 'id';
    const base = this.options.mapIncoming
      ? this.options.mapIncoming(record)
      : mapFields(record, this.options.incomingFields, INCOMING_FIELDS);
    const data = { ...base, ...(await this.buildConnections(record.relations)) };

    const created = await this.incoming.create({ data, select: { [idField]: true } });
    return created[idField] as RecordId;
  }

  async saveOutgoing(records: OutgoingRequestRecord[], incomingId: RecordId | null): Promise<void> {
    if (records.length === 0) return;
    const incomingIdField = this.options.incomingIdField ?? 'incomingRequestId';
    const rows = records.map((record) =>
      this.options.mapOutgoing
        ? this.options.mapOutgoing(record, incomingId)
        : omitNulls({
            ...mapFields(record, this.options.outgoingFields, OUTGOING_FIELDS),
            [incomingIdField]: incomingId,
          }),
    );

    if (rows.length > 1 && this.outgoing.createMany) {
      await this.outgoing.createMany({ data: rows });
      return;
    }
    for (const data of rows) await this.outgoing.create({ data });
  }

  private async buildConnections(relations: RelationIds<R>): Promise<Record<string, unknown>> {
    const data: Record<string, unknown> = {};
    for (const [name, config] of this.relations) {
      let ids = relations[name] ?? [];
      if (ids.length === 0) continue;

      if (config.model) {
        const delegate = this.delegate(config.model);
        if (!delegate.findMany) throw new Error(`Prisma model "${config.model}" has no findMany`);
        const found = await delegate.findMany({
          where: { [config.idField]: { in: ids } },
          select: { [config.idField]: true },
        });
        const existing = new Set(found.map((row) => String(row[config.idField])));
        ids = ids.filter((id) => existing.has(String(id)));
        if (ids.length === 0) continue;
      }

      data[config.field] = { connect: ids.map((id) => ({ [config.idField]: id })) };
    }
    return data;
  }

  private delegate(name: string): PrismaModelDelegate {
    const delegate = (this.options.client as Record<string, unknown>)[name] as PrismaModelDelegate | undefined;
    if (!delegate || typeof delegate.create !== 'function') {
      throw new Error(`Prisma client has no model delegate "${name}"`);
    }
    return delegate;
  }
}

const INCOMING_FIELDS: readonly IncomingField[] = [
  'method',
  'url',
  'handler',
  'requestBody',
  'query',
  'params',
  'responseBody',
  'statusCode',
  'reason',
  'userId',
  'startedAt',
  'durationMs',
  'metadata',
];

const OUTGOING_FIELDS: readonly OutgoingField[] = [
  'target',
  'method',
  'url',
  'requestBody',
  'responseBody',
  'statusCode',
  'reason',
  'userId',
  'startedAt',
  'durationMs',
];

function mapFields<T extends object, K extends keyof T & string>(
  record: T,
  renames: Partial<Record<K, string | false>> | undefined,
  fields: readonly K[],
): Record<string, unknown> {
  const data: Record<string, unknown> = {};
  for (const field of fields) {
    const column: string | false = renames?.[field] ?? field;
    if (column === false) continue;
    const value = record[field];
    if (value !== null && value !== undefined) data[column] = value;
  }
  return data;
}

function omitNulls(data: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(data).filter(([, value]) => value !== null && value !== undefined));
}
