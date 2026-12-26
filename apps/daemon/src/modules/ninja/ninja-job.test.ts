// @layer unit. S8 Task 18 (R4, R9, R15, R16, R27, R28, R31, AC4, AC18, AC33): the composed ninja job on a fake monotonic clock, a seeded rng and instant answers.
// S17 R1, R3 (AC3): a click fill asks the 15 exchange types, the next pass all 23 at background.
import { createHash } from 'node:crypto';
import {
  LeagueIdSchema,
  NINJA_EXCHANGE_TYPES,
  NINJA_TYPES,
  NinjaPriceTableSchema,
  type LeagueId,
  type Result,
} from '@exile-workbench/contracts';
import type { NinjaPassRow, NinjaStore } from '@exile-workbench/store';
import type { TransportFailure, TransportRequest, TransportResponse } from '@exile-workbench/trade';
import type { InProcessSpec, M2Job } from '@exile-workbench/workers';
import { createJob } from '@exile-workbench/workers';
import { describe, expect, it } from 'vitest';
import { fakeClock, gapsOf, mostPerWindow, seeded } from '../../job-clock.testing.ts';
import { createNinjaJob } from './ninja-job.ts';
import { HOUR_MS, MONO0, SHA, WALL0 } from './ninja-job.testkit.ts';

const LEAGUE = LeagueIdSchema.parse('Forbidden Rites');

const SEEDS = Array.from({ length: 20 }, (_, i) => 1 + i * 7919);

const CURRENCY_BODY = JSON.stringify({
  core: { primary: 'divine', rates: { chaos: 10.67, exalted: 761.1 } },
  lines: [{ id: 'chaos', primaryValue: 0.0937 }],
  items: [{ id: 'chaos', name: 'Chaos Orb' }],
});
const EMPTY_BODY = JSON.stringify({ lines: [] });

const PRICES = JSON.stringify(
  NinjaPriceTableSchema.parse({
    v: 1,
    divineChaos: 10,
    exaltedPerDivine: 500,
    exaltedChaos: 0.02,
    byTradeId: { chaos: 1, divine: 10, exalted: 0.02 },
    lines: {},
    readTypes: [...NINJA_EXCHANGE_TYPES],
    currencySha256: SHA,
  }),
);

type Sent = Result<TransportResponse, TransportFailure>;

const storedRow = (id: number, firstDownloadMs: number): NinjaPassRow => ({
  id,
  league: LEAGUE,
  ts: firstDownloadMs,
  first_download_ms: firstDownloadMs,
  currency_sha256: SHA,
  divine_chaos: 10,
  exalted_per_divine: 500,
  types: '[]',
  missing: '[]',
  parts: '{}',
  prices_v: 1,
  prices: PRICES,
  payload: '{}',
});

const typeOf = (req: TransportRequest): string =>
  new URL(req.path, 'https://x').searchParams.get('type') ?? '';

const answerOf = (body: string, status = 200): Sent => ({
  ok: true,
  value: {
    status,
    headers: { 'content-type': 'application/json' },
    body: new TextEncoder().encode(body),
  },
});

// ctx.jobs.define for a test: the engine on the test's clock, its stop settling once `settles` does (R14).
const defineOn =
  (deps: Parameters<typeof createJob>[1], settles: Promise<unknown> = Promise.resolve()) =>
  (spec: InProcessSpec): M2Job => {
    const job = createJob(spec, deps);
    const stop = async (): Promise<void> => {
      job.stop();
      await settles;
    };
    return { ...job, stop };
  };

type Rig = {
  readonly job: ReturnType<typeof createNinjaJob>;
  readonly advance: (ms: number) => Promise<void>;
  readonly now: () => number;
  /** The wall clock now. */
  readonly wallNow: () => number;
  /** Shifts the wall clock by `ms` (negative = a step back). */
  readonly stepWall: (ms: number) => void;
  readonly sends: { readonly type: string; readonly monoMs: number }[];
  /** The priority of every acquire, in order. */
  readonly priorities: string[];
  readonly inserts: () => number;
  /** What the job reads per tick: the league and PoE2 presence. */
  readonly world: { league: LeagueId | null; gameRunning: boolean | null };
  readonly logs: Readonly<Record<string, unknown>>[];
};

const rig = (o: {
  readonly seed: number;
  /** The stored row's `first_download_ms`, null = no stored pass. */
  readonly storedMs: number | null;
  /** A scripted failure: the nth send (1-based) answers 500. */
  readonly failSend?: number;
  /** Every type but Currency answers 500. */
  readonly failOthers?: true;
  /** Every send answers 500. */
  readonly failAll?: true;
  /** When the job's own stop settles (R14); at once by default. */
  readonly jobStop?: Promise<unknown>;
  /** Whether poe.ninja knows the league now: while false Currency answers 200 with no lines. Default always. */
  readonly ninjaKnows?: () => boolean;
}): Rig => {
  const fake = fakeClock(MONO0);
  const world: Rig['world'] = { league: LEAGUE, gameRunning: true };
  const logs: Readonly<Record<string, unknown>>[] = [];
  const wall = { shift: 0 };
  const wallMs = (): number => WALL0 + (fake.clock.now() - MONO0) + wall.shift;
  const rows: NinjaPassRow[] = o.storedMs === null ? [] : [storedRow(1, o.storedMs)];
  const store: Pick<NinjaStore, 'insertPass' | 'newest'> = {
    newest: (_league, n) => ({ ok: true, value: rows.toSorted((a, b) => b.id - a.id).slice(0, n) }),
    insertPass: async (row) => {
      const id = rows.length + 1;
      rows.push({ ...row, id });
      return Promise.resolve({ ok: true, value: { id } });
    },
  };
  const sends: { type: string; monoMs: number }[] = [];
  const priorities: string[] = [];
  const archived = { n: 0 };
  const rng = seeded(o.seed);
  const job = createNinjaJob({
    notBeforeMs: () => null,
    independentRate: null,
    define: defineOn({ clock: fake.clock, wallMs, rng }, o.jobStop),
    clock: fake.clock,
    wallMs,
    rng,
    league: () => world.league,
    enabled: () => true,
    gameRunning: () => world.gameRunning,
    acquire: async (req) => {
      priorities.push(req.priority);
      return Promise.resolve({ kind: 'granted' });
    },
    observe: () => undefined,
    transport: {
      identity: { id: 'own', account: null, exit: 'direct' },
      send: async (req) => {
        const type = typeOf(req);
        sends.push({ type, monoMs: fake.clock.now() });
        const known = o.ninjaKnows?.() ?? true;
        const body = type === 'Currency' && known ? CURRENCY_BODY : EMPTY_BODY;
        const fails =
          o.failAll === true ||
          sends.length === o.failSend ||
          (o.failOthers === true && type !== 'Currency');
        return Promise.resolve(answerOf(body, fails ? 500 : 200));
      },
    },
    archive: {
      appendAnswer: async () => {
        archived.n += 1;
        return Promise.resolve({
          ok: true,
          value: { file: 'ninja/x.jsonl', offset: archived.n, length: 1 },
        });
      },
    },
    store,
    newId: () => `id-${String(archived.n)}`,
    logger: { info: (f) => logs.push(f), warn: (f) => logs.push(f) },
  });
  return {
    job,
    advance: fake.advance,
    now: fake.clock.now,
    wallNow: wallMs,
    stepWall: (ms) => {
      wall.shift += ms;
    },
    sends,
    priorities,
    inserts: () => rows.length - (o.storedMs === null ? 0 : 1),
    world,
    logs,
  };
};

/** The log lines from the first `ninja.pass-dropped` of `why` on, events and their fields. */
const fromDrop = (logs: Rig['logs'], why: string): Rig['logs'] => {
  const at = logs.findIndex((l) => l['event'] === 'ninja.pass-dropped' && l['why'] === why);
  if (at < 0) {
    throw new Error(`no pass dropped for ${why}: ${JSON.stringify(logs)}`);
  }
  return logs.slice(at);
};

const CURRENCY_SHA256 = createHash('sha256').update(CURRENCY_BODY, 'utf8').digest('hex');

/** A job whose Currency answered (held) and whose other types fail: the pass stays under way. */
const heldRig = async (): Promise<Rig & { readonly heldAtWallMs: number }> => {
  const r = rig({ seed: SEEDS[0] ?? 1, storedMs: null, failOthers: true });
  r.job.start();
  await r.advance(30_000);
  const currency = r.sends.find((s) => s.type === 'Currency');
  if (currency === undefined) {
    throw new Error('the first tick sent no Currency');
  }
  return { ...r, heldAtWallMs: WALL0 + (currency.monoMs - MONO0) };
};

describe('ninja job', () => {
  it('20 seeded fills at click with instant answers hold at most 3 downloads in a rolling 60000 ms, ask the 15 exchange types only and store within 420000 ms, and the next pass runs at background with 61000 ms gaps and spans at most 2200000 ms', async () => {
    for (const seed of SEEDS) {
      const r = rig({ seed, storedMs: null });
      r.job.start();
      await r.advance(420_000);
      const fillSends = r.sends.slice(0, NINJA_EXCHANGE_TYPES.length);
      const fill = fillSends.map((s) => s.monoMs);
      expect(fillSends.map((s) => s.type)).toStrictEqual([...NINJA_EXCHANGE_TYPES]);
      expect(mostPerWindow(fill)).toBeLessThanOrEqual(3);
      expect(Math.max(...fill) - MONO0).toBeLessThanOrEqual(420_000);
      expect(r.inserts()).toBe(1);
      expect(r.priorities.slice(0, NINJA_EXCHANGE_TYPES.length)).toStrictEqual(
        NINJA_EXCHANGE_TYPES.map(() => 'click'),
      );

      // The stored fill asked no unique type: the next pass runs at background over all 23 (S17 R1).
      await r.advance(2_200_000);
      const next = r.sends.slice(NINJA_EXCHANGE_TYPES.length);
      const stamps = next.map((s) => s.monoMs);
      expect(next.map((s) => s.type)).toStrictEqual([...NINJA_TYPES]);
      expect(r.priorities.slice(NINJA_EXCHANGE_TYPES.length)).toStrictEqual(
        NINJA_TYPES.map(() => 'background'),
      );
      expect(Math.min(...gapsOf(stamps))).toBeGreaterThanOrEqual(61_000);
      expect(Math.max(...stamps) - Math.min(...stamps)).toBeLessThanOrEqual(2_200_000);
      expect(r.inserts()).toBe(2);
      await r.job.stop();
    }
  });
  it('a wall clock step back of 2 h mid-hold leaves the 300000 ms hold and the 61000 ms spacing unchanged', async () => {
    for (const seed of SEEDS.slice(0, 5)) {
      // A Currency failure holds the pass 300000 ms of monotonic time.
      const held = rig({ seed, storedMs: null, failSend: 1 });
      held.job.start();
      await held.advance(30_000);
      expect(held.sends).toHaveLength(1);
      const failedAt = held.sends[0]?.monoMs ?? 0;
      held.stepWall(-2 * HOUR_MS);
      await held.advance(failedAt + 299_999 - held.now());
      expect(held.sends).toHaveLength(1);
      await held.advance(failedAt + 300_000 + 39_000 - held.now());
      expect(held.sends.map((s) => s.type)[1]).toBe('Currency');
      const retriedAt = held.sends[1]?.monoMs ?? 0;
      expect(retriedAt - failedAt).toBeGreaterThanOrEqual(300_000);
      expect(retriedAt - failedAt).toBeLessThanOrEqual(339_000);
      await held.job.stop();

      // A pass 2.5 h old refreshes at background; 2 h back it is 0.5 h old and the pass goes on.
      const spaced = rig({ seed, storedMs: WALL0 - 9_000_000 });
      spaced.job.start();
      await spaced.advance(30_000);
      expect(spaced.sends).toHaveLength(1);
      const firstAt = spaced.sends[0]?.monoMs ?? 0;
      spaced.stepWall(-2 * HOUR_MS);
      await spaced.advance(firstAt + 60_999 - spaced.now());
      expect(spaced.sends).toHaveLength(1);
      await spaced.advance(firstAt + 61_000 + 39_000 - spaced.now());
      expect(spaced.sends).toHaveLength(2);
      await spaced.advance(2_200_000);
      const stamps = spaced.sends.map((s) => s.monoMs);
      expect(stamps).toHaveLength(NINJA_TYPES.length);
      expect(Math.min(...gapsOf(stamps))).toBeGreaterThanOrEqual(61_000);
      expect(spaced.inserts()).toBe(1);
      await spaced.job.stop();
    }
  });

  // Release-day rehearsal: the user switches to a new league poe.ninja does not list yet. Amendment 11.12.2026 (S8 R27
  // amendment, approved): with no stored pass its empty Currency answers do not stand the job down, so the rates
  // reach the price checks within one pass hold plus one tick (339000 ms in the first hour) of poe.ninja listing it.
  it('a new league poe.ninja lists 20 min after the switch: empty Currency answers stand nothing down, price-check reads find the held rates within 339000 ms of the listing, and the fill stores', async () => {
    const listed = { now: false };
    const r = rig({ seed: SEEDS[0] ?? 1, storedMs: null, ninjaKnows: () => listed.now });
    r.job.start();
    await r.advance(20 * 60_000);

    const currencySends = (): number => r.sends.filter((s) => s.type === 'Currency').length;
    expect(currencySends()).toBeGreaterThanOrEqual(4);
    expect(r.job.status().standDownUntilMs).toBeNull();

    listed.now = true;
    const listedAt = r.now();
    // Price checks read the view every minute until the rates serve.
    const served = { atMs: Number.POSITIVE_INFINITY };
    for (let minute = 0; minute < 10 && served.atMs === Number.POSITIVE_INFINITY; minute += 1) {
      if (r.job.view(LEAGUE).kind === 'ready') {
        served.atMs = r.now();
      }
      await r.advance(60_000);
    }
    expect(served.atMs - listedAt).toBeLessThanOrEqual(339_000 + 60_000);

    await r.advance(420_000);
    expect(r.inserts()).toBe(1);
    await r.job.stop();
  });

  it('two view reads with no servable pass share one tick: one Currency send', async () => {
    const r = rig({ seed: SEEDS[0] ?? 1, storedMs: null });
    expect(r.job.view(LEAGUE)).toMatchObject({ kind: 'missing' });
    expect(r.job.view(LEAGUE)).toMatchObject({ kind: 'missing' });
    await r.advance(0);
    expect(r.sends.filter((s) => s.type === 'Currency')).toHaveLength(1);
    expect(r.job.status().lastOutcome).not.toBeNull();
    await r.job.stop();
  });

  it("the module's stop settles only after the job's stop settles", async () => {
    const jobStop = Promise.withResolvers<undefined>();
    const r = rig({ seed: SEEDS[0] ?? 1, storedMs: WALL0, jobStop: jobStop.promise });
    const settled = { stop: false };
    const stopping = r.job.stop().then(() => {
      settled.stop = true;
    });
    await r.advance(0);
    expect(settled.stop).toBe(false);
    jobStop.resolve(undefined);
    await stopping;
    expect(settled.stop).toBe(true);
  });

  describe('a dropped pass drops its held Currency rates and logs them (R15, R31)', () => {
    const heldLine = (wallMs: number) => ({
      event: 'ninja.held-dropped',
      league: LEAGUE,
      downloadedMs: wallMs,
      bodySha256: CURRENCY_SHA256,
    });

    it('interest lapsed: presence closes with no read', async () => {
      // No view read: the game alone kept the league of interest.
      const r = await heldRig();
      r.world.gameRunning = false;
      await r.advance(300_000);
      const dropped = fromDrop(r.logs, 'interest-lapsed');
      expect(dropped[1]).toStrictEqual(heldLine(r.heldAtWallMs));
      expect(r.job.view(LEAGUE)).toMatchObject({ kind: 'missing' });
      await r.job.stop();
    });

    it('league changed: the old league serves no held rates', async () => {
      const r = await heldRig();
      r.world.league = LeagueIdSchema.parse('Standard');
      await r.advance(300_000);
      expect(fromDrop(r.logs, 'league-changed')[1]).toStrictEqual(heldLine(r.heldAtWallMs));
      expect(r.job.view(LEAGUE)).toMatchObject({ kind: 'missing' });
      await r.job.stop();
    });

    it('league gone: no league configured', async () => {
      const r = await heldRig();
      r.world.league = null;
      await r.advance(300_000);
      expect(fromDrop(r.logs, 'league-changed')[1]).toStrictEqual(heldLine(r.heldAtWallMs));
      await r.job.stop();
    });

    it('pass too long: an hour since its first grant', async () => {
      const r = await heldRig();
      // The failing types stand the job down 1 h: the first tick after it finds the pass too long.
      await r.advance(2 * 3_600_000);
      // The pass re-downloaded Currency after its failures: the held body is the newest of them.
      const dropped = fromDrop(r.logs, 'pass-too-long')[1];
      const currencyWalls = r.sends
        .filter((s) => s.type === 'Currency')
        .map((s) => WALL0 + (s.monoMs - MONO0));
      expect(currencyWalls).toContain(dropped?.['downloadedMs']);
      expect(dropped).toStrictEqual(heldLine(Number(dropped?.['downloadedMs'])));
      expect(dropped?.['downloadedMs']).toBeGreaterThan(r.heldAtWallMs);
      await r.job.stop();
    });

    it('stopped', async () => {
      const r = await heldRig();
      await r.job.stop();
      expect(fromDrop(r.logs, 'stopped')[1]).toStrictEqual(heldLine(r.heldAtWallMs));
      expect(r.job.view(LEAGUE)).toMatchObject({ kind: 'missing' });
    });
  });

  describe('passAgeMs follows PoE2 presence, not the ticks (R9, R33, AC38)', () => {
    it('PoE2 running with no read keeps the league of interest through a 3600000 ms stand-down', async () => {
      // Every send fails: three failed ticks stand the job down for an hour with no tick.
      const r = rig({ seed: SEEDS[0] ?? 1, storedMs: WALL0 - 2 * HOUR_MS, failAll: true });
      r.job.start();
      await r.advance(30_000);
      const first = r.sends[0]?.monoMs;
      if (first === undefined) {
        throw new Error('the first tick sent nothing');
      }
      const ages: { at: number; age: number | null }[] = [];
      const stoodDown = { seen: false };
      for (let minute = 1; minute <= 80; minute += 1) {
        await r.advance(60_000);
        stoodDown.seen ||= r.job.status().standDownUntilMs !== null;
        ages.push({ at: r.now() - first, age: r.job.passAgeOf(LEAGUE) });
      }
      expect(stoodDown.seen).toBe(true);
      expect(ages.filter((a) => a.age !== a.at)).toStrictEqual([]);
      await r.job.stop();
    });

    it('interest stops when PoE2 closes and the closed time is not counted', async () => {
      const r = rig({ seed: SEEDS[0] ?? 1, storedMs: WALL0 });
      r.job.start();
      await r.advance(30_000);
      await r.advance(600_000);
      const runningAge = r.job.passAgeOf(LEAGUE);
      expect(runningAge).not.toBeNull();
      r.world.gameRunning = false;
      expect(r.job.passAgeOf(LEAGUE)).toBeNull();
      await r.advance(HOUR_MS);
      expect(r.job.passAgeOf(LEAGUE)).toBeNull();
      // A read reopens interest: the sum holds the running span, not the closed hour.
      r.job.view(LEAGUE);
      expect(r.job.passAgeOf(LEAGUE)).toBe(runningAge);
      await r.job.stop();
    });
  });
});
