import { HttpModule } from '@nestjs/axios';
import { Module } from '@nestjs/common';
import { PaymentsClient } from './payments.client.js';

@Module({
  imports: [
    HttpModule.register({
      baseURL: process.env.PAYMENTS_URL ?? `http://127.0.0.1:${process.env.PORT ?? 3000}/fake-payments`,
      timeout: 5000,
    }),
  ],
  providers: [PaymentsClient],
  exports: [PaymentsClient],
})
export class PaymentsModule {}
