// S35 R5, ADR-0009: the one secret scrub (the session cookie, PoB2's borrowed token) before any text is stored or answered.

const REDACTED = '<redacted>';

// A shorter value is no real secret (a POESESSID is 32 hex characters) and would be replaced in every body it occurs in.
const MIN_SECRET_LENGTH = 8;

// The secret as GGG may echo it: verbatim, inside a JSON string, URL-encoded.
const echoesOf = (secret: string): readonly string[] => [
  secret,
  JSON.stringify(secret).slice(1, -1),
  encodeURIComponent(secret),
];

/** `text` with every echo of every secret replaced by `<redacted>`; text holding none is returned unchanged. */
export const scrub = (text: string, secrets: readonly string[]): string => {
  const echoes = [
    ...new Set(secrets.filter((s) => s.length >= MIN_SECRET_LENGTH).flatMap(echoesOf)),
  ].sort((a, b) => b.length - a.length);
  return echoes.reduce((t, echo) => t.split(echo).join(REDACTED), text);
};

/** `bytes` scrubbed byte-wise (latin1 keeps every byte; the secrets are ASCII); bytes holding none are returned as is. */
export const scrubBytes = (bytes: Uint8Array, secrets: readonly string[]): Uint8Array => {
  const text = Buffer.from(bytes).toString('latin1');
  const clean = scrub(text, secrets);
  return clean === text ? bytes : new Uint8Array(Buffer.from(clean, 'latin1'));
};
