# Changelog

## 0.1.0

- Initial release: incoming request tracking, axios outgoing call tracking via AsyncLocalStorage, type-checked relation mapping, redaction, `InMemoryRequestStore` and `PrismaRequestStore`.
- NestJS 10, 11 and 12; dual ESM/CommonJS build; Node 20+.
- Prisma models shipped in `schema/request-tracker.prisma`.
- Example app with Prisma and AdminJS in `examples/orders-prisma-adminjs`.
