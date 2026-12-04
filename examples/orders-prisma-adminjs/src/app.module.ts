import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { DEFAULT_REDACT_KEYS, RequestTrackerModule } from 'nestjs-request-tracker';
import { PrismaRequestStore } from 'nestjs-request-tracker/prisma';
import { AdminModule } from './admin/admin.module.js';
import { DemoUserGuard } from './auth/demo-user.guard.js';
import { CustomersController } from './customers/customers.controller.js';
import { FakePaymentsController } from './fake-payments/fake-payments.controller.js';
import { OrdersModule } from './orders/orders.module.js';
import { PrismaModule } from './prisma/prisma.module.js';
import { PrismaService } from './prisma/prisma.service.js';
import type { TrackedRelation } from './tracking.js';

@Module({
  imports: [
    PrismaModule,
    RequestTrackerModule.forRootAsync<TrackedRelation>({
      inject: [PrismaService],
      useFactory: (prisma: PrismaService) => ({
        store: new PrismaRequestStore<TrackedRelation>({
          client: prisma,
          relations: {
            // `model` drops IDs that don't exist instead of failing the insert.
            orders: { field: 'orders', model: 'order' },
            customers: { field: 'customers', model: 'customer' },
          },
        }),
        redactKeys: [...DEFAULT_REDACT_KEYS, 'cardToken'],
      }),
    }),
    OrdersModule,
    AdminModule,
  ],
  controllers: [CustomersController, FakePaymentsController],
  providers: [{ provide: APP_GUARD, useClass: DemoUserGuard }],
})
export class AppModule {}
