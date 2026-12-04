import { Body, Controller, HttpCode, HttpException, Param, Post } from '@nestjs/common';

/**
 * Pretends to be a third-party payments API so the example runs offline.
 * Routes without `@TrackRequest()` are not tracked, so these calls only appear as outgoing requests.
 * Amounts above 1000 are declined to demonstrate failed outgoing calls.
 */
@Controller('fake-payments')
export class FakePaymentsController {
  private nextId = 1;

  @Post('charges')
  charge(@Body() body: { amount: number; reference: string; cardToken: string }) {
    if (body.amount > 1000) {
      throw new HttpException({ code: 'card_declined', message: 'Insufficient funds' }, 402);
    }
    return { chargeId: `ch_${this.nextId++}`, amount: body.amount, status: 'succeeded' };
  }

  @Post('charges/:chargeId/refund')
  @HttpCode(200)
  refund(@Param('chargeId') chargeId: string) {
    return { chargeId, status: 'refunded' };
  }
}
