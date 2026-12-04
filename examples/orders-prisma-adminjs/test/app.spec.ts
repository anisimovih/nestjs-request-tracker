import type { INestApplication } from '@nestjs/common';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { createServer } from 'node:net';
import request from 'supertest';
import { inject } from 'vitest';
import type { PrismaService } from '../src/prisma/prisma.service.js';

async function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const server = createServer().listen(0, '127.0.0.1', () => {
      const { port } = server.address() as { port: number };
      server.close(() => resolve(port));
    });
  });
}

async function waitFor<T>(read: () => Promise<T>, done: (value: T) => boolean): Promise<T> {
  const started = Date.now();
  for (;;) {
    const value = await read();
    if (done(value)) return value;
    if (Date.now() - started > 5000) throw new Error(`Timed out, last value: ${JSON.stringify(value)}`);
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

describe('orders example', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  beforeAll(async () => {
    const port = await freePort();
    process.env.DATABASE_URL = inject('databaseUrl');
    process.env.PORT = String(port);
    process.env.PAYMENTS_URL = `http://127.0.0.1:${port}/fake-payments`;
    process.env.ADMIN_JS_SKIP_BUNDLE = 'true';

    // Imported after env is set: PaymentsModule reads PAYMENTS_URL when the module is declared.
    // NestFactory instead of Test.createTestingModule(): @adminjs/nestjs picks its Express loader while
    // the module compiles, and a testing module has no HTTP adapter at that point (AdminJS routes would 404).
    const { NestFactory } = await import('@nestjs/core');
    const { AppModule } = await import('../src/app.module.js');
    const { PrismaService } = await import('../src/prisma/prisma.service.js');

    app = await NestFactory.create(AppModule, { logger: false });
    await app.listen(port, '127.0.0.1');
    prisma = app.get(PrismaService);
    await prisma.customer.createMany({
      data: [
        { id: 1, name: 'Ada Lovelace', email: 'ada@example.com' },
        { id: 2, name: 'Alan Turing', email: 'alan@example.com' },
      ],
    });
  });

  afterAll(async () => {
    await app?.close();
  });

  beforeEach(async () => {
    await prisma.outgoingRequest.deleteMany();
    await prisma.incomingRequest.deleteMany();
  });

  const latestIncoming = () =>
    prisma.incomingRequest.findMany({
      orderBy: { id: 'desc' },
      include: { orders: true, customers: true, outgoingRequests: true },
    });

  it('tracks a successful order with relations, user and redacted outgoing payment call', async () => {
    const res = await request(app.getHttpServer())
      .post('/orders')
      .set('x-user-id', '42')
      .send({ customerId: 1, total: 250 })
      .expect(201);

    const [incoming] = await waitFor(latestIncoming, (rows) => rows[0]?.outgoingRequests.length === 1);
    expect(incoming).toMatchObject({ method: 'POST', url: '/orders', statusCode: 201, userId: 42, reason: null });
    expect(incoming.orders.map((o) => o.id)).toEqual([res.body.id]);
    expect(incoming.customers.map((c) => c.id)).toEqual([1]);
    expect(incoming.metadata).toEqual({ feature: 'checkout' });
    expect(incoming.outgoingRequests[0]).toMatchObject({
      target: 'payments',
      statusCode: 201,
      requestBody: { amount: 250, reference: `order-${res.body.id}`, cardToken: '[REDACTED]' },
    });
  });

  it('tracks a declined payment: 502 incoming, 402 outgoing, customer linked via fallback', async () => {
    await request(app.getHttpServer()).post('/orders').send({ customerId: 2, total: 5000 }).expect(502);

    const [incoming] = await waitFor(latestIncoming, (rows) => rows[0]?.outgoingRequests.length === 1);
    expect(incoming).toMatchObject({ statusCode: 502, reason: 'Insufficient funds' });
    expect(incoming.customers.map((c) => c.id)).toEqual([2]);
    expect(incoming.outgoingRequests[0]).toMatchObject({ statusCode: 402 });
  });

  it('skips untracked routes and drops unknown relation IDs', async () => {
    await request(app.getHttpServer()).get('/customers/ping/health').expect(200);
    await request(app.getHttpServer()).get('/orders/999').expect(404);

    const rows = await waitFor(latestIncoming, (r) => r.length >= 1);
    expect(rows.map((r) => [r.url, r.statusCode, r.orders.length])).toEqual([['/orders/999', 404, 0]]);
  });

  it('serves request history for an order through the AdminJS "Requests" action', async () => {
    const created = await request(app.getHttpServer()).post('/orders').send({ customerId: 1, total: 10 }).expect(201);
    await request(app.getHttpServer()).post(`/orders/${created.body.id}/cancel`).expect(201);
    await waitFor(latestIncoming, (rows) => rows.length === 2 && rows.every((r) => r.outgoingRequests.length === 1));

    const res = await request(app.getHttpServer())
      .get(`/admin/api/resources/Order/records/${created.body.id}/requests`)
      .expect(200);
    expect(res.body.requests.map((r: { url: string; outgoingCount: number }) => [r.url, r.outgoingCount])).toEqual([
      [`/orders/${created.body.id}/cancel`, 1],
      ['/orders', 1],
    ]);
  });

  it('resolves its dependencies locally, not from the parent package checkout', () => {
    // The example lives inside the package repo; a missing dependency would silently resolve from
    // ../../node_modules (different Nest version), which breaks DI in confusing ways.
    const require = createRequire(import.meta.url);
    const local = path.resolve('node_modules');
    for (const dep of ['@nestjs/core', '@nestjs/common', 'nestjs-request-tracker', 'rxjs', 'reflect-metadata']) {
      expect(require.resolve(dep).startsWith(local), dep).toBe(true);
    }
  });

  it('keeps the tracker models in sync with the schema shipped by the package', () => {
    const models = (file: string) =>
      readFileSync(file, 'utf8')
        .slice(readFileSync(file, 'utf8').indexOf('model IncomingRequest'))
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line && !line.startsWith('//'));
    const shipped = models('node_modules/nestjs-request-tracker/schema/request-tracker.prisma');
    const example = models('prisma/schema.prisma').filter(
      (line) => !/^(orders|customers)\s+(Order|Customer)\[\]$/.test(line),
    );
    expect(example).toEqual(shipped);
  });
});
