import type { RecordId, RelationIds } from './types.js';

type Primitive = string | number | boolean | bigint | symbol | null | undefined | Date;

/**
 * Describes where entity IDs live in a response body. Leaves name the relation the value belongs to.
 * Arrays are traversed transparently.
 *
 * @example
 * // response: { order: { id: 1, items: [{ productId: 7 }] } }
 * { order: { id: 'orders', items: { productId: 'products' } } }
 */
export type RelationMapping<T, R extends string = string> = T extends readonly (infer U)[]
  ? RelationMapping<U, R>
  : {
      [K in keyof T]?: NonNullable<T[K]> extends Primitive
        ? R
        : NonNullable<T[K]> extends readonly (infer U)[]
          ? NonNullable<U> extends Primitive
            ? R
            : RelationMapping<NonNullable<U>, R>
          : RelationMapping<NonNullable<T[K]>, R>;
    };

export interface RelationFallback<R extends string = string> {
  /** Relation the fallback ID belongs to. */
  relation: R;
  /** Route param holding the ID (e.g. `'id'` for `/orders/:id`). Checked first. */
  param?: string;
  /** Top-level request body key holding the ID. Checked second. */
  bodyKey?: string;
  /** Use the last numeric URL path segment. Checked last. Default: `false`. */
  fromUrl?: boolean;
}

/** Collects IDs from `value` according to `mapping`. Returns only relations with at least one ID. */
export function extractFromResponse(value: unknown, mapping: object): RelationIds {
  const result: Record<string, RecordId[]> = {};
  walk(value, mapping as Record<string, unknown>, result);
  for (const key of Object.keys(result)) {
    result[key] = [...new Set(result[key])];
  }
  return result;
}

function walk(value: unknown, mapping: Record<string, unknown>, result: Record<string, RecordId[]>): void {
  if (value === null || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    for (const item of value) walk(item, mapping, result);
    return;
  }

  for (const [field, rule] of Object.entries(mapping)) {
    const nested = (value as Record<string, unknown>)[field];
    if (typeof rule === 'string') {
      for (const id of collectIds(nested)) (result[rule] ??= []).push(id);
    } else if (rule && typeof rule === 'object') {
      walk(nested, rule as Record<string, unknown>, result);
    }
  }
}

function collectIds(value: unknown): RecordId[] {
  if (Array.isArray(value)) return value.flatMap(collectIds);
  const id = toRecordId(value);
  return id === null ? [] : [id];
}

export function toRecordId(value: unknown): RecordId | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'bigint') return value.toString();
  if (typeof value !== 'string' || value.trim() === '') return null;
  const asNumber = Number(value);
  return Number.isSafeInteger(asNumber) && /^-?\d+$/.test(value.trim()) ? asNumber : value;
}

export function extractFallback(
  fallback: RelationFallback,
  req: { params?: Record<string, unknown>; body?: unknown; originalUrl?: string; url?: string },
): RelationIds {
  const fromParam = fallback.param ? toRecordId(req.params?.[fallback.param]) : null;
  const fromBody =
    fallback.bodyKey && req.body && typeof req.body === 'object'
      ? toRecordId((req.body as Record<string, unknown>)[fallback.bodyKey])
      : null;
  const fromUrl = fallback.fromUrl ? lastNumericSegment(req.originalUrl ?? req.url ?? '') : null;

  const id = fromParam ?? fromBody ?? fromUrl;
  return id === null ? {} : { [fallback.relation]: [id] };
}

function lastNumericSegment(url: string): number | null {
  const segments = url.split('?')[0].split('/').filter(Boolean).reverse();
  for (const segment of segments) {
    if (/^\d+$/.test(segment)) return Number(segment);
  }
  return null;
}
