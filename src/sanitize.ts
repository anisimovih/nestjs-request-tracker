export interface SanitizeOptions {
  redactKeys: ReadonlySet<string>;
  redactValue: unknown;
  maxBodyLength: number;
}

const MAX_DEPTH = 20;

export function buildRedactSet(keys: readonly string[]): ReadonlySet<string> {
  return new Set(keys.map((key) => key.toLowerCase()));
}

/**
 * Produces a JSON-safe deep copy with sensitive keys redacted, circular references and
 * non-serializable values replaced, and oversized payloads truncated.
 */
export function sanitize(value: unknown, options: SanitizeOptions): unknown {
  const copy = toJsonSafe(value, options, new WeakSet(), 0);
  if (copy === undefined || options.maxBodyLength <= 0) return copy ?? null;

  const serialized = JSON.stringify(copy);
  if (serialized !== undefined && serialized.length > options.maxBodyLength) {
    return { truncated: true, originalLength: serialized.length, preview: serialized.slice(0, 1000) };
  }
  return copy;
}

function toJsonSafe(value: unknown, options: SanitizeOptions, seen: WeakSet<object>, depth: number): unknown {
  if (value === null || value === undefined) return value;

  switch (typeof value) {
    case 'string':
    case 'boolean':
      return value;
    case 'number':
      return Number.isFinite(value) ? value : null;
    case 'bigint':
      return value.toString();
    case 'function':
    case 'symbol':
      return undefined;
  }

  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString();
  if (Buffer.isBuffer(value)) return `[Buffer ${value.length} bytes]`;
  if (value instanceof Error) return { name: value.name, message: value.message };

  const obj = value as object;
  if (seen.has(obj)) return '[Circular]';
  if (depth >= MAX_DEPTH) return '[MaxDepth]';
  seen.add(obj);

  try {
    if (Array.isArray(obj)) {
      return obj.map((item) => {
        const safe = toJsonSafe(item, options, seen, depth + 1);
        return safe === undefined ? null : safe;
      });
    }

    const toJSON = (obj as { toJSON?: unknown }).toJSON;
    if (typeof toJSON === 'function') {
      return toJsonSafe(toJSON.call(obj), options, seen, depth + 1);
    }

    const result: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(obj)) {
      if (options.redactKeys.has(key.toLowerCase())) {
        result[key] = options.redactValue;
        continue;
      }
      const safe = toJsonSafe(item, options, seen, depth + 1);
      if (safe !== undefined) result[key] = safe;
    }
    return result;
  } finally {
    seen.delete(obj);
  }
}
