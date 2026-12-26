// Test kit of the composed ninja job tests: one job over a fake store, a fake monotonic clock, a seeded rng and scripted
// poe.ninja answers (S8, S37 R11). Test code only: nothing in the module imports it.
import type { LeagueId, Result } from '@exile-workbench/contracts';
import type { NinjaPassRow, NinjaStore } from '@exile-workbench/store';
import type { TransportFailure, TransportRequest, TransportResponse } from '@exile-workbench/trade';
import { createJob, type InProcessSpec, type M2Job } from '@exile-workbench/workers';
import { fakeClock, seeded } from '../../job-clock.testing.ts';
import { createNinjaJob } from './ninja-job.ts';

export const WALL0 = 1_800_000_000_000;
export const MONO0 = 50_000_000;
export const HOUR_MS = 3_600_000;
export const SHA = 'e36aedc27fe80e8dd151923d12b4422ad8a89b23d4938d9cf3e097f64f2c02e1';
/** An exchange overview with no lines: poe.ninja's answer for a league or type it does not list. */
export const emptyBody = (): string => JSON.stringify({ lines: [] });

const typeOf = (req: TransportRequest): string =>
  new URL(req.path, 'https://x').searchParams.get('type') ?? '';

const answerOf = (body: string, status: number): Result<TransportResponse, TransportFailure> => ({
  ok: true,
  value: { status, headers: {}, body: new TextEncoder().encode(body) },
});

/** ctx.jobs.define for a test: the engine on the test's clock, its stop settled at once. */
const defineOn =
  (deps: Parameters<typeof createJob>[1]) =>
  (spec: InProcessSpec): M2Job => {
    const job = createJob(spec, deps);
    const stop = async (): Promise<void> => {
      job.stop();
      await Promise.resolve();
    };
    return { ...job, stop };
  };

/** An archive line's place. */
const refAt = (offset: number) => ({ file: 'ninja/x.jsonl', offset, length: 1 });

/** A fake pass store over 
ows, newest first. */
const storeOver = (rows: NinjaPassRow[]): Pick<NinjaStore, 'insertPass' | 'newest'> => ({
  newest: (_league, n) => ({ ok: true, value: rows.toSorted((a, b) => b.id - a.id).slice(0, n) }),
  insertPass: async (row) => {
    rows.push({ ...row, id: rows.length + 1 });
    return Promise.resolve({ ok: true, value: { id: rows.length } });
  },
});

/** One scripted answer: its body, and its status (200 when absent). */
type Answer = { readonly body: string; readonly status?: number };

/**
 * A job over a fake store holding `history`, answering each type with `answer(type)`, or from `bodies` (an empty
 * overview otherwise). `sends` holds every send's monotonic stamp, `currencyAt` the Currency sends'.
 */
export const jobRig = (o: {
  readonly league: LeagueId;
  readonly history: readonly NinjaPassRow[];
  readonly bodies?: Readonly<Record<string, string>>;
  readonly answer?: (type: string) => Answer;
  readonly independentRate?: () => number | null;
  readonly seed?: number;
  /** S16 A16: the league epoch, null = none (the default). */
  readonly notBeforeMs?: () => number | null;
}) => {
  const fake = fakeClock(MONO0);
  const wallMs = (): number => WALL0 + (fake.clock.now() - MONO0);
  const rows = [...o.history];
  const logs: Readonly<Record<string, unknown>>[] = [];
  const sends: number[] = [];
  const currencyAt: number[] = [];
  const store = storeOver(rows);
  const answer =
    o.answer ?? ((type: string): Answer => ({ body: o.bodies?.[type] ?? emptyBody() }));
  const rng = seeded(o.seed ?? 1);
  const job = createNinjaJob({
    notBeforeMs: o.notBeforeMs ?? (() => null),
    define: defineOn({ clock: fake.clock, wallMs, rng }),
    clock: fake.clock,
    wallMs,
    rng,
    league: () => o.league,
    enabled: () => true,
    gameRunning: () => true,
    acquire: async () => Promise.resolve({ kind: 'granted' }),
    observe: () => undefined,
    transport: {
      identity: { id: 'own', account: null, exit: 'direct' },
      send: async (req) => {
        const type = typeOf(req);
        sends.push(fake.clock.now());
        if (type === 'Currency') {
          currencyAt.push(fake.clock.now());
        }
        const { body, status } = answer(type);
        return Promise.resolve(answerOf(body, status ?? 200));
      },
    },
    archive: { appendAnswer: async () => Promise.resolve({ ok: true, value: refAt(logs.length) }) },
    store,
    newId: () => 'id',
    logger: { info: (f) => logs.push(f), warn: (f) => logs.push(f) },
    independentRate: o.independentRate ?? null,
  });
  return {
    job,
    advance: fake.advance,
    now: fake.clock.now,
    logs,
    sends,
    currencyAt,
    inserted: () => rows.slice(o.history.length),
  };
};
