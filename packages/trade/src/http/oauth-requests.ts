// S35 R3: the PoE2 character requests and their bank family, apart from the bare OAuth transport (R28: only the
// composition root and this folder name that transport; the door builds its requests from here).
import type { Family } from '@exile-workbench/contracts';
import type { TransportRequest } from '../bank/types.ts';
import { canonical } from '../client/paths.ts';

/** The PoE2 realm's list; one character is `/<name>` under it (`old: TradeEgressOAuth.cs:23-27`). */
const POE2_CHARACTERS = '/character/poe2';

/** R3: every PoE2 character call's bank family. */
export const POE2_CHARACTER_FAMILY: Extract<Family, 'character-poe2'> = 'character-poe2';

/** R3: GET the list (`name` null) or one character, the name percent-encoded so it stays one segment. */
export const poe2CharacterRequest = (name: string | null): TransportRequest => ({
  method: 'GET',
  path: name === null ? POE2_CHARACTERS : `${POE2_CHARACTERS}/${encodeURIComponent(name)}`,
  body: null,
});

/**
 * Review C1, W7: the path is its own resolved form (`canonical`, S3 R7) under /character/poe2: a `.`/`..` segment,
 * `%2e%2e`, `//`, `%2f` or `%5c` would move PoB2's bearer elsewhere. The door checks it before any grant, the transport again.
 */
export const isPoe2CharacterPath = (path: string): boolean =>
  canonical(path, '').ok && (path === POE2_CHARACTERS || path.startsWith(`${POE2_CHARACTERS}/`));

/**
 * One call's token and PoB2's version (both read per call: R4, R3). The token is the bearer of a character call, and PoB2's
 * refresh token for the renewal (S46), which the transport puts in the form and never in a header.
 */
export type OAuthCall = { readonly token: string; readonly version: string };

/** S46 D-S46-1: PoB2's renewal path on the trade host (vendor/pob2 src/Classes/PoEAPI.lua:39-53). */
export const OAUTH_TOKEN_PATH = '/oauth/token';

/** S46: the renewal request; the transport builds its form from the call's token, so a caller sends no body. */
export const OAUTH_TOKEN_REQUEST: {
  readonly method: 'POST';
  readonly path: typeof OAUTH_TOKEN_PATH;
  readonly body: null;
} = {
  method: 'POST',
  path: OAUTH_TOKEN_PATH,
  body: null,
} as const satisfies TransportRequest;

/** S46: exactly the renewal request, the one request of the OAuth transport off the OAuth host. */
export const isOAuthTokenRequest = (req: TransportRequest): boolean =>
  req.method === 'POST' && req.path === OAUTH_TOKEN_PATH && req.body === null;
