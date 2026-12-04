# nestjs-request-tracker

Persist incoming NestJS HTTP requests together with the outgoing HTTP calls they trigger, linked to each other and to your domain entities.

- **Incoming requests**: method, URL, handler, bodies, status, failure reason, user, duration.
- **Outgoing calls**: any axios instance (including `@nestjs/axios` `HttpService`), linked to the incoming request that caused them via `AsyncLocalStorage`. No request-scoped providers.
- **Entity relations**: extract IDs from responses with a type-checked mapping (`{ order: { id: 'orders' } }`), with a fallback to route params, body keys or the URL for failed requests.
- **Pluggable storage**: implement a two-method `RequestStore`, or use the bundled Prisma adapter (`nestjs-request-tracker/prisma`). No runtime dependency on Prisma.
- **Safe by default**: sensitive keys redacted at any depth, oversized payloads truncated, circular structures handled. Storage failures never break the request.

Supports NestJS 10, 11 and 12 on Node 20+. Ships both ESM and CommonJS builds, and doesn't rely on emitted decorator metadata, so it also works under esbuild-based tooling (Vitest, tsx). Tested with the Express adapter.

**Full example:** [examples/orders-prisma-adminjs](examples/orders-prisma-adminjs) shows decorated controllers, a tracked HTTP client, the Prisma store and an AdminJS UI for browsing requests.

## When to use it

This is an **audit trail for high-value requests**, not a general-purpose logger or APM tool. Every tracked request stores full (redacted) bodies in your primary database, so it costs real write capacity and storage.

**A good fit when** each request matters on its own:

- Requests are relatively rare but expensive: orders, payments, bookings, provisioning, partner integrations.
- Every failure should be investigable: _what did the client send, what did we call downstream, what came back?_
- Support or ops need to find requests by business entity ("show everything that touched order 42"), not only by time or trace ID.

**Not a good fit** for high-throughput or latency-critical services, or for routes where individual requests aren't worth keeping (health checks, polling, static lookups). For those, use structured logging, metrics and tracing (e.g. OpenTelemetry) instead. You can still use both: track only the few routes that matter with `@TrackRequest()`.

What one tracked request costs:

- One insert for the incoming request, plus one existence query per relation configured with `model` in the Prisma adapter.
- One batched insert for its outgoing calls, if any.
- Redacting and serializing bodies (capped by `maxBodyLength`).

Writes happen after the response, so request latency is barely affected. Database load and table growth, however, scale with traffic. There is no built-in retention, so schedule your own cleanup (e.g. delete records older than 90 days).

## Install

```bash
npm i nestjs-request-tracker
```

## Quick start

```ts
import { Module } from '@nestjs/common';
import { RequestTrackerModule } from 'nestjs-request-tracker';
import { PrismaRequestStore } from 'nestjs-request-tracker/prisma';
import { PrismaModule, PrismaService } from './prisma';

@Module({
  imports: [
    RequestTrackerModule.forRootAsync({
      imports: [PrismaModule],
      inject: [PrismaService],
      useFactory: (prisma: PrismaService) => ({
        store: new PrismaRequestStore({ client: prisma }),
      }),
    }),
  ],
})
export class AppModule {}
```

Track a route:

```ts
import { TrackRequest } from 'nestjs-request-tracker';

@Controller('orders')
export class OrdersController {
  @Post()
  @TrackRequest()
  create(@Body() dto: CreateOrderDto) {
    return this.orders.create(dto);
  }
}
```

`@TrackRequest()` works on a controller class or a single handler (handler options win). To track every route, set `trackAllRoutes: true` and opt out with `@SkipRequestTracking()`.

## Linking requests to entities

Declare your relation names once to get compile-time checks everywhere:

```ts
// tracking.ts
import { createRequestTracking } from 'nestjs-request-tracker';

export const { TrackRequest, SkipRequestTracking } = createRequestTracking<'orders' | 'customers' | 'products'>();
```

```ts
@Post()
@TrackRequest<OrderResponseDto>({
  // Where the IDs live in a successful response. Arrays are traversed automatically.
  relations: { id: 'orders', customer: { id: 'customers' }, items: { productId: 'products' } },
})
create(@Body() dto: CreateOrderDto): Promise<OrderResponseDto> { ... }

@Patch(':id')
@TrackRequest<OrderResponseDto>({
  relations: { id: 'orders' },
  // Used when the response yields no IDs, e.g. when the request failed.
  fallback: { relation: 'orders', param: 'id' }, // also: bodyKey: 'orderId', fromUrl: true
})
update(@Param('id') id: string, @Body() dto: UpdateOrderDto) { ... }
```

A typo in a field or relation name is a compile error.

## Tracking outgoing calls

Attach tracking to any axios instance once. Calls made while handling a tracked request are buffered and saved after the incoming request, with its ID:

```ts
import { HttpService } from '@nestjs/axios';
import { RequestTracker } from 'nestjs-request-tracker';

@Injectable()
export class PaymentsClient implements OnModuleInit {
  constructor(
    private readonly http: HttpService,
    private readonly tracker: RequestTracker,
  ) {}

  onModuleInit() {
    this.tracker.trackAxios(this.http.axiosRef, { target: 'payments' });
  }
}
```

Behavior worth knowing:

- Calls that finish **after** the response was sent (fire-and-forget) are still linked to the incoming request.
- Calls made **outside** a tracked request (cron jobs, queue consumers, untracked routes) are saved with `incomingId = null`. Set `untrackedOutgoing: 'ignore'` to drop them.
- For non-axios clients, call `tracker.recordOutgoing({ target, method, url, statusCode, startedAt, durationMs, ... })`.

## Options

| Option              | Default               | Description                                                                  |
| ------------------- | --------------------- | ---------------------------------------------------------------------------- |
| `store`             | required              | `RequestStore` implementation.                                               |
| `trackAllRoutes`    | `false`               | Track routes without `@TrackRequest()`.                                      |
| `getUserId`         | `req => req.user?.id` | Resolves the acting user. Runs after guards.                                 |
| `redactKeys`        | `DEFAULT_REDACT_KEYS` | Keys redacted case-insensitively at any depth in bodies, queries and params. |
| `redactValue`       | `'[REDACTED]'`        | Replacement for redacted values.                                             |
| `maxBodyLength`     | `100_000`             | Serialized bodies above this length are replaced by a truncation marker.     |
| `untrackedOutgoing` | `'save'`              | `'save'` or `'ignore'` outgoing calls made outside a tracked request.        |
| `onError`           | logs via `logger`     | `(error, { stage, record }) => void` for storage and extraction failures.    |
| `logger`            | Nest `Logger`         | Any `LoggerService`.                                                         |

`DEFAULT_REDACT_KEYS`: `password`, `passwd`, `secret`, `token`, `accessToken`, `refreshToken`, `authorization`, `apiKey`, `api_key`, `cookie`. Request and response headers are never stored.

## Prisma adapter

```ts
new PrismaRequestStore<'orders' | 'customers'>({
  client: prisma,
  incomingModel: 'incomingRequest', // default
  outgoingModel: 'outgoingRequest', // default
  relations: {
    // `model` enables an existence check, so unknown IDs are dropped instead of failing the insert.
    orders: { field: 'orders', model: 'order' },
    customers: 'customers', // connect without checking
  },
  incomingFields: { requestBody: 'request', handler: false }, // rename or skip columns
});
```

The package ships the models in [`schema/request-tracker.prisma`](schema/request-tracker.prisma) (`node_modules/nestjs-request-tracker/schema/`). Copy that file into your Prisma schema folder, or paste it into `schema.prisma`, then add one many-to-many field per tracked relation. It looks like this (`Json` columns may be `String` on providers without JSON support if you use `mapIncoming`/`mapOutgoing`):

```prisma
model IncomingRequest {
  id           Int      @id @default(autoincrement())
  method       String
  url          String
  handler      String
  requestBody  Json?
  query        Json?
  params       Json?
  responseBody Json?
  statusCode   Int
  reason       String?
  userId       Int?
  startedAt    DateTime
  durationMs   Int
  metadata     Json?
  createdAt    DateTime @default(now())

  outgoingRequests OutgoingRequest[]
  orders           Order[] // one implicit many-to-many per relation you track
}

model OutgoingRequest {
  id                Int      @id @default(autoincrement())
  target            String
  method            String
  url               String
  requestBody       Json?
  responseBody      Json?
  statusCode        Int?
  reason            String?
  userId            Int?
  startedAt         DateTime
  durationMs        Int
  createdAt         DateTime @default(now())

  incomingRequest   IncomingRequest? @relation(fields: [incomingRequestId], references: [id])
  incomingRequestId Int?
}
```

`null` values are omitted from insert payloads, so optional `Json?` columns become database `NULL` without `Prisma.JsonNull`. For full control, pass `mapIncoming(record)` and `mapOutgoing(record, incomingId)`.

## Custom store

```ts
import { RequestStore, IncomingRequestRecord, OutgoingRequestRecord, RecordId } from 'nestjs-request-tracker';

export class MyStore implements RequestStore {
  async saveIncoming(record: IncomingRequestRecord): Promise<RecordId> {
    const { id } = await db.insert('incoming_requests', record);
    return id;
  }

  async saveOutgoing(records: OutgoingRequestRecord[], incomingId: RecordId | null): Promise<void> {
    await db.insertMany(
      'outgoing_requests',
      records.map((r) => ({ ...r, incomingId })),
    );
  }
}
```

`InMemoryRequestStore` is included for tests.

## Limitations

- The status code and body are what the route handler produced. Changes made later by exception filters are not visible.
- Handlers that write to the response directly (`@Res()` without `passthrough`) are recorded with an empty response body.
- For streaming responses (e.g. SSE), only the last emitted value is stored.
- Records are persisted asynchronously after the response. Process termination right after a response can lose the last records.

## License

MIT
