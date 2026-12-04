import type { IncomingRequestRecord, OutgoingRequestRecord, RecordId, RequestStore } from '../types.js';

export interface StoredIncoming<R extends string = string> extends IncomingRequestRecord<R> {
  id: number;
}

export interface StoredOutgoing extends OutgoingRequestRecord {
  id: number;
  incomingId: RecordId | null;
}

/** Keeps records in memory. Intended for tests and local development. */
export class InMemoryRequestStore<R extends string = string> implements RequestStore<R> {
  readonly incoming: StoredIncoming<R>[] = [];
  readonly outgoing: StoredOutgoing[] = [];
  private nextId = 1;

  async saveIncoming(record: IncomingRequestRecord<R>): Promise<number> {
    const id = this.nextId++;
    this.incoming.push({ ...record, id });
    return id;
  }

  async saveOutgoing(records: OutgoingRequestRecord[], incomingId: RecordId | null): Promise<void> {
    for (const record of records) {
      this.outgoing.push({ ...record, id: this.nextId++, incomingId });
    }
  }

  clear(): void {
    this.incoming.length = 0;
    this.outgoing.length = 0;
  }
}
