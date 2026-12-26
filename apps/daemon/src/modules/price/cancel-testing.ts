// The cancelled-run test doubles (S6 R23a, D-172a): S2's queue as AC54 pins it, a counting fake GGG, S3's real client
// over both, and the paid ask's rig with its stop signal, log lines and a hook on each S3 call's session read.
import { fileURLToPath } from 'node:url';
import { LeagueIdSchema, type LeagueId } from '@exile-workbench/contracts';
import { ensureEe2CoreBundle } from '@exile-workbench/game-data/build';
import type { PricingInput } from '@exile-workbench/pricing';
import { runPricing } from '@exile-workbench/pricing';
import {
  createTrade2Client,
  type BankRequest,
  type Grant,
  type TradeTransport,
  type TransportRequest,
  type TransportResponse,
} from '@exile-workbench/trade';
import { archivedRates, ninjaWith } from '../../ladder-ask.testing.ts';
import { openGameData } from '../../start/game-data.ts';
import { createPaidAsk, type PaidAskDeps } from './ask.ts';
import { health, memoryStore } from './ask-testing.ts';

/** The rare belt the paid-ask tests price; a test reads it with `readFixture`. */
export const BELT_FIXTURE = 'packages/game-data/test/fixtures/poe2/tfx/belt-rare.txt';

/** The belt's text, league, PricingInput and rung-0 hash over the real GameData (a beforeAll's work: it builds the bundle). */
export const beltInput = async (
  itemText: string,
): Promise<{
  readonly itemText: string;
  readonly league: LeagueId;
  readonly input: PricingInput;
  readonly rung0Hash: string;
}> => {
  const league = LeagueIdSchema.parse('Dawn');
  const dir = fileURLToPath(new URL('../../../../../packages/game-data/', import.meta.url));
  const bundleUrl = await ensureEe2CoreBundle();
  const gameData = await openGameData({ dir, bundleUrl }, () => undefined);
  if (!gameData.ok) {
    throw new Error(gameData.error);
  }
  const built = gameData.value.buildInput({
    itemText,
    unidUnique: null,
    league,
    trade: { collapse: 'app', currency: null, listed: null },
  });
  if (!built.ok || built.value.kind !== 'input') {
    throw new Error('the rare belt builds no input');
  }
  return { itemText, league, input: built.value.input, rung0Hash: built.value.rung0Hash };
};

const NOW_MS = 1_800_000_000_000;

const ninjaOf = () => ninjaWith(archivedRates(NOW_MS));

type Job = { readonly signal: AbortSignal; readonly grant: () => void };

/** S2's queue as AC54 pins it: a queued acquire answers `stopped` on its signal's abort and leaves; `open` grants at once. */
const queueingBank = () => {
  const waiting: Job[] = [];
  const mode = { open: false, onGrant: (): void => undefined };
  const acquire = async (_req: BankRequest, signal: AbortSignal): Promise<Grant> =>
    new Promise<Grant>((resolve) => {
      if (signal.aborted) {
        resolve({ kind: 'stopped' });
        return;
      }
      const leave = (job: Job): void => {
        const at = waiting.indexOf(job);
        if (at >= 0) {
          waiting.splice(at, 1);
        }
      };
      const job: Job = {
        signal,
        grant: () => {
          signal.removeEventListener('abort', onAbort);
          leave(job);
          mode.onGrant();
          resolve({ kind: 'granted' });
        },
      };
      const onAbort = (): void => {
        leave(job);
        resolve({ kind: 'stopped' });
      };
      if (mode.open) {
        job.grant();
        return;
      }
      signal.addEventListener('abort', onAbort, { once: true });
      waiting.push(job);
    });
  return {
    acquire,
    queued: () => waiting.length,
    /** Grants every queued acquire and every later one at once. */
    open: () => {
      mode.open = true;
      for (const job of [...waiting]) {
        job.grant();
      }
    },
    /** Runs `then` in the tick the next grant is handed over. */
    onGrant: (then: () => void) => {
      mode.onGrant = then;
    },
  };
};

const json = (body: unknown): TransportResponse => ({
  status: 200,
  headers: { 'content-type': 'application/json' },
  body: new TextEncoder().encode(JSON.stringify(body)),
});

const NO_LISTINGS = (): TransportResponse => json({ id: 'q1', result: [], total: 0 });

/** The fake GGG: counts every request, answers each from `answer` (a search with no listings); `hold` keeps searches in flight until `release`. */
const fakeGgg = (answer: () => TransportResponse = NO_LISTINGS) => {
  const calls: TransportRequest[] = [];
  const signals: AbortSignal[] = [];
  const held = { on: false, release: (): void => undefined };
  const gate: { promise: Promise<void> } = { promise: Promise.resolve() };
  return {
    calls,
    signals,
    hold: () => {
      held.on = true;
      const opened = Promise.withResolvers<undefined>();
      gate.promise = opened.promise;
      held.release = () => {
        opened.resolve(undefined);
      };
    },
    release: () => {
      held.release();
    },
    transport: {
      identity: { id: 'own', account: null, exit: 'direct' } as const,
      send: async (req: TransportRequest, signal: AbortSignal) => {
        calls.push(req);
        signals.push(signal);
        if (held.on) {
          await gate.promise;
        }
        return { ok: true as const, value: answer() };
      },
    },
  };
};

/** Runs before each S3 call's session read, with the call's number from 1. */
type OnSession = { at: (n: number) => void };

const clientOf = ({
  bank,
  ggg,
  onSession,
  other,
}: {
  readonly bank: ReturnType<typeof queueingBank>;
  readonly ggg: ReturnType<typeof fakeGgg>;
  readonly onSession: OnSession;
  readonly other: Other | undefined;
}) => {
  let sequence = 0;
  let sessions = 0;
  return createTrade2Client({
    acquire: other?.acquire ?? bank.acquire,
    ...(other === undefined
      ? {}
      : { others: [other.transport], choose: () => [other.transport.identity.id] }),
    observe: () => undefined,
    transport: ggg.transport,
    session: async () => {
      sessions += 1;
      onSession.at(sessions);
      return Promise.resolve({ ok: true, value: 'fixture-session-value-0123456789' });
    },
    appendRecord: async () =>
      Promise.resolve({ ok: true, value: { file: 'trade-test.jsonl', offset: 0, length: 1 } }),
    archiveWritable: async () => Promise.resolve(true),
    clock: { mono: { now: () => 0, setTimer: () => () => undefined }, wall: { now: () => NOW_MS } },
    rng: () => {
      sequence += 1;
      return `record-${String(sequence)}`;
    },
    userAgent: 'ExileWorkbench/0.0.0 (contact: user@example.com)',
    log: { warn: () => undefined },
  });
};

/** S27: another identity every request is sent on first, and a bank that answers by identity. */
type Other = { readonly transport: TradeTransport; readonly acquire: AcquireOf };
type AcquireOf = (req: BankRequest) => Promise<Grant>;

type Logged = { readonly fields: object; readonly msg: string };

export const rigOf = (
  opts: {
    readonly runPricing?: typeof runPricing;
    readonly other?: Other;
    /** The fake GGG's answer to each request; absent = a search with no listings. */
    readonly answer?: () => TransportResponse;
  } = {},
) => {
  const bank = queueingBank();
  const ggg = fakeGgg(opts.answer);
  const store = memoryStore({ readFails: false, nowMs: NOW_MS });
  const stop = new AbortController();
  const logged: Logged[] = [];
  const runs = { n: 0 };
  const slept: number[] = [];
  const onSession: OnSession = { at: () => undefined };
  const deps: PaidAskDeps = {
    recordAsk: store.pricing.recordAsk,
    cachedAnswer: store.pricing.cachedAnswer,
    nowMs: () => NOW_MS,
    health: health({ writable: true, nowMs: NOW_MS }),
    tierTable: () => null,
    pseudoTables: () => null,
    ninja: ninjaOf(),
    trade2: clientOf({ bank, ggg, onSession, other: opts.other }),
    bankStatus: () => null,
    ownAccounts: () => [],
    clock: {
      sleep: async (ms) => {
        slept.push(ms);
        return Promise.resolve();
      },
      runId: () => {
        runs.n += 1;
        return String(runs.n).padStart(32, 'a');
      },
    },
    signal: stop.signal,
    runPricing: opts.runPricing ?? runPricing,
    info: (fields, msg) => {
      logged.push({ fields, msg });
    },
  };
  return { bank, ggg, store, stop, logged, onSession, slept, paid: createPaidAsk(deps) };
};
