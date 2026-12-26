// Value encoding (S11 R5): an old column value as the adapter hands it, int8 and numeric as strings, json and jsonb as their server text, into the line's JSON value.

/** A JSON value of an encoded row, the same shape as the store's `JsonValue`. */
export type JsonValue =
  string | number | boolean | null | readonly JsonValue[] | { readonly [key: string]: JsonValue };

export type Encoded = { readonly value: JsonValue; readonly bigString: boolean };

const INTEGERS: readonly string[] = ['int8', 'int4', 'int2'] as const;
const FLOATS: readonly string[] = ['float8', 'float4'] as const;
const TEXTS: readonly string[] = ['numeric', 'text', 'varchar', 'json', 'jsonb'] as const;
const SAFE = 9_007_199_254_740_991n;

class EncodeError extends Error {}

const refuse = (type: string, raw: unknown): never => {
  throw new EncodeError(`cannot encode ${typeof raw} as ${type}`);
};

const integer = (type: string, raw: unknown): Encoded => {
  if (typeof raw !== 'number' && typeof raw !== 'string' && typeof raw !== 'bigint') {
    return refuse(type, raw);
  }
  if (typeof raw === 'number') {
    return Number.isSafeInteger(raw) ? { value: raw, bigString: false } : refuse(type, raw);
  }
  const big = BigInt(raw);
  const magnitude = big < 0n ? -big : big;
  return magnitude > SAFE
    ? { value: big.toString(), bigString: true }
    : { value: Number(big), bigString: false };
};

const float = (type: string, raw: unknown): Encoded => {
  const value = typeof raw === 'string' ? Number(raw) : raw;
  if (typeof value !== 'number') {
    return refuse(type, raw);
  }
  if (Number.isNaN(value)) {
    return { value: 'NaN', bigString: false };
  }
  if (!Number.isFinite(value)) {
    return { value: value > 0 ? 'Infinity' : '-Infinity', bigString: false };
  }
  return { value, bigString: false };
};

const bool = (type: string, raw: unknown): Encoded => {
  if (typeof raw === 'boolean') {
    return { value: raw, bigString: false };
  }
  return raw === 't' || raw === 'f' ? { value: raw === 't', bigString: false } : refuse(type, raw);
};

const isPngRef = (raw: unknown): raw is { readonly sha256: string; readonly bytes: number } =>
  typeof raw === 'object' &&
  raw !== null &&
  'sha256' in raw &&
  'bytes' in raw &&
  typeof raw.sha256 === 'string' &&
  typeof raw.bytes === 'number';

const scalar = (type: string, raw: unknown): Encoded => {
  if (raw === null || raw === undefined) {
    return { value: null, bigString: false };
  }
  if (INTEGERS.includes(type)) {
    return integer(type, raw);
  }
  if (FLOATS.includes(type)) {
    return float(type, raw);
  }
  if (type === 'bool') {
    return bool(type, raw);
  }
  if (TEXTS.includes(type)) {
    return typeof raw === 'string' ? { value: raw, bigString: false } : refuse(type, raw);
  }
  // R9: the page read selects the image's sha256 and length in place of its bytes.
  if (type === 'bytea' && isPngRef(raw)) {
    return { value: { sha256: raw.sha256, bytes: raw.bytes }, bigString: false };
  }
  return refuse(type, raw);
};

/** R5: one column value. An array type (`_<element>`, one dimension) encodes element by element; `bigString` is true when any element became a decimal string. */
export const encodeValue = (type: string, dims: number, raw: unknown): Encoded => {
  if (!type.startsWith('_') && dims === 0) {
    return scalar(type, raw);
  }
  if (raw === null || raw === undefined) {
    return { value: null, bigString: false };
  }
  if (!Array.isArray(raw)) {
    return refuse(type, raw);
  }
  const element = type.startsWith('_') ? type.slice(1) : type;
  const encoded = raw.map((item: unknown) => scalar(element, item));
  return { value: encoded.map((e) => e.value), bigString: encoded.some((e) => e.bigString) };
};
