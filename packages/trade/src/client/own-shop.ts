// The own-shop search (S12a R4-R7, X67): the one search body packages/trade builds, `status: any` with the
// account filter, sent on S3's single-request path without the securable rule `search` keeps.
import { pathsFor } from './game-paths.ts';
import { sendOne, type SendDeps } from './send.ts';
import type {
  ClientResult,
  OwnShopPage,
  OwnShopSearchInput,
  QueryBody,
  Trade2SearchResult,
} from './types.ts';
import { validateAccountName, validateLeague } from './validate.ts';

/**
 * R5: the body bytes, one template in the wire order (the write order is the wire order, `SQ:11-17`),
 * the account and the currency through `JSON.stringify`, the amount as JavaScript writes a number.
 */
export const ownShopBody = (account: string, page: OwnShopPage): QueryBody => {
  // R6: the cursor is inclusive (`min`), the boundary listing's own currency and amount.
  const price =
    page.kind === 'after'
      ? `,"price":{"option":${JSON.stringify(page.currency)},"min":${String(page.amount)}}`
      : '';
  const sort = page.kind === 'tail' ? 'desc' : 'asc';
  return `{"query":{"status":{"option":"any"},"stats":[{"type":"and","filters":[]}],"filters":{"trade_filters":{"filters":{"account":{"input":${JSON.stringify(account)}}${price}}}}},"sort":{"price":"${sort}"}}`;
};

/** R4, R7: validates the account and league, then one `search` grant and one archive record, as `search`. */
export const createOwnShopSearch =
  (deps: SendDeps): ((input: OwnShopSearchInput) => Promise<ClientResult<Trade2SearchResult>>) =>
  async (input) => {
    const account = validateAccountName(input.account);
    if (!account.ok) {
      return { ok: false, error: account.error, archived: null };
    }
    const league = validateLeague(input.league);
    if (!league.ok) {
      return { ok: false, error: league.error, archived: null };
    }
    const path = pathsFor(deps.game ?? 'poe2').search(league.value);
    if (!path.ok) {
      return { ok: false, error: path.error, archived: null };
    }
    const body = ownShopBody(account.value, input.page);
    const sent = await sendOne(deps, {
      kind: 'search',
      priority: input.priority,
      origin: input.origin,
      signal: input.signal,
      request: { method: 'POST', path: path.value, body },
      league: league.value,
      queryId: null,
      parentId: null,
      chunk: null,
      // The body is the account filter.
      namesOwnAccount: true,
    });
    return sent.result.ok
      ? {
          ok: true,
          value: {
            answer: sent.result.value,
            body,
            archived: sent.archived,
            recordId: sent.recordId,
          },
          archived: sent.archived,
        }
      : { ok: false, error: sent.result.error, archived: sent.archived };
  };
