// @layer unit. S13 R32, R33, R37, AC32, AC33, AC36: the oracle's one search and one fetch, driven with `drive`.
import {
  ListingIdSchema,
  QueryIdSchema,
  type ListingId,
  type Trade2SearchBody,
  type TradeError,
} from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { drive } from '../testing/drive.ts';
import { listingOf } from '../testing/market.ts';
import type { Answer, Command, Refused, StatFilter } from '../types.ts';
import type { FloorRung } from '../walk/floor-sweep.ts';
import { newRunState } from '../walk/state.ts';
import { askOracle } from './ask.ts';

const statOf = (n: number): StatFilter => ({
  tradeIds: [`explicit.stat_${String(n)}`],
  text: `stat ${String(n)}`,
  statRef: `stat ${String(n)}`,
  tag: 'explicit',
  roll: { min: 10, max: null, dp: false, tradeInvert: false, goodness: 0.5 },
  option: null,
  sourceTiers: [1],
  hidden: false,
  disabled: false,
});

const STATS = [statOf(1), statOf(2), statOf(3)] as const;
const HELD_QUERY = QueryIdSchema.parse('held');
const ORACLE_QUERY = QueryIdSchema.parse('oracle');

const heldBody = (): Trade2SearchBody => ({
  query: {
    status: { option: 'securable' },
    stats: [
      {
        type: 'and',
        filters: STATS.map((stat) => ({ id: stat.tradeIds[0], value: { min: 10 } })),
      },
    ],
  },
  sort: { price: 'asc' },
});

const held = (total = 4): FloorRung => ({
  after: 'relaxation',
  request: { body: heldBody(), text: JSON.stringify(heldBody()) },
  queryId: HELD_QUERY,
  ids: [ListingIdSchema.parse('h1')],
  total,
  stepIndex: 0,
});

const stateOf = () =>
  Object.assign(
    newRunState(
      { stats: STATS, item: { baseType: 'Ruby Ring' }, excludeListingIds: [] },
      { tierTable: null },
    ),
    { oracleAnswered: new Map() },
  );

const IDS: readonly ListingId[] = Array.from({ length: 12 }, (_, i) =>
  ListingIdSchema.parse(`o${String(i)}`),
);

const searchAnswer = (text: string): Answer => ({
  ok: true,
  value: {
    answer: { id: ORACLE_QUERY, result: IDS, total: 37 },
    body: text,
    archived: null,
    recordId: null,
  },
});

const fetchAnswer = (ids: readonly ListingId[]): Answer => ({
  ok: true,
  value: {
    listings: ids.map((id) => listingOf({ id, amount: 1, currency: 'exalted' })),
    missing: [],
    unasked: [],
    complete: true,
    error: null,
    warnings: [],
    archived: [],
  },
});

const market = (command: Command): Answer =>
  command.kind === 'search' ? searchAnswer(command.text) : fetchAnswer(command.ids);

const tradeError = (status: number, errorClass: TradeError['class']): TradeError => ({
  kind: 'trade-error',
  status,
  code: null,
  message: `status ${String(status)}`,
  class: errorClass,
});

const budgetRefusal = {
  kind: 'refused',
  reason: 'budget',
  retryAfterMs: 1000,
  detail: 'budget',
} as const satisfies Refused;

describe('ask oracle', () => {
  it('M2 review A-W2: a run at priority background answers skipped background and yields nothing', () => {
    const state = newRunState(
      { stats: STATS, item: { baseType: 'Ruby Ring' }, excludeListingIds: [] },
      { tierTable: null, priority: 'background' },
    );
    const { commands, result } = drive(
      askOracle(state, { held: held(), droppable: STATS, reader: null }),
      market,
    );
    expect(commands).toEqual([]);
    expect(result).toEqual({
      kind: 'observed',
      observation: { guess: 'explicit.stat_1', spent: 0, skipped: 'background' },
    });
  });

  it("the oracle yields one search of the count body and one fetch of its first 10 ids, records a tape row of kind oracle with mods the active count, the oracle's total and oracle { fill, named null }, and leaves the held rung's request, query id and total and the run's pages of comparables unchanged", () => {
    const state = stateOf();
    const rung = held();
    const before = JSON.stringify(rung);
    const { commands, result } = drive(
      askOracle(state, { held: rung, droppable: STATS, reader: null }),
      market,
    );
    expect(commands.map((c) => c.kind)).toEqual(['search', 'fetch']);
    const [search, fetch] = commands;
    if (search?.kind !== 'search' || fetch?.kind !== 'fetch') {
      throw new Error('expected a search then a fetch');
    }
    expect(search.body.query.stats).toEqual([
      {
        type: 'count',
        filters: STATS.map((stat) => ({ id: stat.tradeIds[0], value: { min: 10 } })),
        value: { min: 2 },
      },
    ]);
    expect(fetch.queryId).toBe(ORACLE_QUERY);
    expect(fetch.ids).toEqual(IDS.slice(0, 10));
    expect(state.steps).toHaveLength(1);
    expect(state.steps[0]).toMatchObject({
      kind: 'oracle',
      mods: 3,
      total: 37,
      oracle: { fill: 3, named: null },
    });
    expect(state.spend).toEqual({ searches: 1, fetches: 1 });
    expect(JSON.stringify(rung)).toBe(before);
    expect(state.pages.size).toBe(0);
    expect(result).toEqual({
      kind: 'observed',
      observation: {
        guess: 'explicit.stat_1',
        spent: 1,
        total: 37,
        page: 10,
        votes: {},
        // Every listing misses every fill term: the vote's any-missing fallback names the first (Task 4).
        basis: 'any-missing',
        abstained: 10,
        named: 'explicit.stat_1',
        agreed: true,
      },
    });
  });

  it('a second ask of the same count body in one run answers the stored observation and yields no command', () => {
    const state = stateOf();
    const ctx = { held: held(), droppable: STATS, reader: null };
    const first = drive(askOracle(state, ctx), market);
    const second = drive(askOracle(state, ctx), market);
    expect(first.commands).toHaveLength(2);
    expect(second.commands).toEqual([]);
    expect(second.result).toEqual(first.result);
    expect(state.spend).toEqual({ searches: 1, fetches: 1 });
    expect(state.steps).toHaveLength(1);
  });

  it("a TradeError 400 on the oracle search answers skipped error: <message> with spent 1 and the walk goes on, a failed fetch does the same, and a budget refusal or a 429 is handed back to the walk as any search's error", () => {
    const ctx = { held: held(), droppable: STATS, reader: null };
    const bad = drive(askOracle(stateOf(), ctx), [{ ok: false, error: tradeError(400, 'query') }]);
    expect(bad.result).toEqual({
      kind: 'observed',
      observation: { guess: 'explicit.stat_1', spent: 1, skipped: 'error: status 400' },
    });
    const failedFetch = drive(askOracle(stateOf(), ctx), (command) =>
      command.kind === 'search'
        ? searchAnswer(command.text)
        : { ok: false, error: tradeError(502, 'other') },
    );
    expect(failedFetch.commands).toHaveLength(2);
    expect(failedFetch.result).toEqual({
      kind: 'observed',
      observation: { guess: 'explicit.stat_1', spent: 1, skipped: 'error: status 502' },
    });
    const refusal = drive(askOracle(stateOf(), ctx), [{ ok: false, error: budgetRefusal }]);
    expect(refusal.result).toEqual({ kind: 'error', error: budgetRefusal });
    const limited = tradeError(429, 'rate-limited');
    const rateLimited = drive(askOracle(stateOf(), ctx), [{ ok: false, error: limited }]);
    expect(rateLimited.result).toEqual({ kind: 'error', error: limited });
  });

  it('no count body answers skipped no-count-body with spent 0 and no command', () => {
    const state = stateOf();
    const body: Trade2SearchBody = {
      query: {
        status: { option: 'securable' },
        stats: [{ type: 'count', filters: [], value: { min: 1 } }],
      },
      sort: { price: 'asc' },
    };
    const rung: FloorRung = { ...held(), request: { body, text: JSON.stringify(body) } };
    const { commands, result } = drive(
      askOracle(state, { held: rung, droppable: STATS, reader: null }),
      [],
    );
    expect(commands).toEqual([]);
    expect(result).toEqual({
      kind: 'observed',
      observation: { guess: 'explicit.stat_1', spent: 0, skipped: 'no-count-body' },
    });
    expect(state.spend).toEqual({ searches: 0, fetches: 0 });
  });
});
