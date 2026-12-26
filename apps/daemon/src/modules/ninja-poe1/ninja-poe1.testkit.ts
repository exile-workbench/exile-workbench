// Test kit of the ninja-poe1 tests: a hand-set monotonic clock, a scripted poe.ninja transport and bank, a recording
// archive and a scripted PoE1 ninja store (S23). Test code only: nothing in the module imports it.
import { createHash } from 'node:crypto';
import { readFixture } from '@exile-workbench/config/testing';
import { LeagueIdSchema, parseJsonText, type LeagueId } from '@exile-workbench/contracts';
import type { ArchiveAnswer, NinjaPassRow, NinjaStore } from '@exile-workbench/store';
import type {
  BankRequest,
  Grant,
  MonotonicClock,
  TradeTransport,
  TransportFailure,
  TransportRequest,
  TransportResponse,
} from '@exile-workbench/trade';
import { createNinjaPoe1Tick, type NinjaPoe1TickDeps } from './job.ts';
import { createPoe1PassStore, poe1PassRow } from './store-pass.ts';

export const leagueOf = (): LeagueId => LeagueIdSchema.parse('Mercenaries');

export const WALL_MS = 1_800_000_000_000;

/** The recorded overview in poe.ninja's compact wire form: the fixture is stored pretty-printed (D-S23X-4). */
export const denseOf = (): string => {
  const parsed = parseJsonText(
    readFixture('packages/contracts/fixtures/ninja-poe1/dense-overview.json'),
  );
  if (!parsed.ok) {
    throw new Error('the dense fixture is no JSON');
  }
  return JSON.stringify(parsed.value);
};

type Answer =
  | { readonly kind: 'ok'; readonly status: number; readonly body: string }
  | { readonly kind: 'failure'; readonly cause: TransportFailure['cause'] };

export const ok = (body: string, status = 200): Answer => ({ kind: 'ok', status, body });

type Log = (fields: Readonly<Record<string, unknown>>) => void;

/** Each send answers the next scripted answer (the last one repeats). */
const scriptedTransport = (
  answers: readonly Answer[],
  sent: TransportRequest[],
): TradeTransport => ({
  identity: { id: 'own', account: null, exit: 'direct' },
  send: async (request) => {
    sent.push(request);
    const answer = answers[Math.min(sent.length - 1, answers.length - 1)];
    if (answer === undefined || answer.kind === 'failure') {
      const cause = answer?.cause ?? 'network';
      return Promise.resolve({
        ok: false,
        error: { kind: 'transport', cause, status: null, detail: cause, retryAfterMs: null },
      } as const);
    }
    const response: TransportResponse = {
      status: answer.status,
      headers: { 'content-type': 'application/json' },
      body: new TextEncoder().encode(answer.body),
    };
    return Promise.resolve({ ok: true, value: response } as const);
  },
});

/** A scripted ninja_passes table: each insert appends to `rows`, newest reads them back newest first. */
const scriptedStore = (rows: NinjaPassRow[]): Pick<NinjaStore, 'insertPass' | 'newest'> => ({
  insertPass: async (row) => {
    rows.push({ ...row, id: rows.length + 1 });
    return Promise.resolve({ ok: true, value: { id: rows.length } });
  },
  newest: (league, n) => ({
    ok: true,
    value: rows
      .filter((r) => r.league === league)
      .toReversed()
      .slice(0, n),
  }),
});

/** Stores the dense fixture as the pass downloaded at monotonic `atMs` (wall `WALL_MS + atMs`), without a send. */
const storeAtOf =
  (passes: ReturnType<typeof createPoe1PassStore>) =>
  async (atMs: number): Promise<boolean> =>
    passes.insert({
      ...poe1PassRow({
        league: leagueOf(),
        body: denseOf(),
        bodySha256: createHash('sha256').update(denseOf()).digest('hex'),
        wallMs: WALL_MS + atMs,
      }),
      league: leagueOf(),
    });

type PartsOptions = {
  readonly answers: readonly Answer[];
  /** A real store's `ninja` part (`createTestStore`); absent = the scripted table behind `rows`. */
  readonly store?: Pick<NinjaStore, 'insertPass' | 'newest'>;
  readonly league?: LeagueId | null;
  readonly game?: 'poe1' | 'poe2' | null;
  /** The bank's answer to each acquire; absent = granted. */
  readonly grant?: (req: BankRequest, signal: AbortSignal) => Promise<Grant>;
};

/** The tick's deps over scripted parts on `clock`, and what they recorded. */
export const tickParts = (o: PartsOptions & { readonly clock: MonotonicClock }) => {
  const sent: TransportRequest[] = [];
  const grants: BankRequest[] = [];
  const lines: ArchiveAnswer[] = [];
  const rows: NinjaPassRow[] = [];
  const logs: Readonly<Record<string, unknown>>[] = [];
  const log: Log = (fields) => {
    logs.push(fields);
  };
  const passes = createPoe1PassStore({
    store: o.store ?? scriptedStore(rows),
    logger: { warn: log },
  });
  const league = o.league === undefined ? leagueOf() : o.league;
  const deps: Omit<NinjaPoe1TickDeps, 'wake'> = {
    clock: o.clock,
    wallMs: () => WALL_MS + o.clock.now(),
    league: () => league,
    poe1Running: () => o.game === 'poe1',
    acquire: async (req, signal) => {
      grants.push(req);
      return o.grant === undefined
        ? Promise.resolve({ kind: 'granted' } as const)
        : o.grant(req, signal);
    },
    observe: () => undefined,
    transport: scriptedTransport(o.answers, sent),
    archive: {
      appendAnswer: async (_stream, answer) => {
        lines.push(answer);
        return Promise.resolve({
          ok: true,
          value: { file: 'ninja.jsonl', offset: lines.length, length: 1 },
        } as const);
      },
    },
    passes,
    newId: () => `id-${String(lines.length)}`,
    logger: { info: log, warn: log },
  };
  return { deps, passes, storeAt: storeAtOf(passes), sent, grants, lines, rows, logs };
};

/** One tick over scripted parts, or over a real store's ninja part; `run(atMs)` sets the monotonic clock and ticks once. */
export const rig = (o: PartsOptions) => {
  const clock = { at: 0 };
  const parts = tickParts({
    ...o,
    clock: { now: () => clock.at, setTimer: () => () => undefined },
  });
  const tick = createNinjaPoe1Tick({ ...parts.deps, wake: () => undefined });
  const run = async (atMs: number): Promise<string> => {
    clock.at = atMs;
    return tick.tick(new AbortController().signal);
  };
  /** A PoE1 ask of the fixture league at `atMs` through the peer's marking reader. */
  const ask = (atMs: number) => {
    clock.at = atMs;
    return tick.asked(leagueOf());
  };
  return { ...parts, run, ask, asked: tick.asked };
};
