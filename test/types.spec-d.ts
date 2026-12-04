// Compile-time checks only; verified by `npm run typecheck`.
import { createRequestTracking, RelationMapping } from '../src/index.js';

interface Order {
  id: number;
  customer: { id: string; name: string } | null;
  items: { productId: number }[];
  tagIds: number[];
}

type R = 'orders' | 'customers' | 'products' | 'tags';

export const valid: RelationMapping<Order, R> = {
  id: 'orders',
  customer: { id: 'customers' },
  items: { productId: 'products' },
  tagIds: 'tags',
};

export const arrayResponse: RelationMapping<Order[], R> = { id: 'orders' };

// @ts-expect-error unknown relation name
export const badRelation: RelationMapping<Order, R> = { id: 'invoices' };

// @ts-expect-error unknown response field
export const badField: RelationMapping<Order, R> = { total: 'orders' };

// @ts-expect-error object field must be mapped by its nested fields
export const objectAsLeaf: RelationMapping<Order, R> = { customer: 'customers' };

const { TrackRequest } = createRequestTracking<R>();

export class Controller {
  @TrackRequest<Order>({ relations: { id: 'orders' }, fallback: { relation: 'orders', param: 'id' } })
  ok() {}

  // @ts-expect-error fallback relation must be a known name
  @TrackRequest<Order>({ fallback: { relation: 'nope' } })
  bad() {}
}
