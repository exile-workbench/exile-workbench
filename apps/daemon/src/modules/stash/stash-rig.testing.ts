// Test rig (S29 Task 11): the stash tick over a real test store and the real PoE1 client on a scripted transport that
// answers the synthetic 4-tab stash.
import {
  LeagueIdSchema,
  parseJson,
  StashItemsAnswerSchema,
  type JsonObject,
  type LeagueId,
  type StashItemsAnswer,
} from '@exile-workbench/contracts';
import type { StashItemRow, StashSnapshotRow, StashTabRow } from '@exile-workbench/store';
import { createTestStore, type TestStore } from '@exile-workbench/store/testing';
import {
  createTradeClient,
  type BankRequest,
  type TradeTransport,
  type TransportResponse,
} from '@exile-workbench/trade';
import { fakeClientDeps, gameHarness, tapeAnswer } from '@exile-workbench/trade/testing';
import type { TickOutcome, Trigger } from '@exile-workbench/workers';
import { migrationFolders } from '../../migration-folders.ts';
import { settleStore } from '../../store-drive.testing.ts';
import { stashTick, type StashTickDeps } from './tick.ts';

const TAPES = 'packages/trade/src/client/fixtures/poe1';
export const NOW = 1_796_040_000_000;
export const ACCOUNT = 'Seller1#0001';
export const leagueOf = (): LeagueId => LeagueIdSchema.parse('Mercenaries');
/** The listed tabs' ids: 0 Currency, 1 Maps, 2 the NormalStash one, 3 the quad. */
export const TABS = ['a'.repeat(64), 'b'.repeat(64), 'c'.repeat(64), 'd'.repeat(64)] as const;

export const answerOf = (body: StashItemsAnswer): TransportResponse => ({
  status: 200,
  headers: { 'content-type': 'application/json' },
  body: new TextEncoder().encode(JSON.stringify(body)),
});

const listTape = (): TransportResponse => tapeAnswer(`${TAPES}/stash-list-4tabs.json`);

const bodyOf = (response: TransportResponse): StashItemsAnswer => {
  const text = new TextDecoder().decode(response.body);
  const parsed = parseJson(text, StashItemsAnswerSchema, 'stash tape');
  if (!parsed.ok) {
    throw new Error('a stash tape does not parse');
  }
  return parsed.value;
};

/** The four listed tabs. */
export const listedTabs = (): NonNullable<StashItemsAnswer['tabs']> =>
  bodyOf(listTape()).tabs ?? [];

/** The answer with the tab list beside its items, as `tabs=1` gives it. */
const withList = (body: StashItemsAnswer): TransportResponse =>
  answerOf({ ...body, tabs: listedTabs() });

/** GGG's rate-limit answer. */
export const tooMany = (): TransportResponse => tapeAnswer(`${TAPES}/poe1-429.json`);

type Answers = Map<string, TransportResponse>;

const fourTabs = (): Answers =>
  new Map([
    ['0', listTape()],
    ['1', withList(bodyOf(tapeAnswer(`${TAPES}/stash-tab-1.json`)))],
    ['2', withList({ numTabs: 4, items: [] })],
    ['3', withList(bodyOf(tapeAnswer(`${TAPES}/stash-tab-3.json`)))],
  ]);

const queryOf = (path: string): URLSearchParams => new URLSearchParams(path.split('?')[1] ?? '');

/** The PoE1 client answering each tab index from `answers`, `onSend` seeing each index first. */
export const clientRig = (guard: (inner: TradeTransport) => TradeTransport) => {
  const answers = fourTabs();
  const hooks: { onSend: (tabIndex: string) => void } = { onSend: () => undefined };
  const { transport, bank, archive, clock } = gameHarness('poe1', async (request) => {
    const tabIndex = queryOf(request.path).get('tabIndex') ?? '';
    hooks.onSend(tabIndex);
    const value = answers.get(tabIndex) ?? withList({ numTabs: 4, items: [] });
    return Promise.resolve({ ok: true, value });
  });
  const guarded = { ...guard(transport), calls: transport.calls };
  const client = createTradeClient(fakeClientDeps({ transport: guarded, bank, archive, clock }), {
    game: 'poe1',
  });
  /** Each send as `<tabs>:<tabIndex>`. */
  const sent = (): readonly string[] =>
    transport.calls.map(({ path }) => {
      const query = queryOf(path);
      return `${query.get('tabs') ?? ''}:${query.get('tabIndex') ?? ''}`;
    });
  return { client, answers, hooks, requests: bank.requests, sent };
};

const rowsOf = <T>(
  read: { readonly ok: true; readonly value: readonly T[] } | { readonly ok: false },
) => (read.ok ? read.value : []);

type Rig = {
  readonly test: TestStore;
  readonly answers: Answers;
  readonly hooks: { onSend: (tabIndex: string) => void };
  readonly requests: readonly BankRequest[];
  readonly sent: () => readonly string[];
  readonly time: { now: number };
  readonly logs: readonly Readonly<Record<string, unknown>>[];
  readonly events: readonly { readonly kind: string; readonly data: JsonObject }[];
  readonly tick: (trigger?: Trigger) => Promise<TickOutcome>;
  readonly tabs: () => readonly StashTabRow[];
  readonly snapshots: () => readonly StashSnapshotRow[];
  readonly items: (id: number) => readonly StashItemRow[];
  readonly setTracked: (id: string, tracked: StashTabRow['tracked']) => Promise<void>;
};

export const stashRig = (
  opened: TestStore[],
  o: {
    readonly deps?: Partial<StashTickDeps>;
    readonly guard?: (inner: TradeTransport) => TradeTransport;
  } = {},
): Rig => {
  const test = createTestStore({ folders: migrationFolders(), now: NOW });
  opened.push(test);
  const { stash } = test.store;
  const { client, ...trade } = clientRig(o.guard ?? ((inner) => inner));
  const time: { now: number } = { now: NOW };
  const logs: Readonly<Record<string, unknown>>[] = [];
  const events: { readonly kind: string; readonly data: JsonObject }[] = [];
  const log = (fields: Readonly<Record<string, unknown>>): void => {
    logs.push(fields);
  };
  const run = stashTick({
    store: stash,
    stashTabs: () => client.stashTabs,
    ninja: () => null,
    enabled: () => true,
    onlyWhilePoe1Runs: () => false,
    league: leagueOf,
    account: () => ACCOUNT,
    presence: () => ({ running: null, reportedAtMs: null }),
    clock: { nowMs: () => time.now },
    log: { info: log, warn: log },
    publish: (kind, data) => {
      events.push({ kind, data });
    },
    ...o.deps,
  });
  return {
    ...trade,
    ...{ test, time, logs, events },
    tick: async (trigger) =>
      settleStore(test.mono, run(new AbortController().signal, trigger ?? 'schedule')),
    tabs: () => rowsOf(stash.tabs(leagueOf())),
    snapshots: () => rowsOf(stash.snapshots(leagueOf(), null, 100)),
    items: (id) => rowsOf(stash.items(id, null, 500)),
    setTracked: async (id, tracked) => {
      await settleStore(test.mono, stash.setTracked(leagueOf(), id, tracked));
    },
  };
};
