import { extractFallback, extractFromResponse, RelationMapping, toRecordId } from './relations.js';

interface OrderResponse {
  id: number;
  customer: { id: string };
  items: { productId: number; tags: string[] }[];
  note?: string | null;
}

describe('extractFromResponse', () => {
  const mapping: RelationMapping<OrderResponse, 'orders' | 'customers' | 'products'> = {
    id: 'orders',
    customer: { id: 'customers' },
    items: { productId: 'products' },
  };

  it('collects IDs from nested objects and arrays', () => {
    const response: OrderResponse = {
      id: 1,
      customer: { id: '42' },
      items: [
        { productId: 7, tags: [] },
        { productId: 8, tags: [] },
        { productId: 7, tags: [] },
      ],
    };
    expect(extractFromResponse(response, mapping)).toEqual({ orders: [1], customers: [42], products: [7, 8] });
  });

  it('handles top-level arrays', () => {
    const response = [{ id: 1 }, { id: 2 }];
    expect(extractFromResponse(response, { id: 'orders' })).toEqual({ orders: [1, 2] });
  });

  it('collects primitive arrays and keeps non-numeric IDs as strings', () => {
    expect(extractFromResponse({ ids: ['a-1', '2'] }, { ids: 'things' })).toEqual({ things: ['a-1', 2] });
  });

  it('ignores missing or non-object values', () => {
    expect(extractFromResponse(null, mapping)).toEqual({});
    expect(extractFromResponse('text', mapping)).toEqual({});
    expect(extractFromResponse({ customer: null }, mapping)).toEqual({});
  });
});

describe('extractFallback', () => {
  it('prefers route param, then body key, then URL', () => {
    const req = { params: { id: '5' }, body: { orderId: 6 }, originalUrl: '/orders/7/items' };
    expect(extractFallback({ relation: 'orders', param: 'id', bodyKey: 'orderId', fromUrl: true }, req)).toEqual({
      orders: [5],
    });
    expect(extractFallback({ relation: 'orders', bodyKey: 'orderId', fromUrl: true }, req)).toEqual({ orders: [6] });
    expect(extractFallback({ relation: 'orders', fromUrl: true }, req)).toEqual({ orders: [7] });
  });

  it('ignores query string when reading URL', () => {
    expect(extractFallback({ relation: 'orders', fromUrl: true }, { originalUrl: '/orders?page=2' })).toEqual({});
  });

  it('returns empty when nothing matches', () => {
    expect(extractFallback({ relation: 'orders', param: 'id' }, { params: {} })).toEqual({});
  });
});

describe('toRecordId', () => {
  it.each([
    [1, 1],
    ['12', 12],
    [' 12 ', 12],
    ['abc', 'abc'],
    ['9007199254740993', '9007199254740993'],
    ['', null],
    [NaN, null],
    [null, null],
    [{}, null],
  ])('%p -> %p', (input, expected) => {
    expect(toRecordId(input)).toEqual(expected);
  });
});
