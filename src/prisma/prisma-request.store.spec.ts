import type { IncomingRequestRecord, OutgoingRequestRecord } from '../types.js';
import { PrismaRequestStore } from './prisma-request.store.js';

function fakeClient() {
  return {
    incomingRequest: { create: vi.fn().mockResolvedValue({ id: 10 }) },
    outgoingRequest: { create: vi.fn().mockResolvedValue({ id: 20 }), createMany: vi.fn().mockResolvedValue({}) },
    order: { create: vi.fn(), findMany: vi.fn().mockResolvedValue([{ id: 1 }]) },
  };
}

const incoming = (overrides: Partial<IncomingRequestRecord> = {}): IncomingRequestRecord => ({
  method: 'POST',
  url: '/orders',
  handler: 'OrdersController.create',
  requestBody: { a: 1 },
  query: {},
  params: {},
  responseBody: null,
  statusCode: 201,
  reason: null,
  userId: 3,
  relations: {},
  startedAt: new Date('2026-01-01T00:00:00Z'),
  durationMs: 12,
  ...overrides,
});

const outgoing = (overrides: Partial<OutgoingRequestRecord> = {}): OutgoingRequestRecord => ({
  target: 'payments',
  method: 'POST',
  url: 'http://pay/charge',
  requestBody: { amount: 1 },
  responseBody: { ok: true },
  statusCode: 200,
  reason: null,
  userId: 3,
  startedAt: new Date('2026-01-01T00:00:00Z'),
  durationMs: 5,
  ...overrides,
});

describe('PrismaRequestStore', () => {
  it('creates incoming request without null values and returns its id', async () => {
    const client = fakeClient();
    const store = new PrismaRequestStore({ client });

    await expect(store.saveIncoming(incoming())).resolves.toBe(10);

    const { data, select } = client.incomingRequest.create.mock.calls[0][0];
    expect(select).toEqual({ id: true });
    expect(data).toEqual({
      method: 'POST',
      url: '/orders',
      handler: 'OrdersController.create',
      requestBody: { a: 1 },
      query: {},
      params: {},
      statusCode: 201,
      userId: 3,
      startedAt: new Date('2026-01-01T00:00:00Z'),
      durationMs: 12,
    });
  });

  it('renames and skips columns', async () => {
    const client = fakeClient();
    const store = new PrismaRequestStore({ client, incomingFields: { requestBody: 'request', handler: false } });

    await store.saveIncoming(incoming());

    const { data } = client.incomingRequest.create.mock.calls[0][0];
    expect(data.request).toEqual({ a: 1 });
    expect(data).not.toHaveProperty('requestBody');
    expect(data).not.toHaveProperty('handler');
  });

  it('connects relations and drops unknown IDs when model is configured', async () => {
    const client = fakeClient();
    const store = new PrismaRequestStore<'orders' | 'tags'>({
      client,
      relations: { orders: { field: 'orders', model: 'order' }, tags: 'tags' },
    });

    await store.saveIncoming(incoming({ relations: { orders: [1, 2], tags: ['x'] } }));

    expect(client.order.findMany).toHaveBeenCalledWith({ where: { id: { in: [1, 2] } }, select: { id: true } });
    const { data } = client.incomingRequest.create.mock.calls[0][0];
    expect(data.orders).toEqual({ connect: [{ id: 1 }] });
    expect(data.tags).toEqual({ connect: [{ id: 'x' }] });
  });

  it('skips a relation when none of its IDs exist', async () => {
    const client = fakeClient();
    client.order.findMany.mockResolvedValue([]);
    const store = new PrismaRequestStore<'orders'>({
      client,
      relations: { orders: { field: 'orders', model: 'order' } },
    });

    await store.saveIncoming(incoming({ relations: { orders: [99] } }));

    expect(client.incomingRequest.create.mock.calls[0][0].data).not.toHaveProperty('orders');
  });

  it('merges relation connections into custom mapIncoming output', async () => {
    const client = fakeClient();
    const store = new PrismaRequestStore<'orders'>({
      client,
      relations: { orders: 'orders' },
      mapIncoming: (record) => ({ path: record.url }),
    });

    await store.saveIncoming(incoming({ relations: { orders: [1] } }));

    expect(client.incomingRequest.create.mock.calls[0][0].data).toEqual({
      path: '/orders',
      orders: { connect: [{ id: 1 }] },
    });
  });

  it('uses create for a single outgoing record and links incoming id', async () => {
    const client = fakeClient();
    const store = new PrismaRequestStore({ client });

    await store.saveOutgoing([outgoing({ reason: null })], 10);

    const { data } = client.outgoingRequest.create.mock.calls[0][0];
    expect(data.incomingRequestId).toBe(10);
    expect(data).not.toHaveProperty('reason');
    expect(client.outgoingRequest.createMany).not.toHaveBeenCalled();
  });

  it('uses createMany for several outgoing records and omits null incoming id', async () => {
    const client = fakeClient();
    const store = new PrismaRequestStore({ client, incomingIdField: 'parentId' });

    await store.saveOutgoing([outgoing(), outgoing({ target: 'mail' })], null);

    const { data } = client.outgoingRequest.createMany.mock.calls[0][0];
    expect(data).toHaveLength(2);
    expect(data[0]).not.toHaveProperty('parentId');
    expect(data[1].target).toBe('mail');
  });

  it('fails fast on unknown model delegates', () => {
    expect(() => new PrismaRequestStore({ client: {}, incomingModel: 'nope' })).toThrow(
      'Prisma client has no model delegate "nope"',
    );
  });
});
