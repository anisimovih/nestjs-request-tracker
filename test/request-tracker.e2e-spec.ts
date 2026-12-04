import 'reflect-metadata';
import {
  BadRequestException,
  Body,
  CanActivate,
  Controller,
  ExecutionContext,
  Get,
  Inject,
  Injectable,
  INestApplication,
  Module,
  NotFoundException,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import axios, { AxiosInstance } from 'axios';
import { createServer, Server } from 'node:http';
import { AddressInfo } from 'node:net';
import request from 'supertest';
import {
  createRequestTracking,
  InMemoryRequestStore,
  RequestStore,
  RequestTracker,
  RequestTrackerModule,
  RequestTrackerOptions,
  SkipRequestTracking,
} from '../src/index.js';

const { TrackRequest } = createRequestTracking<'orders' | 'products'>();
const API = Symbol('API');

interface OrderDto {
  id: number;
  items: { productId: number }[];
}

let upstream: Server;
let upstreamUrl: string;

beforeAll(async () => {
  upstream = createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => {
      const status = req.url?.startsWith('/fail') ? 502 : 200;
      const delay = Number(new URL(req.url ?? '/', 'http://x').searchParams.get('delay') ?? 0);
      setTimeout(() => {
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ echoed: body ? JSON.parse(body) : null, path: req.url }));
      }, delay);
    });
  });
  await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', resolve));
  upstreamUrl = `http://127.0.0.1:${(upstream.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise((resolve) => upstream.close(resolve));
});

@Injectable()
class HeaderUserGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest();
    const id = req.headers['x-user-id'];
    if (id) req.user = { id: Number(id) };
    return true;
  }
}

@Controller('orders')
class OrdersController {
  constructor(@Inject(API) private readonly api: AxiosInstance) {}

  @Post()
  @TrackRequest<OrderDto>({ relations: { id: 'orders', items: { productId: 'products' } } })
  async create(@Body() body: { productIds: number[]; password?: string }): Promise<OrderDto> {
    await this.api.post('/charge', { amount: 10, apiKey: 'secret' });
    return { id: 101, items: body.productIds.map((productId) => ({ productId })) };
  }

  @Get('upstream-failure')
  @TrackRequest()
  async upstreamFailure(): Promise<{ ok: boolean }> {
    try {
      await this.api.get('/fail');
      return { ok: true };
    } catch {
      return { ok: false };
    }
  }

  @Post('fire-and-forget')
  @TrackRequest()
  fireAndForget(): { accepted: boolean } {
    setTimeout(() => void this.api.get('/late').catch(() => undefined), 20);
    return { accepted: true };
  }

  @Get('slow')
  @TrackRequest()
  async slow(@Query('delay') delay: string, @Query('tag') tag: string): Promise<{ tag: string }> {
    await this.api.get(`/slow?delay=${delay}&tag=${tag}`);
    return { tag };
  }

  @Get('untracked')
  async untracked(): Promise<{ ok: boolean }> {
    await this.api.get('/background');
    return { ok: true };
  }

  @Get(':id')
  @TrackRequest({ fallback: { relation: 'orders', param: 'id' }, metadata: { feature: 'lookup' } })
  find(@Param('id') id: string): never {
    throw new NotFoundException(`Order ${id} not found`, { cause: 'order missing in db' });
  }

  @Get(':id/boom')
  @TrackRequest({ fallback: { relation: 'orders', param: 'id' } })
  boom(): never {
    throw new Error('kaboom');
  }
}

@Controller('all')
class EverythingController {
  @Get('a')
  a() {
    return { a: 1 };
  }

  @Get('health')
  @SkipRequestTracking()
  health() {
    return { ok: true };
  }

  @Post('invalid')
  invalid() {
    throw new BadRequestException('bad');
  }
}

async function createApp(options: Partial<RequestTrackerOptions> & { store: RequestStore }): Promise<INestApplication> {
  @Module({
    imports: [RequestTrackerModule.forRoot(options)],
    controllers: [OrdersController, EverythingController],
    providers: [
      { provide: APP_GUARD, useClass: HeaderUserGuard },
      {
        provide: API,
        inject: [RequestTracker],
        useFactory: (tracker: RequestTracker) => {
          const instance = axios.create({ baseURL: upstreamUrl });
          tracker.trackAxios(instance, { target: 'upstream' });
          return instance;
        },
      },
    ],
  })
  class AppModule {}

  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const app = moduleRef.createNestApplication({ logger: false });
  await app.init();
  return app;
}

async function waitFor(condition: () => boolean, timeoutMs = 2000): Promise<void> {
  const started = Date.now();
  while (!condition()) {
    if (Date.now() - started > timeoutMs) throw new Error('Timed out waiting for condition');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

describe('RequestTracker (e2e)', () => {
  let app: INestApplication;
  let store: InMemoryRequestStore<'orders' | 'products'>;

  beforeEach(async () => {
    store = new InMemoryRequestStore();
    app = await createApp({ store });
  });

  afterEach(async () => {
    await app.close();
  });

  it('saves incoming request with relations, redaction and linked outgoing call', async () => {
    await request(app.getHttpServer())
      .post('/orders?token=abc')
      .set('x-user-id', '7')
      .send({ productIds: [1, 2], password: 'hunter2' })
      .expect(201);

    await waitFor(() => store.incoming.length === 1 && store.outgoing.length === 1);
    const [incoming] = store.incoming;
    expect(incoming).toMatchObject({
      method: 'POST',
      url: '/orders?token=abc',
      handler: 'OrdersController.create',
      requestBody: { productIds: [1, 2], password: '[REDACTED]' },
      query: { token: '[REDACTED]' },
      responseBody: { id: 101, items: [{ productId: 1 }, { productId: 2 }] },
      statusCode: 201,
      reason: null,
      userId: 7,
      relations: { orders: [101], products: [1, 2] },
    });
    expect(incoming.durationMs).toBeGreaterThanOrEqual(0);

    const [outgoing] = store.outgoing;
    expect(outgoing).toMatchObject({
      target: 'upstream',
      method: 'POST',
      url: `${upstreamUrl}/charge`,
      requestBody: { amount: 10, apiKey: '[REDACTED]' },
      responseBody: { echoed: { amount: 10, apiKey: '[REDACTED]' }, path: '/charge' },
      statusCode: 200,
      reason: null,
      userId: 7,
      incomingId: incoming.id,
    });
  });

  it('records HttpException status, cause and fallback relation', async () => {
    await request(app.getHttpServer()).get('/orders/55').expect(404);

    await waitFor(() => store.incoming.length === 1);
    expect(store.incoming[0]).toMatchObject({
      statusCode: 404,
      reason: 'order missing in db',
      relations: { orders: [55] },
      userId: null,
      metadata: { feature: 'lookup' },
      responseBody: { statusCode: 404, message: 'Order 55 not found' },
    });
  });

  it('records unknown errors as 500 without leaking details in the response body', async () => {
    await request(app.getHttpServer()).get('/orders/9/boom').expect(500);

    await waitFor(() => store.incoming.length === 1);
    expect(store.incoming[0]).toMatchObject({
      statusCode: 500,
      reason: 'Error: kaboom',
      relations: { orders: [9] },
      responseBody: { statusCode: 500, message: 'Internal server error' },
    });
  });

  it('records failed outgoing calls', async () => {
    await request(app.getHttpServer()).get('/orders/upstream-failure').expect(200);

    await waitFor(() => store.outgoing.length === 1);
    expect(store.outgoing[0]).toMatchObject({
      statusCode: 502,
      reason: expect.stringContaining('502'),
      incomingId: store.incoming[0].id,
    });
  });

  it('links outgoing calls that finish after the response was sent', async () => {
    await request(app.getHttpServer()).post('/orders/fire-and-forget').expect(201);

    await waitFor(() => store.outgoing.length === 1);
    expect(store.outgoing[0].incomingId).toBe(store.incoming[0].id);
    expect(store.outgoing[0].url).toBe(`${upstreamUrl}/late`);
  });

  it('keeps outgoing calls of concurrent requests separate', async () => {
    const server = app.getHttpServer();
    await Promise.all([
      request(server).get('/orders/slow?delay=60&tag=a').expect(200),
      request(server).get('/orders/slow?delay=10&tag=b').expect(200),
      request(server).get('/orders/slow?delay=30&tag=c').expect(200),
    ]);

    await waitFor(() => store.incoming.length === 3 && store.outgoing.length === 3);
    for (const incoming of store.incoming) {
      const tag = (incoming.query as { tag: string }).tag;
      const linked = store.outgoing.filter((o) => o.incomingId === incoming.id);
      expect(linked).toHaveLength(1);
      expect(linked[0].url).toContain(`tag=${tag}`);
    }
  });

  it('saves outgoing calls from untracked routes with null incoming id', async () => {
    await request(app.getHttpServer()).get('/orders/untracked').expect(200);

    await waitFor(() => store.outgoing.length === 1);
    expect(store.incoming).toHaveLength(0);
    expect(store.outgoing[0]).toMatchObject({ incomingId: null, url: `${upstreamUrl}/background` });
  });

  it('does not track undecorated routes by default', async () => {
    await request(app.getHttpServer()).get('/all/a').expect(200);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(store.incoming).toHaveLength(0);
  });
});

describe('RequestTracker options (e2e)', () => {
  it('tracks every route with trackAllRoutes and honours SkipRequestTracking', async () => {
    const store = new InMemoryRequestStore();
    const app = await createApp({ store, trackAllRoutes: true });

    await request(app.getHttpServer()).get('/all/a').expect(200);
    await request(app.getHttpServer()).get('/all/health').expect(200);
    await request(app.getHttpServer()).post('/all/invalid').expect(400);

    await waitFor(() => store.incoming.length === 2);
    expect(store.incoming.map((r) => [r.handler, r.statusCode])).toEqual([
      ['EverythingController.a', 200],
      ['EverythingController.invalid', 400],
    ]);
    await app.close();
  });

  it('ignores untracked outgoing calls when configured', async () => {
    const store = new InMemoryRequestStore();
    const app = await createApp({ store, untrackedOutgoing: 'ignore' });

    await request(app.getHttpServer()).get('/orders/untracked').expect(200);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(store.outgoing).toHaveLength(0);
    await app.close();
  });

  it('never fails the request when the store throws and reports through onError', async () => {
    const onError = vi.fn();
    const failing: RequestStore = {
      saveIncoming: vi.fn().mockRejectedValue(new Error('db down')),
      saveOutgoing: vi.fn().mockRejectedValue(new Error('db down')),
    };
    const app = await createApp({ store: failing, onError });

    await request(app.getHttpServer())
      .post('/orders')
      .send({ productIds: [1] })
      .expect(201);

    await waitFor(() => onError.mock.calls.length === 2);
    expect(onError.mock.calls.map(([, ctx]) => ctx.stage)).toEqual(['saveIncoming', 'saveOutgoing']);
    // Outgoing calls are still attempted, unlinked, when the incoming save fails.
    expect(failing.saveOutgoing).toHaveBeenCalledWith(expect.any(Array), null);
    await app.close();
  });

  it('uses custom getUserId and redactKeys', async () => {
    const store = new InMemoryRequestStore();
    const app = await createApp({
      store,
      getUserId: (req) => `u-${req.headers['x-user-id']}`,
      redactKeys: ['productIds'],
    });

    await request(app.getHttpServer())
      .post('/orders')
      .set('x-user-id', '3')
      .send({ productIds: [1], password: 'p' });

    await waitFor(() => store.incoming.length === 1);
    expect(store.incoming[0].userId).toBe('u-3');
    expect(store.incoming[0].requestBody).toEqual({ productIds: '[REDACTED]', password: 'p' });
    await app.close();
  });

  it('supports forRootAsync', async () => {
    const store = new InMemoryRequestStore();

    @Module({ providers: [{ provide: 'STORE', useValue: store }], exports: ['STORE'] })
    class StoreModule {}

    @Controller()
    class PingController {
      @Get('ping')
      @TrackRequest()
      ping() {
        return 'pong';
      }
    }

    const moduleRef = await Test.createTestingModule({
      imports: [
        RequestTrackerModule.forRootAsync({
          imports: [StoreModule],
          inject: ['STORE'],
          useFactory: (injected: RequestStore) => ({ store: injected }),
        }),
      ],
      controllers: [PingController],
    }).compile();
    const app = moduleRef.createNestApplication({ logger: false });
    await app.init();

    await request(app.getHttpServer()).get('/ping').expect(200);
    await waitFor(() => store.incoming.length === 1);
    expect(store.incoming[0].responseBody).toBe('pong');
    await app.close();
  });
});
