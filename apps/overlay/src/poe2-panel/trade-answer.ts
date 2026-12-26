// What the trade list says when a search failed (S6 R44), for both games (ee2/0015, apt/0007): tradeErrorText. A broken answer
// reaches it as the SyntaxError of the JSON parse, or of a body with no listings.
const UNREADABLE = 'The trade site sent an answer that could not be read: search again.';
const NO_SERVICE =
  'The price service does not answer: search again, or restart Exile Workbench if it stays so.';

/** The daemon's one word for a search that failed on its way (trade-proxy/error-map.ts), read before any guess. */
const BY_WORD: Readonly<Record<string, string>> = {
  shape: UNREADABLE,
  'too-large': UNREADABLE,
  network: 'The trade site cannot be reached: check the internet connection, then search again.',
  timeout: 'The trade site did not answer in time: search again.',
  challenge:
    'The trade site asks for a check only a browser can pass: press Browser to search there, or search here again in a few minutes.',
  http: 'The trade site has a fault of its own: search again in a few minutes.',
  aborted: 'The search was stopped: search again.',
  'service stopping': NO_SERVICE,
  'trade module off': NO_SERVICE,
} as const;

// Main's and Node's words for a daemon that cannot be reached, and the page's for main itself.
const UNREACHED = /ECONN|ENOTFOUND|EPIPE|ETIMEDOUT|socket|fetch|daemon unavailable|network/iu;
const LIMIT = /^Retry after (\d+) seconds$/u;
/** Told as it is: the window adds its own advice to it. */
const TOO_COMPLEX = 'Query is too complex.';

/** A failed search in the player's words; the trade site's own refusal is quoted. */
export const tradeErrorText = (error: unknown): string => {
  const said = error instanceof Error ? error.message : String(error);
  const known = Object.hasOwn(BY_WORD, said) ? BY_WORD[said] : undefined;
  if (known !== undefined) {
    return known;
  }
  const limit = LIMIT.exec(said)?.[1];
  if (limit !== undefined) {
    return `Too many searches at once: search again in ${limit} seconds.`;
  }
  if (UNREACHED.test(said)) {
    return NO_SERVICE;
  }
  if (error instanceof TypeError || error instanceof SyntaxError) {
    return UNREADABLE;
  }
  return said.startsWith(TOO_COMPLEX) ? said : `The trade site refused the search: ${said}`;
};
