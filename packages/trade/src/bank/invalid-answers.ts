// The bank's stop on invalid answers (R35, R36), a Decorator over the core bank: GGG restricts an address that sends
// many invalid requests in a short time, so a refused credential is never offered again on a timer, and a run of
// refused or malformed requests pauses its key.
import {
  FamilySchema,
  parseJson,
  PrioritySchema,
  type BankStatus,
  type Family,
} from '@exile-workbench/contracts';
import { z } from 'zod';
import type { CoreBank } from './bank.ts';
import { refusalLine } from './log.ts';
import { refuse, type Refusal } from './refusal.ts';
import type {
  BankLog,
  BankRequest,
  MonotonicClock,
  ObserveInput,
  TransportIdentityId,
} from './types.ts';

/** R35: a credential refused, or a 403 the answer does not let us tell apart from it (no body reaches the bank). */
const REFUSED_CREDENTIAL: readonly number[] = [401, 403] as const;
/** W5: the one answer that names the credential for sure; only its stop is saved across a restart. */
const CREDENTIAL_REFUSED = 401;
/** R36: the answers to a request GGG counts as invalid and we could have avoided; a 404 is a missing resource. */
const INVALID: readonly number[] = [400, 401, 403, 429] as const;
/** Families answered by poe.ninja, not GGG: their errors say nothing of GGG's view of the address. */
const OTHER_HOSTS: readonly Family[] = ['ninja', 'ninja-builds'] as const;
/** R36: this many invalid answers inside the window pause their key. */
const INVALID_ANSWERS_MAX = 5;
const INVALID_ANSWERS_WINDOW_MS = 600_000;
const PAUSE_FIRST_MS = 60_000;
const PAUSE_MAX_MS = 3_600_000;
/** What a refused credential's refusal names: nothing changes it but a new session or a restart. */
const IDENTITY_REFUSED_RETRY_MS = 3_600_000;

type Paused = { readonly untilMs: number; readonly lengthMs: number };

const keyOf = (...parts: readonly string[]): string => parts.join('\u0000');

/** One key's recent invalid answers and its pause (R36). */
class InvalidRun {
  #invalidAtMs: number[] = [];
  #paused: Paused | null = null;

  pausedUntil(nowMs: number): number | null {
    const untilMs = this.#paused?.untilMs ?? nowMs;
    return untilMs > nowMs ? untilMs : null;
  }

  /** A 2xx ends the doubling once the pause it came in ran out. */
  answered(nowMs: number): void {
    this.#paused = this.pausedUntil(nowMs) === null ? null : this.#paused;
  }

  /** The new pause's length when this answer is one too many, else null. */
  invalid(nowMs: number): number | null {
    this.#invalidAtMs = [
      ...this.#invalidAtMs.filter((at) => at > nowMs - INVALID_ANSWERS_WINDOW_MS),
      nowMs,
    ];
    if (this.#invalidAtMs.length < INVALID_ANSWERS_MAX) {
      return null;
    }
    const last = this.#paused?.lengthMs;
    const lengthMs = last === undefined ? PAUSE_FIRST_MS : Math.min(last * 2, PAUSE_MAX_MS);
    this.#paused = { untilMs: nowMs + lengthMs, lengthMs };
    this.#invalidAtMs = [];
    return lengthMs;
  }
}

/** The bank every daemon request passes, with R35's credential change. */
export type CheckedBank = CoreBank & {
  /** R35: the identity's stored session changed: every key it refused or paused may send again. */
  readonly credentialChanged: (identity: TransportIdentityId) => void;
  /** S48 R44: a person restored access where this key was refused: it may send again. Its pauses and gates stay. */
  readonly accessRestored: (key: FamilyKey) => void;
};

/** One family as one origin asks for it on one identity: what R35 closes. */
export type FamilyKey = Pick<BankRequest, 'identity' | 'family' | 'origin'>;

/**
 * R35 across a restart: each identity's refused keys saved beside a hash of the session they were refused under, never
 * the value. An identity whose session the host cannot name (`sessionOf` null) is neither saved nor restored.
 */
export type RefusedKeep = {
  readonly identities: readonly TransportIdentityId[];
  readonly sessionOf: (identity: TransportIdentityId) => string | null;
  readonly read: (identity: TransportIdentityId) => string | null;
  readonly write: (identity: TransportIdentityId, json: string) => void;
};

const SavedSchema = z.object({
  session: z.string().nullable(),
  keys: z.array(z.tuple([z.string(), z.string()])),
});

/** The saved keys of one identity, when they were refused under its current session. */
const restoredKeys = (keep: RefusedKeep, identity: TransportIdentityId): readonly string[] => {
  const raw = keep.read(identity);
  const session = keep.sessionOf(identity);
  if (raw === null || session === null) {
    return [];
  }
  const saved = parseJson(raw, SavedSchema, 'RefusedKeys');
  return saved.ok && saved.value.session === session
    ? saved.value.keys.map(([family, origin]) => keyOf(identity, family, origin))
    : [];
};

/**
 * The stops' state: refused keys (identity, family, origin) and runs per (identity, family, priority). Each priority
 * is its own track (W10): background noise or an agent's bad queries never pause the user's click. An answer is
 * keyed by the origin and priority it carries, so no grant waits here for its answer and none can leak.
 */
class Stops {
  /** Refused keys, each true when a 401 closed it: only those outlive a restart (a 403 may be a bot check, W5). */
  readonly refused: Map<string, boolean>;
  readonly runs = new Map<string, InvalidRun>();
  readonly #log: BankLog;
  readonly #keep: RefusedKeep | null;

  constructor(log: BankLog, keep: RefusedKeep | null) {
    this.#log = log;
    this.#keep = keep;
    const restored = keep?.identities.flatMap((identity) => restoredKeys(keep, identity));
    this.refused = new Map(restored?.map((key) => [key, true]));
  }

  refusalOf(req: BankRequest, nowMs: number): Refusal | null {
    if (this.refused.has(keyOf(req.identity, req.family, req.origin))) {
      return refuse('identity-refused', IDENTITY_REFUSED_RETRY_MS);
    }
    const untilMs = this.runs
      .get(keyOf(req.identity, req.family, req.priority))
      ?.pausedUntil(nowMs);
    return untilMs === undefined || untilMs === null
      ? null
      : refuse('invalid-answers', untilMs - nowMs);
  }

  observe(o: ObserveInput, nowMs: number): void {
    if (o.spender !== 'own' || o.status === null || OTHER_HOSTS.includes(o.family)) {
      return;
    }
    const { identity, family, status, origin, priority } = o;
    const run = this.#run(keyOf(identity, family, priority));
    if (status >= 200 && status <= 299) {
      run.answered(nowMs);
      return;
    }
    if (REFUSED_CREDENTIAL.includes(status)) {
      const key = keyOf(identity, family, origin);
      this.refused.set(key, status === CREDENTIAL_REFUSED || this.refused.get(key) === true);
      this.#save(identity);
      this.#log.warn({ event: 'bank.identity-refused', identity, family, origin, status });
    }
    const pauseMs = INVALID.includes(status) ? run.invalid(nowMs) : null;
    if (pauseMs !== null) {
      this.#log.warn({ event: 'bank.invalid-answers', identity, family, priority, pauseMs });
    }
  }

  /** W3: what this identity's stops hold now, added to its status when any is. */
  withStops(status: BankStatus, nowMs: number): BankStatus {
    const mine = keyOf(status.identity, '');
    const partsOf = (key: string): readonly string[] => key.slice(mine.length).split('\u0000');
    const refused = [...this.refused.keys()]
      .filter((key) => key.startsWith(mine))
      .flatMap((key) => {
        const [family, origin] = partsOf(key);
        const named = FamilySchema.safeParse(family);
        return named.success && origin !== undefined ? [{ family: named.data, origin }] : [];
      });
    const paused = [...this.runs]
      .filter(([key]) => key.startsWith(mine))
      .flatMap(([key, run]) => {
        const [family, priority] = partsOf(key);
        const untilMs = run.pausedUntil(nowMs);
        const named = FamilySchema.safeParse(family);
        const track = PrioritySchema.safeParse(priority);
        return untilMs !== null && named.success && track.success
          ? [{ family: named.data, priority: track.data, leftMs: untilMs - nowMs }]
          : [];
      });
    return refused.length === 0 && paused.length === 0
      ? status
      : { ...status, stops: { refused, paused } };
  }

  credentialChanged(identity: TransportIdentityId): void {
    const mine = keyOf(identity, '');
    for (const keys of [this.refused, this.runs]) {
      for (const key of [...keys.keys()].filter((k) => k.startsWith(mine))) {
        keys.delete(key);
      }
    }
    this.#save(identity);
  }

  accessRestored({ identity, family, origin }: FamilyKey): void {
    if (this.refused.delete(keyOf(identity, family, origin))) {
      this.#save(identity);
      this.#log.info({ event: 'bank.access-restored', identity, family, origin });
    }
  }

  /** W5: the identity's refused keys under the hash of its current session; nothing when the host cannot name it. */
  #save(identity: TransportIdentityId): void {
    const session = this.#keep?.sessionOf(identity) ?? null;
    if (this.#keep === null || session === null) {
      return;
    }
    const mine = keyOf(identity, '');
    const keys = [...this.refused]
      .filter(([key, kept]) => kept && key.startsWith(mine))
      .map(([key]) => key)
      .map((key) => key.slice(mine.length).split('\u0000'));
    this.#keep.write(identity, JSON.stringify({ session, keys }));
  }

  #run(key: string): InvalidRun {
    const run = this.runs.get(key) ?? new InvalidRun();
    this.runs.set(key, run);
    return run;
  }
}

/** Decorator over the core bank: R35 and R36 refuse before the queue and again after it, each refusal one R32 line. */
export const withInvalidAnswers = (
  bank: CoreBank,
  {
    mono,
    log,
    keep,
  }: { readonly mono: MonotonicClock; readonly log: BankLog; readonly keep?: RefusedKeep },
): CheckedBank => {
  const stops = new Stops(log, keep ?? null);
  const refused = (req: BankRequest, held: Refusal): Refusal => {
    const { identity, family, priority, origin } = req;
    const { reason, retryAfterMs } = held;
    log.info(refusalLine({ identity, family, priority, origin, reason, retryAfterMs }));
    return held;
  };
  return {
    ...bank,
    acquire: async (req, signal, hooks) => {
      const before = stops.refusalOf(req, mono.now());
      if (before !== null) {
        return refused(req, before);
      }
      const grant = await bank.acquire(req, signal, hooks);
      // W4: a request queued before an answer closed its key does not leave after it.
      const after = grant.kind === 'granted' ? stops.refusalOf(req, mono.now()) : null;
      return after === null ? grant : refused(req, after);
    },
    observe: (o, meta) => {
      stops.observe(o, mono.now());
      return bank.observe(o, meta);
    },
    // W3: the identity's stops beside its status, the member absent while it has none.
    status: () => stops.withStops(bank.status(), mono.now()),
    statusOf: (identity) => {
      const status = bank.statusOf(identity);
      return status === null ? null : stops.withStops(status, mono.now());
    },
    credentialChanged: (identity) => {
      stops.credentialChanged(identity);
    },
    accessRestored: (key) => {
      stops.accessRestored(key);
    },
  };
};
