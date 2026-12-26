// POST /v1/agent/ninja/prices, one price per item in request order off the newest servable pass,
// through the index the game's price check reads (PoE2: the table and the unique quote; PoE1: the stored dense pass
// through the pricing package's PoE1 rules, `quotePoe1Ninja`). No request, no grant.
import type {
  AgentNinjaItem,
  AgentNinjaMatch,
  AgentNinjaPrice,
  AgentNinjaPricePoe2,
  AgentNinjaPricesAnswer,
  AgentNinjaPricesPoe2Answer,
  AgentNinjaPricesRequest,
  Game,
  LeagueId,
  NinjaPriceTable,
  NinjaUniqueLine,
  Result,
} from '@exile-workbench/contracts';
import type { AgentRatesMiss } from '../rates/index.ts';
import { readLeague, type LeagueReader } from '../league-read.ts';
import type { AgentDoorOutcome, AgentFailure } from '../refusal.ts';
import { AGENT_PREFIX } from '../strict-body.ts';

const PATH = '/v1/agent/ninja/prices';

/** An item's prose (`text` plus every `mutated` line) is bounded as a whole (fixture comment, the old `MaxProse`). */
const MAX_PROSE = 4000;

/** `uniqueQuote`: the name's lines of the base, cheapest first. */
export type AgentUniqueQuote = (
  table: NinjaPriceTable,
  query: { readonly name: string; readonly base: string },
) =>
  | {
      readonly match: 'exact' | 'name-only';
      readonly line: NinjaUniqueLine;
      readonly others: readonly NinjaUniqueLine[];
    }
  | { readonly match: 'none' };

/** The PoE2 pass the price check reads: the table and its download time. */
type AgentPoe2Pass = { readonly table: NinjaPriceTable; readonly downloadedMs: number };

/** The PoE1 index's answer for one item (`quotePoe1Ninja`): the answered line, null with `none`, and the lines it beat. */
export type AgentPoe1Quote = {
  readonly match: AgentNinjaMatch;
  readonly line: { readonly variant: string; readonly chaos: number } | null;
  readonly candidates: readonly { readonly variant: string; readonly chaos: number }[];
};

/** The stored PoE1 pass as the door reads it: its quote per item, its download time and the rate owner's divine price. */
export type AgentPoe1Pass = {
  readonly quote: (item: AgentNinjaItem) => AgentPoe1Quote;
  readonly downloadedMs: number;
  /** `poe1RatesOf`'s divine, null when the pass carries none: every `divine` is then null, never a guessed rate. */
  readonly divineChaos: number | null;
};

/** The door's collaborators. A missing reader = its module is off. */
export type AgentNinjaDeps = {
  readonly leagueOf: (game: Game) => LeagueId | null;
  /** The newest stored PoE1 pass of the league, null with none stored or one that does not read. */
  readonly poe1?: (league: LeagueId) => AgentPoe1Pass | null;
  /** The ninja peer's `view(league)` when ready, else why not (`refusalOfMissingView`). */
  readonly poe2?: {
    readonly pass: (league: LeagueId) => Result<AgentPoe2Pass, AgentRatesMiss>;
    readonly uniqueQuote: AgentUniqueQuote;
  };
};

type Answer = AgentNinjaPricesAnswer | AgentNinjaPricesPoe2Answer;

const refused = (failure: AgentFailure): AgentDoorOutcome<Answer> => ({ ok: false, failure });

const proseOf = (item: AgentNinjaItem): number =>
  (item.text?.length ?? 0) + (item.mutated ?? []).reduce((sum, line) => sum + line.length, 0);

/** The first item whose prose passes the bound, as the fixture words its 400. */
const proseRefusal = (items: readonly AgentNinjaItem[]): AgentFailure | null => {
  const over = items.find((item) => proseOf(item) > MAX_PROSE);
  return over === undefined
    ? null
    : {
        kind: 'bad-request',
        text: `${AGENT_PREFIX.ninja}item ${over.key} carries more than ${String(MAX_PROSE)} characters of mod text`,
      };
};

type Amounts = Pick<AgentNinjaPricePoe2, 'divine' | 'chaos' | 'exalted'>;

/** Lines are in divines; chaos and exalted come from the pass's own two per-divine numbers (fixture comment). */
const amountsOf = (divines: number, table: NinjaPriceTable): Amounts => ({
  divine: divines,
  chaos: divines * table.divineChaos,
  exalted: divines * table.exaltedPerDivine,
});

const NONE = (key: string): AgentNinjaPricePoe2 => ({
  key,
  divine: null,
  chaos: null,
  exalted: null,
  variant: null,
  listingCount: null,
  match: 'none',
  candidates: [],
});

const uniquePrice = (
  item: AgentNinjaItem,
  pass: AgentPoe2Pass,
  quote: AgentUniqueQuote,
): AgentNinjaPricePoe2 => {
  const found = quote(pass.table, { name: item.name ?? '', base: item.baseType ?? '' });
  if (found.match === 'none') {
    return NONE(item.key);
  }
  const { line, others } = found;
  return {
    key: item.key,
    ...amountsOf(line.divines, pass.table),
    variant: line.variant,
    listingCount: line.listingCount,
    match: found.match,
    candidates: others.map((o) => ({
      variant: o.variant,
      ...amountsOf(o.divines, pass.table),
      listingCount: o.listingCount,
    })),
    ...(line.thin ? { thin: true as const } : {}),
    ...(line.corrupted === undefined ? {} : { corrupted: line.corrupted }),
  };
};

const LEVEL_IN_NAME = /^(?<base>.+) \(Level (?<level>\d+)\)$/u;

/**
 * The exchange line a gem names: `<name> (Level <level>)` for an asked level, else the name itself. A name naming another
 * level than the asked one is no line, with the warning (fixture `uncut-other-level`).
 */
const gemLineName = (
  item: AgentNinjaItem,
): { readonly names: readonly string[] } | { readonly warning: string } => {
  const name = item.name ?? '';
  const named = LEVEL_IN_NAME.exec(name)?.groups?.['level'];
  if (named !== undefined && item.level !== undefined && Number(named) !== item.level) {
    return {
      warning: `${name} names level ${named} but level ${String(item.level)} was asked: another level's line never answers`,
    };
  }
  return {
    names:
      named === undefined && item.level !== undefined
        ? [`${name} (Level ${String(item.level)})`, name]
        : [name],
  };
};

const gemPrice = (item: AgentNinjaItem, pass: AgentPoe2Pass): AgentNinjaPricePoe2 => {
  const asked = gemLineName(item);
  if ('warning' in asked) {
    return { ...NONE(item.key), warning: asked.warning };
  }
  const lines = new Map(Object.entries(pass.table.lines));
  const line = asked.names.map((n) => lines.get(n)).find((l) => l !== undefined);
  if (line === undefined) {
    return NONE(item.key);
  }
  return {
    key: item.key,
    ...amountsOf(line.divines, pass.table),
    variant: null,
    listingCount: null,
    // The spike guard stored the dearest prior price in place of the downloaded one: an approximation.
    match: line.spike === undefined ? 'exact' : 'approx',
    candidates: [],
    ...(line.thin ? { thin: true as const } : {}),
  };
};

const poe2Prices = (
  items: readonly AgentNinjaItem[],
  league: LeagueId,
  reader: NonNullable<AgentNinjaDeps['poe2']>,
): AgentDoorOutcome<Answer> => {
  const read = reader.pass(league);
  if (!read.ok) {
    const miss = read.error;
    return 'text' in miss
      ? refused({ kind: 'unavailable', text: miss.text })
      : refused({ kind: 'no-league', game: 'poe2' });
  }
  const pass = read.value;
  return {
    ok: true,
    answer: {
      ok: true,
      game: 'poe2',
      league,
      fetchedAt: new Date(pass.downloadedMs).toISOString(),
      unit: 'divine',
      perDivine: { chaos: pass.table.divineChaos, exalted: pass.table.exaltedPerDivine },
      prices: items.map((item) =>
        item.kind === 'gem' ? gemPrice(item, pass) : uniquePrice(item, pass, reader.uniqueQuote),
      ),
    },
  };
};

/** The old PoB client's text for a league with no readable PoE1 pass (`agent-ninja-prices.json` `errors.noRates`). */
const NO_POE1_RATES = 'no rates archived for the configured league';

/** Chaos divided by the rate owner's divine price, never a reciprocal computed here. */
const divineOf = (chaos: number, divineChaos: number | null): number | null =>
  divineChaos !== null && divineChaos > 0 ? chaos / divineChaos : null;

const poe1Price = (item: AgentNinjaItem, pass: AgentPoe1Pass): AgentNinjaPrice => {
  const { match, line, candidates } = pass.quote(item);
  return {
    key: item.key,
    chaos: line?.chaos ?? null,
    divine: line === null ? null : divineOf(line.chaos, pass.divineChaos),
    variant: line?.variant ?? null,
    // A dense overview line carries no listing count.
    listingCount: null,
    match,
    candidates: candidates.map((c) => ({
      variant: c.variant,
      chaos: c.chaos,
      divine: divineOf(c.chaos, pass.divineChaos),
    })),
  };
};

const poe1Prices = (
  items: readonly AgentNinjaItem[],
  league: LeagueId,
  pass: AgentPoe1Pass | null,
): AgentDoorOutcome<Answer> =>
  pass === null
    ? refused({ kind: 'unavailable', text: NO_POE1_RATES })
    : {
        ok: true,
        answer: {
          ok: true,
          league,
          fetchedAt: new Date(pass.downloadedMs).toISOString(),
          prices: items.map((item) => poe1Price(item, pass)),
        },
      };

/** Each game's reader as one read of the league. */
const readerOf = (
  { poe1, poe2 }: AgentNinjaDeps,
  game: Game,
  items: readonly AgentNinjaItem[],
): LeagueReader<Answer> => {
  if (game === 'poe2') {
    return {
      peer: 'ninja',
      read: poe2 === undefined ? null : (league) => poe2Prices(items, league, poe2),
    };
  }
  return {
    peer: 'ninja-poe1',
    read: poe1 === undefined ? null : (league) => poe1Prices(items, league, poe1(league)),
  };
};

const pricesOf = (
  deps: AgentNinjaDeps,
  { game = 'poe1', items }: AgentNinjaPricesRequest,
): AgentDoorOutcome<Answer> =>
  readLeague(readerOf(deps, game, items), { path: PATH, game, leagueOf: deps.leagueOf });

export const readAgentNinja: (
  deps: AgentNinjaDeps,
  request: AgentNinjaPricesRequest,
  signal: AbortSignal,
) => Promise<AgentDoorOutcome<Answer>> = async (deps, request) => {
  const prose = proseRefusal(request.items);
  return Promise.resolve(prose === null ? pricesOf(deps, request) : refused(prose));
};
