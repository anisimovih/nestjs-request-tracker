import 'reflect-metadata';
import { Controller, Get, Inject, INestApplication, NotFoundException, Param, Post } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import axios, { AxiosInstance } from 'axios';
import { createServer, Server } from 'node:http';
import { AddressInfo } from 'node:net';
import request from 'supertest';
import { RequestTracker, RequestTrackerModule, TrackRequest } from '../src/index.js';
import { PrismaRequestStore } from '../src/prisma/index.js';
import { createRequire } from 'node:module';
import { inject } from 'vitest';

// The generated client is CommonJS; load it natively instead of through the Vite transform.
const { PrismaClient } = createRequire(import.meta.url)(
  './prisma/generated/index.js',
) as typeof import('./prisma/generated/index.js');

const API = Symbol('API');

@Controller('orders')
class OrdersController {
  constructor(@Inject(API) private readonly api: AxiosInstance) {}

  @Post(':id/confirm')
  @TrackRequest<{ orderIds: number[] }, 'orders'>({ relations: { orderIds: 'orders' } })
  async confirm(@Param('id') id: string) {
    await this.api.post('/notify', { orderId: Number(id) });
    await this.api.post('/audit', { orderId: Number(id) });
    return { orderIds: [Number(id), 999] };
  }

  @Get(':id')
  @TrackRequest<unknown, 'orders'>({ fallback: { relation: 'orders', param: 'id' } })
  find(@Param('id') id: string): never {
    throw new NotFoundException(`Order ${id} not found`);
  }
}

describe('PrismaRequestStore with SQLite (e2e)', () => {
  const prisma = new PrismaClient({ datasourceUrl: inject('databaseUrl') });
  let upstream: Server;
  let app: INestApplication;

  beforeAll(async () => {
    upstream = createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{"ok":true}');
    });
    await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', resolve));
    const baseURL = `http://127.0.0.1:${(upstream.address() as AddressInfo).port}`;

    const moduleRef = await Test.createTestingModule({
      imports: [
        RequestTrackerModule.forRoot({
          store: new PrismaRequestStore<'orders'>({
            client: prisma,
            relations: { orders: { field: 'orders', model: 'order' } },
          }),
          onError: (error) => {
            throw error;
          },
        }),
      ],
      controllers: [OrdersController],
      providers: [
        {
          provide: API,
          inject: [RequestTracker],
          useFactory: (tracker: RequestTracker) => {
            const instance = axios.create({ baseURL });
            tracker.trackAxios(instance, { target: 'notifier' });
            return instance;
          },
        },
      ],
    }).compile();
    app = moduleRef.createNestApplication({ logger: false });
    await app.init();
  });

  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
    await new Promise((resolve) => upstream.close(resolve));
  });

  beforeEach(async () => {
    await prisma.outgoingRequest.deleteMany();
    await prisma.incomingRequest.deleteMany();
    await prisma.order.deleteMany();
  });

  async function waitForRows(expectedIncoming: number, expectedOutgoing: number): Promise<void> {
    const started = Date.now();
    for (;;) {
      const [incoming, outgoing] = await Promise.all([prisma.incomingRequest.count(), prisma.outgoingRequest.count()]);
      if (incoming === expectedIncoming && outgoing === expectedOutgoing) return;
      if (Date.now() - started > 3000) throw new Error(`Got ${incoming} incoming, ${outgoing} outgoing`);
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  }

  it('persists incoming request, existing relations and linked outgoing calls', async () => {
    await prisma.order.create({ data: { id: 5 } });

    await request(app.getHttpServer()).post('/orders/5/confirm').expect(201);
    await waitForRows(1, 2);

    const incoming = await prisma.incomingRequest.findFirstOrThrow({
      include: { orders: true, outgoingRequests: true },
    });
    expect(incoming).toMatchObject({
      method: 'POST',
      url: '/orders/5/confirm',
      handler: 'OrdersController.confirm',
      statusCode: 201,
      reason: null,
      userId: null,
      requestBody: {},
      responseBody: { orderIds: [5, 999] },
    });
    // Order 999 does not exist and is dropped instead of failing the insert.
    expect(incoming.orders.map((o) => o.id)).toEqual([5]);
    expect(incoming.outgoingRequests.map((o) => [o.target, o.url.split('/').pop(), o.statusCode])).toEqual(
      expect.arrayContaining([
        ['notifier', 'notify', 200],
        ['notifier', 'audit', 200],
      ]),
    );
    expect(incoming.outgoingRequests[0].requestBody).toEqual({ orderId: 5 });
  });

  it('persists failed requests with fallback relation', async () => {
    await prisma.order.create({ data: { id: 8 } });

    await request(app.getHttpServer()).get('/orders/8').expect(404);
    await waitForRows(1, 0);

    const incoming = await prisma.incomingRequest.findFirstOrThrow({ include: { orders: true } });
    expect(incoming.statusCode).toBe(404);
    expect(incoming.reason).toBe('Order 8 not found');
    expect(incoming.orders.map((o) => o.id)).toEqual([8]);
  });
});
