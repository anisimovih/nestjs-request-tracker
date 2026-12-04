export interface CreateOrderDto {
  customerId: number;
  total: number;
}

/** Response shape. The `@TrackRequest()` relation mapping is type-checked against it. */
export interface OrderResponse {
  id: number;
  status: string;
  total: number;
  customer: { id: number; name: string };
  payment: { chargeId: string } | null;
}
