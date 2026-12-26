// One digest cycle (S37 R2, R3): the newest ended hour first, one hour earlier per 404, at most 4 hours, each request one
// `cdn` grant at background priority, one guarded send and one observe; the first 200 that parses is held.
import { createHash } from 'node:crypto';
import { CxDigestSchema, parseJson, type Result } from '@exile-workbench/contracts';
import { z } from 'zod';
import type { HeldDigest } from '@exile-workbench/pricing';
import {
  exactUtf8,
  type BankRequest,
  type Grant,
  type ObserveInput,
  type TradeTransport,
  type TransportFailure,
  type TransportResponse,
} from '@exile-workbench/trade';

const HOUR_MS = 3_600_000;
const NOT_PUBLISHED = 404;
const OK_STATUS = 200;
const ORIGIN = 'rates-fallback';

/** R3: the hours one cycle may ask, the newest ended one included. */
export const DIGEST_HOURS = 4;
/** R3a: the newest hour may be published late: asked again at most this long after its 404 (monotonic). */
const NEWEST_RETRY_MS = 1_800_000;
/** R3a: older hours are walked back to at most once per hour (monotonic). */
const WALK_EVERY_MS = HOUR_MS;

/** One hour that answered 404: when on this start's monotonic clock (null = before the start), and whether newest then. */
type Missing = { readonly atMonoMs: number | null; readonly whileNewest: boolean };

/**
 * R3a: what earlier cycles learned, so a market with no digest costs a few 404s an hour and a start asks at most the
 * newest hour again: the hours that answered 404 (saved across starts by hour, a wall-clock name) and the last walk
 * back past the newest hour. Intervals run on the monotonic clock; only the hour names are wall time.
 */
export type MissingHours = {
  readonly notFound: Map<number, Missing>;
  walkedAtMonoMs: number | null;
};

const SavedHoursSchema = z.array(z.tuple([z.int(), z.boolean()]));

/** The hours an earlier start saved (`missingHoursJson`), each learned before this start; empty when none parse. */
export const createMissingHours = (saved: string | null = null): MissingHours => {
  const parsed = saved === null ? null : parseJson(saved, SavedHoursSchema, 'MissingHours');
  const hours = parsed?.ok === true ? parsed.value : [];
  return {
    notFound: new Map(hours.map(([hour, whileNewest]) => [hour, { atMonoMs: null, whileNewest }])),
    walkedAtMonoMs: null,
  };
};

/** R3a: the saved form: each missing hour and whether it answered 404 while newest. */
export const missingHoursJson = (missing: MissingHours): string =>
  JSON.stringify([...missing.notFound].map(([hour, { whileNewest }]) => [hour, whileNewest]));

export type CycleDeps = {
  readonly missing: MissingHours;
  /** S2's acquire; the `cdn` family. */
  readonly acquire: (req: BankRequest, signal: AbortSignal) => Promise<Grant>;
  readonly observe: (o: ObserveInput) => unknown;
  /** The guard-wrapped transport to GGG's CDN. */
  readonly transport: TradeTransport;
  /** Names the hours (publication is wall time). */
  readonly wallMs: () => number;
  /** Times the retries (TS-REV-7). */
  readonly monoMs: () => number;
  readonly log: (fields: Readonly<Record<string, unknown>>) => void;
};

/** R2: the digest of one UTC hour, its start in epoch seconds. */
export const digestPath = (hourStartMs: number): string =>
  `/api/currency-exchange/poe2/${String(hourStartMs / 1000)}`;

/** R3: the hours to ask, newest first: the newest ended hour and up to 3 before it, each newer than the held one. */
export const hoursToAsk = (wallMs: number, heldStartMs: number | null): number[] => {
  const newest = Math.floor(wallMs / HOUR_MS) * HOUR_MS - HOUR_MS;
  return Array.from({ length: DIGEST_HOURS }, (_, i) => newest - i * HOUR_MS).filter(
    (hour) => heldStartMs === null || hour > heldStartMs,
  );
};

type Sent = Result<TransportResponse, TransportFailure['cause'] | 'refused'>;

const sendFailure = (detail: string): Result<TransportResponse, TransportFailure> => ({
  ok: false,
  error: { kind: 'transport', cause: 'network', status: null, detail, retryAfterMs: null },
});

/** A digest cycle's end (S37 R3): the hour held, nothing published, the bank's refusal, or a failed answer. */
export type DigestOutcome = HeldDigest | 'none' | 'refused' | 'failed';

type Asked =
  | { readonly kind: 'held'; readonly held: HeldDigest }
  | { readonly kind: 'next' | 'refused' | 'failed' };

/** One grant, one send, one observe (S2 R20: every request handed to the transport is observed). */
const sendHour = async (deps: CycleDeps, hour: number, signal: AbortSignal): Promise<Sent> => {
  const { transport } = deps;
  const identity = transport.identity.id;
  const grant = await deps.acquire(
    { identity, family: 'cdn', priority: 'background', origin: ORIGIN },
    signal,
  );
  if (grant.kind !== 'granted') {
    return { ok: false, error: 'refused' };
  }
  const sent = await transport
    .send({ method: 'GET', path: digestPath(hour), body: null }, signal)
    .catch((error: unknown) => sendFailure(error instanceof Error ? error.name : 'unknown'));
  const answered = sent.ok ? sent.value : null;
  deps.observe({
    identity,
    family: 'cdn',
    spender: 'own',
    origin: ORIGIN,
    priority: 'background',
    status: answered?.status ?? null,
    headers: answered?.headers ?? {},
  });
  return sent.ok ? sent : { ok: false, error: sent.error.cause };
};

/** R3: a 404 asks the next earlier hour, a 200 that parses is held, anything else fails the cycle. */
const readAnswer = (response: TransportResponse, hour: number): Asked => {
  if (response.status === NOT_PUBLISHED) {
    return { kind: 'next' };
  }
  const text = response.status === OK_STATUS ? exactUtf8(response.body) : null;
  const parsed = text === null ? null : parseJson(text, CxDigestSchema, 'CxDigest');
  if (text === null || parsed?.ok !== true) {
    return { kind: 'failed' };
  }
  const bodySha256 = createHash('sha256').update(text).digest('hex');
  return { kind: 'held', held: { hourStartMs: hour, bodySha256, digest: parsed.value } };
};

/** One hour asked and logged: what the cycle does next. A stop is a cancellation, never logged as a fault. */
const askHour = async (deps: CycleDeps, hour: number, signal: AbortSignal): Promise<Asked> => {
  const sent = await sendHour(deps, hour, signal);
  signal.throwIfAborted();
  if (!sent.ok) {
    deps.log({ event: 'rates-fallback.digest', hour, outcome: sent.error });
    return { kind: sent.error === 'refused' ? 'refused' : 'failed' };
  }
  const asked = readAnswer(sent.value, hour);
  deps.log({
    event: 'rates-fallback.digest',
    hour,
    outcome: asked.kind,
    status: sent.value.status,
  });
  return asked;
};

/** R3: the newest published hour newer than the held one, or why none was held this cycle. */
export const runDigestCycle = async (
  deps: CycleDeps,
  heldStartMs: number | null,
  signal: AbortSignal,
): Promise<DigestOutcome> => {
  const wallMs = deps.wallMs();
  const monoMs = deps.monoMs();
  const hours = hoursToAsk(wallMs, heldStartMs);
  forgetOlder(deps.missing, hours.at(-1) ?? wallMs);
  const walked = deps.missing.walkedAtMonoMs;
  const mayWalk = walked === null || monoMs - walked >= WALK_EVERY_MS;
  for (const [index, hour] of hours.entries()) {
    const outcome = await stepHour(deps, { hour, newest: index === 0, mayWalk, monoMs }, signal);
    if (outcome !== 'next') {
      return outcome;
    }
  }
  return 'none';
};

/** R3a: hours older than the oldest a cycle may ask are never asked again: their 404s are forgotten. */
const forgetOlder = (missing: MissingHours, oldest: number): void => {
  for (const hour of [...missing.notFound.keys()].filter((h) => h < oldest)) {
    missing.notFound.delete(hour);
  }
};

type Step = {
  readonly hour: number;
  readonly newest: boolean;
  readonly mayWalk: boolean;
  readonly monoMs: number;
};

/** One hour of a cycle: skipped (an older hour known missing, a walk back within the hour), held, failed or 404. */
const stepHour = async (
  deps: CycleDeps,
  step: Step,
  signal: AbortSignal,
): Promise<DigestOutcome | 'next'> => {
  const { missing } = deps;
  if (!mayAsk(missing.notFound.get(step.hour), step)) {
    return 'none';
  }
  missing.walkedAtMonoMs = step.newest ? missing.walkedAtMonoMs : step.monoMs;
  const asked = await askHour(deps, step.hour, signal);
  if (asked.kind !== 'next') {
    return asked.kind === 'held' ? asked.held : asked.kind;
  }
  missing.notFound.set(step.hour, { atMonoMs: step.monoMs, whileNewest: step.newest });
  return 'next';
};

/**
 * R3a: the newest hour again 30 min after its 404 (once at a start: the earlier 404's time is gone); an older hour once
 * on a walk back at most once per hour, and once more if it answered 404 only while newest (a late publication).
 */
const mayAsk = (missing: Missing | undefined, at: Step): boolean => {
  if (at.newest) {
    const atMonoMs = missing?.atMonoMs ?? null;
    return atMonoMs === null || at.monoMs - atMonoMs >= NEWEST_RETRY_MS;
  }
  return (missing === undefined || missing.whileNewest) && at.mayWalk;
};
