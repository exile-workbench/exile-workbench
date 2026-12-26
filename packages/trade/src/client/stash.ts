// The PoE1 stash call (S29 R7): GET /character-window/get-stash-items on S3's single-request path, family stash-items,
// so every answer that reached GGG has its archive line before the caller reads it. It names the user's account: home only.
import type { StashItemsAnswer } from '@exile-workbench/contracts';
import { stashItemsPath } from './paths.ts';
import { sendOne, type SendDeps } from './send.ts';
import type { CallInput, ClientResult } from './types.ts';
import { validateAccountName, validateLeague } from './validate.ts';

/** `withTabs` asks the tab list beside the tab's items (one call for both). */
export type StashInput = CallInput & {
  readonly league: string;
  readonly account: string;
  readonly tabIndex: number;
  readonly withTabs: boolean;
};

export type StashResult = ClientResult<StashItemsAnswer>;

/** One `sendOne` per call, no cache. */
export const createStashTabs =
  (deps: SendDeps): ((input: StashInput) => Promise<StashResult>) =>
  async (input) => {
    const league = validateLeague(input.league);
    if (!league.ok) {
      return { ...league, archived: null };
    }
    const account = validateAccountName(input.account);
    if (!account.ok) {
      return { ...account, archived: null };
    }
    const path = stashItemsPath({
      account: account.value,
      league: league.value,
      tabIndex: input.tabIndex,
      withTabs: input.withTabs,
    });
    if (!path.ok) {
      return { ...path, archived: null };
    }
    const sent = await sendOne(deps, {
      kind: 'stash',
      priority: input.priority,
      origin: input.origin,
      signal: input.signal,
      request: { method: 'GET', path: path.value, body: null },
      league: league.value,
      queryId: null,
      parentId: null,
      chunk: null,
      // The path names the account: home only, whatever the kind rule says.
      namesOwnAccount: true,
    });
    return { ...sent.result, archived: sent.archived };
  };
