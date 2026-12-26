// Test kit of the download step tests: the bank, the transport, the archive and the clock as fakes that record every call (S8, S17).
// Test code only: nothing in the module imports it.
import type { NinjaPriceTable, Result } from '@exile-workbench/contracts';
import type { ArchiveAnswer, ArchiveFailure, ArchiveRef } from '@exile-workbench/store';
import type {
  BankRequest,
  Grant,
  ObserveInput,
  TradeTransport,
  TransportFailure,
  TransportRequest,
  TransportResponse,
} from '@exile-workbench/trade';
import { createDownloadStep } from './download-step.ts';

export const WALL_MS = 1_800_000_000_000;
export const MONO_MS = 50_000_000;

/** A valid Currency answer: divine primary, a chaos line. */
export const currencyBody = (): string =>
  JSON.stringify({
    core: { primary: 'divine', rates: { chaos: 10.67, exalted: 761.1 } },
    lines: [{ id: 'chaos', primaryValue: 0.0937 }],
    items: [{ id: 'chaos', name: 'Chaos Orb' }],
  });

const emptyBody = (): string => JSON.stringify({ lines: [] });

type Sent = Result<TransportResponse, TransportFailure>;

export type Harness = {
  readonly events: string[];
  readonly acquires: BankRequest[];
  readonly observes: ObserveInput[];
  readonly sends: TransportRequest[];
  readonly archived: { readonly stream: string; readonly answer: ArchiveAnswer }[];
  readonly logs: Readonly<Record<string, unknown>>[];
  readonly advance: (ms: number) => void;
  readonly step: ReturnType<typeof createDownloadStep>;
};

type Script = {
  readonly grant?: () => Grant;
  /** The transport's answer; `h.advance` inside it moves the fake clock while the download is in flight. */
  readonly answer?: (req: TransportRequest, h: Harness) => Sent;
  readonly transport?: 'none';
  /** The archive's answer to an append; default a durable line. */
  readonly archive?: () => Result<ArchiveRef, ArchiveFailure>;
  /** S17 R14: the memo row's table the step reads for type drift; default none. */
  readonly newestTable?: NinjaPriceTable | null;
};

/** A transport failure as the guard or the poe.ninja transport answers it. */
export const failure = (
  cause: TransportFailure['cause'],
  retryAfterMs: number | null = null,
): Sent => ({
  ok: false,
  error: { kind: 'transport', cause, status: null, detail: cause, retryAfterMs },
});

export const ok = (body: string | Uint8Array, status = 200): Sent => ({
  ok: true,
  value: {
    status,
    headers: { 'content-type': 'application/json', 'set-cookie': 'x=1' },
    body: typeof body === 'string' ? new TextEncoder().encode(body) : body,
  },
});

const typeOf = (req: TransportRequest): string =>
  new URL(req.path, 'https://x').searchParams.get('type') ?? '';

const validAnswer = (req: TransportRequest): Sent =>
  ok(typeOf(req) === 'Currency' ? currencyBody() : emptyBody());

// A hand-driven monotonic clock: a timer fires when `advance` passes its time.
const stepClock = () => {
  const timers: { at: number; fn: () => void; live: boolean }[] = [];
  const state = { now: MONO_MS };
  const advance = (ms: number): void => {
    state.now += ms;
    for (const timer of timers.filter((t) => t.live && t.at <= state.now)) {
      timer.live = false;
      timer.fn();
    }
  };
  const clock = {
    now: () => state.now,
    setTimer: (ms: number, fn: () => void) => {
      const timer = { at: state.now + ms, fn, live: true };
      timers.push(timer);
      return () => {
        timer.live = false;
      };
    },
  };
  return { clock, advance };
};

type Recorder = Omit<Harness, 'advance' | 'step'>;

const recordingTransport = (
  rec: Recorder,
  script: Script,
  self: () => Harness | null,
): TradeTransport => ({
  identity: { id: 'own', account: null, exit: 'direct' },
  send: async (req) => {
    rec.events.push('send');
    rec.sends.push(req);
    const h = self();
    if (h === null) {
      throw new Error('harness not ready');
    }
    return Promise.resolve((script.answer ?? validAnswer)(req, h));
  },
});

const recordingArchive = (rec: Recorder, script: Script) => ({
  appendAnswer: async (
    stream: string,
    answer: ArchiveAnswer,
  ): Promise<Result<ArchiveRef, ArchiveFailure>> => {
    rec.events.push('archive');
    rec.archived.push({ stream, answer });
    return Promise.resolve(
      script.archive?.() ?? {
        ok: true,
        value: { file: 'ninja/x.jsonl', offset: rec.archived.length, length: 1 },
      },
    );
  },
});

export const harness = (script: Script = {}): Harness => {
  const { clock, advance } = stepClock();
  const rec: Recorder = {
    events: [],
    acquires: [],
    observes: [],
    sends: [],
    archived: [],
    logs: [],
  };
  const h: { current: Harness | null } = { current: null };
  const ids = { n: 0 };
  const step = createDownloadStep({
    acquire: async (req) => {
      rec.events.push('acquire');
      rec.acquires.push(req);
      return Promise.resolve(script.grant?.() ?? { kind: 'granted' });
    },
    observe: (o) => {
      rec.events.push('observe');
      rec.observes.push(o);
    },
    transport:
      script.transport === 'none' ? null : recordingTransport(rec, script, () => h.current),
    archive: recordingArchive(rec, script),
    clock,
    wallMs: () => WALL_MS + (clock.now() - MONO_MS),
    newId: () => {
      ids.n += 1;
      return `id-${String(ids.n)}`;
    },
    logger: { info: () => undefined, warn: (fields) => rec.logs.push(fields) },
    newestTable: () => script.newestTable ?? null,
  });
  h.current = { ...rec, advance, step };
  return h.current;
};
