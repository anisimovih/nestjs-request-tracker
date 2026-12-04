# Example: orders API with Prisma and AdminJS

A small NestJS 12 (ESM) app that shows `nestjs-request-tracker` end to end:

- **Decorated controllers**: relation mapping from response bodies, fallbacks for failures, class-level tracking and opt-outs ([orders.controller.ts](src/orders/orders.controller.ts), [customers.controller.ts](src/customers/customers.controller.ts)).
- **Outgoing calls**: an `@nestjs/axios` client tracked with one `trackAxios` call ([payments.client.ts](src/payments/payments.client.ts)), talking to a local fake payments API so everything runs offline.
- **Prisma storage**: `PrismaRequestStore` with relation existence checks ([app.module.ts](src/app.module.ts), [schema.prisma](prisma/schema.prisma)).
- **AdminJS UI**: read-only request lists, pretty JSON bodies, incoming → outgoing navigation and a **Requests** tab on Order and Customer records ([admin/](src/admin)). `request-tracker.resources.ts` and `components/` are self-contained, so you can copy them into your app.

## Run

From the repository root, build the package first (the example installs it as a packed copy):

```bash
npm ci && npm run build
cd examples/orders-prisma-adminjs
npm ci
cp .env.example .env
npm run setup   # creates SQLite dev.db and seeds two customers
npm run dev
```

Send the calls in [requests.http](requests.http) (or the curl equivalents below), then open http://localhost:3000/admin.

```bash
curl -X POST localhost:3000/orders -H 'content-type: application/json' -H 'x-user-id: 42' -d '{"customerId":1,"total":250}'
curl -X POST localhost:3000/orders -H 'content-type: application/json' -d '{"customerId":2,"total":5000}'
curl localhost:3000/orders/999
```

After rebuilding the package, reinstall it here with `npm i ../..` (it's a copy, not a symlink).

## Test

```bash
npm test
```

The tests boot the full app against a fresh temporary SQLite database and also verify that the tracker models match the schema shipped in the package.

## Notes

- **Prisma 6**: `@adminjs/prisma` supports Prisma 5–6 only. `PrismaRequestStore` itself has no Prisma version dependency.
- **No admin authentication**: fine for a local demo. Use `createAdminAsync({ auth, sessionOptions })` in a real app.
- **AdminJS custom components** are bundled from `src/admin/components` at startup, so the folder must exist next to `dist` at runtime.
- **Vitest uses SWC** ([vitest.config.ts](vitest.config.ts)): esbuild doesn't emit decorator metadata, which Nest needs for constructor injection by type.
- **Testing with AdminJS**: boot with `NestFactory.create()`. Under `Test.createTestingModule()`, `@adminjs/nestjs` doesn't see the HTTP adapter and silently skips mounting `/admin`.
- `npm audit` reports advisories in AdminJS's dependency tree. They don't affect the package itself.
