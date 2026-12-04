import { buildRedactSet, sanitize, SanitizeOptions } from './sanitize.js';

const options = (overrides: Partial<SanitizeOptions> = {}): SanitizeOptions => ({
  redactKeys: buildRedactSet(['password', 'apiKey']),
  redactValue: '[REDACTED]',
  maxBodyLength: 100_000,
  ...overrides,
});

describe('sanitize', () => {
  it('redacts keys case-insensitively at any depth', () => {
    const input = { user: { name: 'a', Password: 'p' }, list: [{ APIKEY: 'k', keep: 1 }] };
    expect(sanitize(input, options())).toEqual({
      user: { name: 'a', Password: '[REDACTED]' },
      list: [{ APIKEY: '[REDACTED]', keep: 1 }],
    });
  });

  it('does not mutate the input', () => {
    const input = { password: 'p' };
    sanitize(input, options());
    expect(input.password).toBe('p');
  });

  it('replaces circular references but keeps shared references', () => {
    const shared = { v: 1 };
    const input: Record<string, unknown> = { a: shared, b: shared };
    input.self = input;
    expect(sanitize(input, options())).toEqual({ a: { v: 1 }, b: { v: 1 }, self: '[Circular]' });
  });

  it('converts non-JSON values', () => {
    const result = sanitize(
      {
        nan: NaN,
        big: BigInt(10),
        date: new Date('2026-01-01T00:00:00Z'),
        fn: () => 1,
        err: new TypeError('boom'),
        buf: Buffer.from('abc'),
        arr: [undefined, () => 1],
      },
      options(),
    );
    expect(result).toEqual({
      nan: null,
      big: '10',
      date: '2026-01-01T00:00:00.000Z',
      err: { name: 'TypeError', message: 'boom' },
      buf: '[Buffer 3 bytes]',
      arr: [null, null],
    });
  });

  it('truncates oversized payloads', () => {
    const result = sanitize({ data: 'x'.repeat(5000) }, options({ maxBodyLength: 100 })) as Record<string, unknown>;
    expect(result.truncated).toBe(true);
    expect(result.originalLength).toBeGreaterThan(5000);
    expect((result.preview as string).length).toBe(1000);
  });

  it('normalizes undefined to null', () => {
    expect(sanitize(undefined, options())).toBeNull();
  });
});
