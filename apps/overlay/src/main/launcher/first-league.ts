// fillFirstStart (S16 R9, R25): once per overlay start, an empty league of the chosen game is filled with that game's first challenge league and an absent own-accounts list with the session's account, in one PUT of the trade section; each failure is one log line, nothing is retried. With no contact stored it fills nothing (S38 R15): first-start.ts asks for it.
import {
  challengeLeagueOf,
  isPlainEmail,
  PoeLeaguesAnswerSchema,
  SettingsAnswerSchema,
  SettingsPutAnswerSchema,
  Trade2LeaguesAnswerSchema,
  TradeAccountAnswerSchema,
  parseJson,
  type Result,
} from '@exile-workbench/contracts';
import { z } from 'zod';
import type { DaemonClient } from '../daemon-client/client.ts';
import type { GameProfile } from '../host-config.ts';

export type FillClient = Pick<
  DaemonClient,
  'status' | 'leagues' | 'trade' | 'account' | 'settings' | 'putSettings'
>;
type Answer = Awaited<ReturnType<DaemonClient['status']>>;

export type FillResult =
  | { readonly kind: 'kept' }
  /** S38 R15: no contact stored, so the trade module is off and neither member can be read. */
  | { readonly kind: 'no-contact' }
  | {
      readonly kind: 'written';
      readonly league: string | null;
      readonly account: string | null;
      readonly restartNeeded: boolean;
    }
  | { readonly kind: 'failed'; readonly reasons: readonly string[] };

// The two keys the fill reads; every other member of /status passes untouched (as launcher.ts reads it).
const StatusLeagueSchema = z.looseObject({
  config: z
    .looseObject({
      poe1League: z.string().nullable().optional(),
      poe2League: z.string().nullable().optional(),
    })
    .optional(),
});
const AccountsSchema = z.array(z.string());

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** The trade section's league member of each game. */
const MEMBER = { poe1: 'poe1League', poe2: 'poe2League' } as const satisfies Readonly<
  Record<GameProfile, string>
>;

const LEAGUE_LINE = 'launcher: first league not set: ';
const ACCOUNT_LINE = 'launcher: own account not set: ';

/** The body of a 200 answer, or why there is none. */
const bodyOf = (what: string, answer: Answer): Result<string, string> => {
  if (answer.kind !== 'answer') {
    return { ok: false, error: `${what} not answered: ${answer.cause}` };
  }
  return answer.status === 200
    ? { ok: true, value: answer.body }
    : { ok: false, error: `${what} answered ${String(answer.status)}` };
};

const parsed = <T>(
  body: Result<string, string>,
  schema: z.ZodType<T>,
  name: string,
): Result<T, string> => {
  if (!body.ok) {
    return body;
  }
  const value = parseJson(body.value, schema, name);
  return value.ok ? value : { ok: false, error: `the answer fails ${name}` };
};

/** Each game's league ids in GGG's order: PoE2's answer is `{ result }`, PoE1's a bare list (S22 R6). */
const leagueIds = async (
  client: FillClient,
  game: GameProfile,
): Promise<Result<readonly string[], string>> => {
  if (game === 'poe1') {
    const list = parsed(
      bodyOf('GET /trade/data/leagues', await client.trade('GET', 'data/leagues', null)),
      PoeLeaguesAnswerSchema,
      'PoeLeaguesAnswer',
    );
    return list.ok ? { ok: true, value: list.value.map((league) => league.id) } : list;
  }
  const answer = parsed(
    bodyOf('GET /trade2/data/leagues', await client.leagues()),
    Trade2LeaguesAnswerSchema,
    'Trade2LeaguesAnswer',
  );
  return answer.ok ? { ok: true, value: answer.value.result.map((league) => league.id) } : answer;
};

/** R9, S16 A2: the list's challenge league by the one chooser the daemon's league watch uses, else GGG's first, or why none. */
const firstLeague = async (
  client: FillClient,
  game: GameProfile,
): Promise<Result<string, string>> => {
  const ids = await leagueIds(client, game);
  if (!ids.ok) {
    return ids;
  }
  const league = challengeLeagueOf(ids.value) ?? ids.value[0];
  return league === undefined
    ? { ok: false, error: 'the league list is empty' }
    : { ok: true, value: league };
};

/** R25: the session's account as GGG names it, or why none. */
const sessionAccount = async (client: FillClient): Promise<Result<string, string>> => {
  const answer = parsed(
    bodyOf('GET /trade2/account', await client.account()),
    TradeAccountAnswerSchema,
    'TradeAccountAnswer',
  );
  if (!answer.ok) {
    return answer;
  }
  return answer.value.account === null
    ? { ok: false, error: 'GGG names no account for the saved session' }
    : { ok: true, value: answer.value.account };
};

type Start = {
  readonly leagueMissing: boolean;
  readonly accountMissing: boolean;
  /** The stored trade section as it is: every member goes back unchanged in the PUT. */
  readonly trade: Readonly<Record<string, unknown>>;
};

/** The stored trade section, empty when absent, or why it is unread. */
export const readTrade = async (
  client: Pick<FillClient, 'settings'>,
): Promise<Result<Start['trade'], string>> => {
  const settings = parsed(
    bodyOf('GET /settings', await client.settings()),
    SettingsAnswerSchema,
    'SettingsAnswer',
  );
  if (!settings.ok) {
    return settings;
  }
  const value = settings.value.sections.find((section) => section.name === 'trade')?.value;
  return { ok: true, value: isRecord(value) ? value : {} };
};

const hasContact = (trade: Start['trade']): boolean =>
  typeof trade['contact'] === 'string' && isPlainEmail(trade['contact']);

/** The league from /status and the stored trade section, or why the fill cannot read them. */
const readStart = async (client: FillClient, game: GameProfile): Promise<Result<Start, string>> => {
  const status = parsed(bodyOf('GET /status', await client.status()), StatusLeagueSchema, 'Status');
  if (!status.ok) {
    return status;
  }
  const stored = await readTrade(client);
  if (!stored.ok) {
    return stored;
  }
  const trade = stored.value;
  const accounts = AccountsSchema.safeParse(trade['ownAccounts'] ?? []);
  const league = status.value.config?.[MEMBER[game]] ?? '';
  return {
    ok: true,
    // R25: a non-empty stored list is the user's typed override, never read over.
    value: {
      leagueMissing: league === '',
      accountMissing: accounts.success && accounts.data.length === 0,
      trade,
    },
  };
};

type FillDeps = {
  readonly client: FillClient;
  readonly game: GameProfile;
  readonly log: (line: string) => void;
};

type Filled = { readonly league: string | null; readonly account: string | null };

const fillOf = async (
  deps: FillDeps,
  start: Start,
): Promise<{ readonly filled: Filled; readonly reasons: readonly string[] }> => {
  const reasons: string[] = [];
  const league = start.leagueMissing ? await firstLeague(deps.client, deps.game) : null;
  if (league !== null && !league.ok) {
    deps.log(`${LEAGUE_LINE}${league.error}`);
    reasons.push(league.error);
  }
  const account = start.accountMissing ? await sessionAccount(deps.client) : null;
  if (account !== null && !account.ok) {
    deps.log(`${ACCOUNT_LINE}${account.error}`);
    reasons.push(account.error);
  }
  return {
    filled: {
      league: league?.ok === true ? league.value : null,
      account: account?.ok === true ? account.value : null,
    },
    reasons,
  };
};

/** R9, R25: the one fill of this overlay start. */
export const fillFirstStart = async (deps: FillDeps): Promise<FillResult> => {
  const start = await readStart(deps.client, deps.game);
  if (!start.ok) {
    deps.log(`launcher: first start fill skipped: ${start.error}`);
    return { kind: 'failed', reasons: [start.error] };
  }
  if (!hasContact(start.value.trade)) {
    deps.log('launcher: no contact stored, the trade module is off');
    return { kind: 'no-contact' };
  }
  if (!start.value.leagueMissing && !start.value.accountMissing) {
    return { kind: 'kept' };
  }
  const { filled, reasons } = await fillOf(deps, start.value);
  if (filled.league === null && filled.account === null) {
    return { kind: 'failed', reasons };
  }
  const body = {
    ...start.value.trade,
    ...(filled.account === null ? {} : { ownAccounts: [filled.account] }),
    ...(filled.league === null ? {} : { [MEMBER[deps.game]]: filled.league }),
  };
  const put = parsed(
    bodyOf('PUT /settings/trade', await deps.client.putSettings('trade', body)),
    SettingsPutAnswerSchema,
    'SettingsPutAnswer',
  );
  if (!put.ok) {
    // R9: one line per filled member.
    for (const [line, value] of [
      [LEAGUE_LINE, filled.league],
      [ACCOUNT_LINE, filled.account],
    ] as const) {
      if (value !== null) {
        deps.log(`${line}${put.error}`);
      }
    }
    return { kind: 'failed', reasons: [...reasons, put.error] };
  }
  return { kind: 'written', ...filled, restartNeeded: put.value.restartNeeded };
};
