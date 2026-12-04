import { HttpService } from '@nestjs/axios';
import { Injectable, OnModuleInit } from '@nestjs/common';
import { RequestTracker } from 'nestjs-request-tracker';
import { firstValueFrom } from 'rxjs';

export interface Charge {
  chargeId: string;
  amount: number;
  status: string;
}

/** Typical HTTP client. One `trackAxios` call makes every request it sends an outgoing record. */
@Injectable()
export class PaymentsClient implements OnModuleInit {
  constructor(
    private readonly http: HttpService,
    private readonly tracker: RequestTracker,
  ) {}

  onModuleInit(): void {
    this.tracker.trackAxios(this.http.axiosRef, { target: 'payments' });
  }

  async charge(amount: number, reference: string): Promise<Charge> {
    // `cardToken` matches the default redaction list ("token" is redacted, "cardToken" is not),
    // so the example adds it to `redactKeys` in AppModule.
    const { data } = await firstValueFrom(
      this.http.post<Charge>('/charges', { amount, reference, cardToken: 'tok_visa_4242' }),
    );
    return data;
  }

  async refund(chargeId: string): Promise<void> {
    await firstValueFrom(this.http.post(`/charges/${chargeId}/refund`));
  }
}
