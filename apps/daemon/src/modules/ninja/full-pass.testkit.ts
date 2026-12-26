// Test kit of the store-pass tests: the durable archive and the scripted fake store (S8), a pass over every exchange type
// and one unique type from the recorded fixtures, and an earlier M1 row (S17). Test code only: nothing in the module imports it.
import { readFixture } from '@exile-workbench/config/testing';
import {
  NINJA_EXCHANGE_TYPES,
  NinjaExchangeOverviewSchema,
  NinjaStashOverviewSchema,
  parseJson,
  type LeagueId,
  type NinjaExchangeType,
  type Result,
} from '@exile-workbench/contracts';
import type { ArchiveRef, NinjaPassRow, NinjaStore, StoreWriteError } from '@exile-workbench/store';
import { z } from 'zod';

const FIXTURES = 'packages/pricing/src/ninja/fixtures/';

type NinjaPassInsert = Parameters<NinjaStore['insertPass']>[0];

export type InsertAnswer = Result<{ id: number }, StoreWriteError>;

/**
 * S37 R11: a Currency answer quoted in exalted, the hand-written fixture with its divine row at `divineRow` and a
 * matching `core.rates.divine`, archived in its own durable archive.
 */
export const exaltedCurrencyAnswer = (o: {
  readonly divineRow: number;
  readonly wallMs: number;
}) => {
  const parsed = parseJson(
    readFixture(`${FIXTURES}poe2-exchange-currency-exalted.json`),
    NinjaExchangeOverviewSchema,
    'exalted',
  );
  if (!parsed.ok) {
    throw new Error('the exalted fixture does not parse');
  }
  const overview = {
    ...parsed.value,
    core: { ...parsed.value.core, rates: { chaos: 0.025, divine: 1 / o.divineRow } },
    lines: parsed.value.lines.map((l) =>
      l.id === 'divine' ? { ...l, primaryValue: o.divineRow } : l,
    ),
  };
  const body = JSON.stringify(overview);
  const ref = durableArchive().append(body);
  return { type: 'Currency', body, overview, ref, wallMs: o.wallMs } as const;
};

/** An archive whose every append is durable once it answers: the refs a row may point at (R10). */
export const durableArchive = () => {
  const durable: ArchiveRef[] = [];
  const state = { offset: 0 };
  const append = (body: string): ArchiveRef => {
    const ref = {
      file: 'archive/poe2/ninja/2026-10-28.jsonl',
      offset: state.offset,
      length: Buffer.byteLength(body),
    };
    state.offset += ref.length + 1;
    durable.push(ref);
    return ref;
  };
  return { durable, append };
};

export type ScriptStep = InsertAnswer | 'never' | 'manual';

/**
 * A store whose `insertPass` answers by script ('never' = a write whose fsync never returns, 'manual' = one the test
 * settles through `settleManual`); only committed rows are visible.
 */
export const fakeStore = (script: readonly ScriptStep[]) => {
  const inserts: NinjaPassInsert[] = [];
  const committed: NinjaPassRow[] = [];
  const manual: ((answer: InsertAnswer) => void)[] = [];
  const settleManual = (answer: InsertAnswer): void => {
    const resolve = manual.shift();
    if (resolve === undefined) {
      throw new Error('no manual insertPass in flight');
    }
    resolve(answer);
  };
  const store = {
    insertPass: async (row: NinjaPassInsert): Promise<InsertAnswer> => {
      inserts.push(row);
      const answer = script[inserts.length - 1] ?? 'never';
      if (answer === 'never') {
        return new Promise<InsertAnswer>(() => undefined);
      }
      if (answer === 'manual') {
        return new Promise<InsertAnswer>((resolve) => {
          manual.push((settled) => {
            if (settled.ok) {
              committed.push({ ...row, id: settled.value.id });
            }
            resolve(settled);
          });
        });
      }
      if (answer.ok) {
        committed.push({ ...row, id: answer.value.id });
      }
      return Promise.resolve(answer);
    },
    newest: (_league: string, n: number): Result<NinjaPassRow[], never> => ({
      ok: true,
      value: committed.toReversed().slice(0, n),
    }),
  };
  return { store, inserts, committed, settleManual };
};

/** The types whose recorded body is a file of its own; the rest come from the kinds fixture. */
const OWN_FILES: Readonly<Partial<Record<NinjaExchangeType, string>>> = {
  Currency: 'poe2-exchange-currency.json',
  UncutGems: 'poe2-exchange-uncut-gems.json',
  LineageSupportGems: 'poe2-exchange-lineage-support-gems.json',
} as const;

type Kit = {
  readonly league: LeagueId;
  readonly wallMs: number;
  readonly append: (body: string) => ArchiveRef;
};

const kinds = (): Readonly<Record<string, unknown>> => {
  const parsed = parseJson(
    readFixture(`${FIXTURES}poe2-exchange-kinds.json`),
    z.record(z.string(), z.unknown()),
    'kinds',
  );
  return parsed.ok ? parsed.value : {};
};

/** The recorded body of `type`, or `{"lines":[]}` for a kind no fixture holds (Verisium, Forgemarks). */
const bodyOf = (type: NinjaExchangeType, recorded: Readonly<Record<string, unknown>>): string => {
  const file = OWN_FILES[type];
  if (file !== undefined) {
    return readFixture(`${FIXTURES}${file}`);
  }
  const kind = recorded[type];
  return kind === undefined ? '{"lines":[]}' : JSON.stringify(kind);
};

const exchangeAnswer = (kit: Kit, type: NinjaExchangeType, body: string) => {
  const overview = parseJson(body, NinjaExchangeOverviewSchema, type);
  if (!overview.ok) {
    throw new Error(`${type} does not parse`);
  }
  return { type, body, overview: overview.value, ref: kit.append(body), wallMs: kit.wallMs };
};

const flasksAnswer = (kit: Kit) => {
  const body = readFixture(`${FIXTURES}poe2-stash-unique-flasks.json`);
  const overview = parseJson(body, NinjaStashOverviewSchema, 'UniqueFlasks');
  if (!overview.ok) {
    throw new Error('the flasks fixture does not parse');
  }
  const type = 'UniqueFlasks' as const;
  return { type, body, overview: overview.value, ref: kit.append(body), wallMs: kit.wallMs };
};

/** Every exchange type answered, UniqueFlasks answered, UniqueJewels given up. */
export const fullPass = (kit: Kit) => {
  const recorded = kinds();
  const answers = [
    ...NINJA_EXCHANGE_TYPES.map((type) => exchangeAnswer(kit, type, bodyOf(type, recorded))),
    flasksAnswer(kit),
  ];
  return { league: kit.league, answers, missing: ['UniqueJewels'] as const };
};

/** An earlier row whose prices read at `divineChaos` chaos per divine: a v1 table, as M1 stored it. */
export const earlierRow = (o: {
  readonly league: LeagueId;
  readonly id: number;
  readonly divineChaos: number;
  readonly wallMs: number;
  readonly currencySha256: string;
}): NinjaPassRow => ({
  id: o.id,
  league: o.league,
  ts: o.wallMs - o.id * 3_600_000,
  first_download_ms: o.wallMs - o.id * 3_600_000,
  currency_sha256: o.currencySha256,
  divine_chaos: o.divineChaos,
  exalted_per_divine: 761.1,
  types: '["Currency"]',
  missing: '[]',
  parts: '{}',
  prices_v: 1,
  prices: JSON.stringify({
    v: 1,
    divineChaos: o.divineChaos,
    exaltedPerDivine: 761.1,
    exaltedChaos: o.divineChaos / 761.1,
    byTradeId: { chaos: 1, divine: o.divineChaos, exalted: o.divineChaos / 761.1 },
    lines: {},
    readTypes: ['Currency'],
    currencySha256: o.currencySha256,
  }),
  payload: '',
});
