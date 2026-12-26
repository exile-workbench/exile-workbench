// S35 R3, R4 (D-S35-2, D-S35-5), S46 R1 (D2): Path of Building 2's own GGG login, read per call from its Settings.xml (`<Accounts
// lastToken lastRefreshToken tokenExpiry>`, vendor/pob2 src/Modules/Main.lua:593-595, :789) and never kept; the refresh token is read
// only for an expired pass (S46 renews it), and `withPob2Pass` rewrites those three values and no other byte (D-S46-1).
import { dirname, join } from 'node:path';

/** R4: at most this many bytes of Settings.xml are read; a longer file is unreadable. */
/** Settings.xml is read up to this size (S46 R7 skips a larger copy). */
export const MAX_SETTINGS_BYTES = 1_048_576;
/** The manifest is a few hundred bytes; more is not PoB2's. */
const MAX_MANIFEST_BYTES = 65_536;

/** D-S46-1: the three attributes of `<Accounts>` PoB2 keeps its pass in (vendor/pob2 src/Classes/PoEAPI.lua:77-82). */
const PASS_NAMES = ['lastToken', 'lastRefreshToken', 'tokenExpiry'] as const;

/** R3: the User-Agent's version when PoB2's manifest cannot say. */
const POB2_FALLBACK_VERSION = '2';

/** The two reads this file does, met by the daemon's fs adapter (`FsAdapter.kind`, `FsAdapter.readRange`). */
export type Pob2Files = {
  readonly kind: (path: string) => Promise<'file' | 'dir' | 'other' | 'absent'>;
  readonly readRange: (path: string, start: number, length: number) => Promise<Uint8Array>;
};

export type Pob2LoginFailure = 'no-path' | 'missing' | 'unreadable' | 'expired';

/** R4, R5: the texts the door answers with 503 (the old service's, `old: Workers/Pob2Login.cs:31-45`). */
export const POB2_LOGIN_TEXT: Readonly<Record<Pob2LoginFailure | 'refused', string>> = {
  'no-path': "PoB2's settings path is not set: set agent.pob2Settings to PoB2's Settings.xml",
  missing: 'PoB2 holds no GGG login: open Path of Building 2, Import tab, log in once',
  unreadable:
    "PoB2's GGG login could not be read: open Path of Building 2, Import tab, log in once",
  expired:
    "PoB2's GGG login expired: open Path of Building 2, Import tab, log out and log in again, then press Import",
  refused:
    "GGG refused PoB2's login (403): open Path of Building 2, Import tab, log out and log in again, then press Import",
} as const;

export type Pob2LoginRead =
  | { readonly ok: true; readonly token: string; readonly expiresAt: number }
  | { readonly ok: false; readonly failure: Exclude<Pob2LoginFailure, 'expired'> }
  /** S46 R1: an expired pass carries PoB2's refresh token, null when the file holds none. */
  | { readonly ok: false; readonly failure: 'expired'; readonly refreshToken: string | null };

type Bounded =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'absent' }
  | { readonly kind: 'unreadable' };

const UNREADABLE = { kind: 'unreadable' } as const satisfies Bounded;

/** At most `max` bytes as UTF-8 text, a longer file or a non-file unreadable; a read that fails or bytes that are no UTF-8 throw. */
const readBoundedOrThrow = async (
  files: Pob2Files,
  path: string,
  max: number,
): Promise<Bounded> => {
  const kind = await files.kind(path);
  if (kind !== 'file') {
    return kind === 'absent' ? { kind: 'absent' } : UNREADABLE;
  }
  const bytes = await files.readRange(path, 0, max + 1);
  // ignoreBOM keeps a BOM in the text, so the text encodes back to the file's bytes (S46 writes it back).
  return bytes.byteLength > max
    ? UNREADABLE
    : {
        kind: 'text',
        text: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes),
      };
};

/** The same; a read that fails is unreadable. */
const readBoundedText = async (files: Pob2Files, path: string, max: number): Promise<Bounded> => {
  try {
    return await readBoundedOrThrow(files, path, max);
  } catch {
    // The error text is not carried: it may quote the path or a line of the file.
    return UNREADABLE;
  }
};

const PREDEFINED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" } as const;

const isPredefined = (ref: string): ref is keyof typeof PREDEFINED =>
  Object.hasOwn(PREDEFINED, ref);

const REFERENCE = /&(#x[\da-fA-F]{1,6}|#\d{1,7}|[A-Za-z]{1,8});/g;

const decodeReference = (ref: string): string | null => {
  if (ref.startsWith('#')) {
    const code = ref.startsWith('#x') ? Number.parseInt(ref.slice(2), 16) : Number(ref.slice(1));
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : null;
  }
  return isPredefined(ref) ? PREDEFINED[ref] : null;
};

/** XML's five predefined escapes and character references; any other reference, or a bare `&`, = not readable (no entity is expanded). */
const unescape = (raw: string): string | null => {
  const refs = [...raw.matchAll(REFERENCE)].map((m) => m[1] ?? '');
  if (
    refs.some((ref) => decodeReference(ref) === null) ||
    raw.replace(REFERENCE, '').includes('&')
  ) {
    return null;
  }
  return raw.replace(REFERENCE, (_all, ref: string) => decodeReference(ref) ?? '');
};

type Tag =
  | { readonly kind: 'absent' }
  | { readonly kind: 'bad' }
  | { readonly kind: 'found'; readonly attributes: ReadonlyMap<string, string> };

const BAD = { kind: 'bad' } as const satisfies Tag;
const NAME = /^[A-Za-z_][\w.-]*/;
const isSpace = (ch: string | undefined): boolean =>
  ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r';

/** The start of the first `<element` tag (its name followed by a space, `/` or `>`), -1 when none. */
const tagStart = (xml: string, element: string): number => {
  const open = `<${element}`;
  let at = xml.indexOf(open);
  while (at >= 0) {
    const next = xml[at + open.length];
    if (isSpace(next) || next === '/' || next === '>') {
      return at + open.length;
    }
    at = xml.indexOf(open, at + 1);
  }
  return -1;
};

const skipSpaces = (body: string, from: number): number => {
  let i = from;
  while (isSpace(body[i])) {
    i += 1;
  }
  return i;
};

/** `at` is the index of the value's first character, `next` the index after its closing quote. */
type Pair = {
  readonly name: string;
  readonly raw: string;
  readonly at: number;
  readonly next: number;
};

/** One `name = "value"` (or single-quoted) from `from`, null when the text there is not one. */
const pairAt = (body: string, from: number): Pair | null => {
  const name = NAME.exec(body.slice(from))?.[0];
  if (name === undefined) {
    return null;
  }
  const eq = skipSpaces(body, from + name.length);
  if (body[eq] !== '=') {
    return null;
  }
  const open = skipSpaces(body, eq + 1);
  const quote = body[open];
  const close = quote === '"' || quote === "'" ? body.indexOf(quote, open + 1) : -1;
  return close < 0
    ? null
    : { name, raw: body.slice(open + 1, close), at: open + 1, next: close + 1 };
};

/** Reads the pairs one after the other; keeps only `wanted`, the others are skipped unread. */
const attributesIn = (body: string, wanted: readonly string[]): Tag => {
  const found = new Map<string, string>();
  for (let i = skipSpaces(body, 0); i < body.length;) {
    const pair = pairAt(body, i);
    if (pair === null) {
      return BAD;
    }
    const value = wanted.includes(pair.name) ? unescape(pair.raw) : '';
    if (value === null) {
      return BAD;
    }
    if (wanted.includes(pair.name)) {
      found.set(pair.name, value);
    }
    i = skipSpaces(body, pair.next);
  }
  return { kind: 'found', attributes: found };
};

/** The attribute text of the first `<element` tag and where it starts in `xml`; null when absent, undefined when unclosed. */
const tagBody = (
  xml: string,
  element: string,
): { readonly body: string; readonly start: number } | null | undefined => {
  const start = tagStart(xml, element);
  if (start < 0) {
    return null;
  }
  const end = xml.indexOf('>', start);
  if (end < 0) {
    return undefined;
  }
  const body = xml.slice(start, end);
  return { body: body.endsWith('/') ? body.slice(0, -1) : body, start };
};

const tagOf = (xml: string, element: string, wanted: readonly string[]): Tag => {
  const tag = tagBody(xml, element);
  if (tag === null) {
    return { kind: 'absent' };
  }
  return tag === undefined ? BAD : attributesIn(tag.body, wanted);
};

// A DTD may declare entities; no PoB2 file holds one, so any declaration is refused, never expanded.
const DECLARATION = /<!(?:DOCTYPE|ENTITY)/i;

const isPlainXml = (text: string): boolean =>
  text.trimStart().startsWith('<') && !DECLARATION.test(text);

const expiryOf = (raw: string | undefined): number =>
  raw !== undefined && /^\d{1,15}$/.test(raw) ? Number(raw) : Number.NaN;

/** R4: the token and its expiry (Unix seconds), compared with `nowSec`; read again on every call. */
export const readPob2Login = async (
  files: Pob2Files,
  path: string | null,
  nowSec: number,
): Promise<Pob2LoginRead> => {
  if (path === null) {
    return { ok: false, failure: 'no-path' };
  }
  const read = await readBoundedText(files, path, MAX_SETTINGS_BYTES);
  if (read.kind === 'absent') {
    return { ok: false, failure: 'missing' };
  }
  if (read.kind === 'unreadable' || !isPlainXml(read.text)) {
    return { ok: false, failure: 'unreadable' };
  }
  const tag = tagOf(read.text, 'Accounts', PASS_NAMES);
  if (tag.kind === 'bad') {
    return { ok: false, failure: 'unreadable' };
  }
  const token = tag.kind === 'found' ? (tag.attributes.get('lastToken') ?? '') : '';
  if (tag.kind === 'absent' || token === '') {
    return { ok: false, failure: 'missing' };
  }
  const expiresAt = expiryOf(tag.attributes.get('tokenExpiry'));
  const refresh = tag.attributes.get('lastRefreshToken') ?? '';
  return Number.isSafeInteger(expiresAt) && expiresAt > nowSec
    ? { ok: true, token, expiresAt }
    : { ok: false, failure: 'expired', refreshToken: refresh === '' ? null : refresh };
};

export type Pob2Pass = {
  readonly lastToken: string;
  readonly lastRefreshToken: string;
  readonly tokenExpiry: string;
};

/** Settings.xml's text as read for the login (at most 1 MiB, UTF-8, no declaration), null when it is not that. */
export const readPob2Text = async (files: Pob2Files, path: string): Promise<string | null> => {
  const read = await readBoundedText(files, path, MAX_SETTINGS_BYTES);
  return read.kind === 'text' && isPlainXml(read.text) ? read.text : null;
};

/** S46: the same, but a read that fails throws with its code, so the caller can read a held file again. */
export const readPob2TextOrThrow = async (
  files: Pob2Files,
  path: string,
): Promise<string | null> => {
  const read = await readBoundedOrThrow(files, path, MAX_SETTINGS_BYTES);
  return read.kind === 'text' && isPlainXml(read.text) ? read.text : null;
};

/** The three values as PoB2 reads them (unescaped), null when one is missing or the tag is not readable. */
export const readPob2Pass = (xml: string): Pob2Pass | null => {
  const tag = tagOf(xml, 'Accounts', PASS_NAMES);
  if (tag.kind !== 'found') {
    return null;
  }
  const [lastToken, lastRefreshToken, tokenExpiry] = PASS_NAMES.map((n) => tag.attributes.get(n));
  return lastToken === undefined || lastRefreshToken === undefined || tokenExpiry === undefined
    ? null
    : { lastToken, lastRefreshToken, tokenExpiry };
};

type Span = { readonly name: string; readonly from: number; readonly to: number };

/** Where each attribute value of `<Accounts>` stands in `xml`; null when the tag is absent or not readable. */
const spansOf = (xml: string): readonly Span[] | null => {
  const tag = tagBody(xml, 'Accounts');
  if (tag === null || tag === undefined) {
    return null;
  }
  const spans: Span[] = [];
  for (let i = skipSpaces(tag.body, 0); i < tag.body.length;) {
    const pair = pairAt(tag.body, i);
    if (pair === null) {
      return null;
    }
    spans.push({ name: pair.name, from: tag.start + pair.at, to: tag.start + pair.next - 1 });
    i = skipSpaces(tag.body, pair.next);
  }
  return spans;
};

// `&` first, so the other escapes are not escaped again.
const escapeValue = (value: string): string =>
  value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');

/**
 * D-S46-1: `xml` with the values of `lastToken`, `lastRefreshToken` and `tokenExpiry` of `<Accounts>` replaced and every other
 * byte kept; null when the tag is not readable or any of the three is missing or written twice (nothing is added).
 */
export const withPob2Pass = (xml: string, pass: Pob2Pass): string | null => {
  const spans = spansOf(xml);
  if (spans === null) {
    return null;
  }
  const chosen = PASS_NAMES.map((name) => ({
    found: spans.filter((s) => s.name === name),
    value: escapeValue(pass[name]),
  }));
  if (chosen.some(({ found }) => found.length !== 1)) {
    return null;
  }
  // From the last span back, so the earlier spans' indexes still hold.
  return chosen
    .flatMap(({ found, value }) => found.map((s) => ({ ...s, value })))
    .sort((a, b) => b.from - a.from)
    .reduce((text, s) => `${text.slice(0, s.from)}${s.value}${text.slice(s.to)}`, xml);
};

/** R3: PoB2's version from `manifest.xml` beside its `src` folder (Settings.xml's folder's parent), `2` when it cannot be read. */
export const readPob2Version = async (
  files: Pob2Files,
  settingsPath: string | null,
): Promise<string> => {
  if (settingsPath === null) {
    return POB2_FALLBACK_VERSION;
  }
  const manifest = join(dirname(settingsPath), '..', 'manifest.xml');
  const read = await readBoundedText(files, manifest, MAX_MANIFEST_BYTES);
  if (read.kind !== 'text' || !isPlainXml(read.text)) {
    return POB2_FALLBACK_VERSION;
  }
  const tag = tagOf(read.text, 'Version', ['number']);
  const number = tag.kind === 'found' ? (tag.attributes.get('number') ?? '') : '';
  return /^[\d.]{1,32}$/.test(number) ? number : POB2_FALLBACK_VERSION;
};
