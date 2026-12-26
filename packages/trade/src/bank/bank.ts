// The bank core (R9, R20, R26, R29): one instance over every identity, composing the limiters, the pump, observe, status and persistence.
import type { BankStatus, Family, Priority } from '@exile-workbench/contracts';
import { familyInputOf, known, mergedHistory, ownerOf, waitOn } from './bank-read.ts';
import { createBackgroundCeiling, type BackgroundCeiling } from './background-ceiling.ts';
import { createBackgroundReserve, type BackgroundReserve } from './background-reserve.ts';
import { SNAPSHOT_UNREAD_RETRY_MS } from './constants.ts';
import { createFamilyTable, type FamilyTable } from './families.ts';
import type { FamilyCounters, FamilyLimiter } from './family-limiter.ts';
import { guardHooks } from './hooks.ts';
import { createIncidentRing, type IncidentRing } from './incidents.ts';
import { familyStateOf, limiterOf, startState } from './limiter-state.ts';
import { grantLine, refusalLine } from './log.ts';
import { TraceIds } from './trace-ids.ts';
import { observe as observeAnswer, type GateSet, type ObserveState } from './observe.ts';
import { createPump, type Pump } from './pump.ts';
import { refuse } from './refusal.ts';
import { createRegistry, type LimiterOwner, type Registry } from './registry.ts';
import type { RestoredState } from './restore.ts';
import { RestoredRows } from './restored-rows.ts';
import type { SaveHealth } from './saver.ts';
import type { BankStateV, FamilyState } from './snapshot.ts';
import { buildStatus, type FamilyStatusInput } from './status.ts';
import type {
  AcquireHooks,
  Bank,
  BankLog,
  BankRequest,
  Grant,
  MonotonicClock,
  ObserveInput,
  ObserveResult,
  TransportIdentity,
  TransportIdentityId,
  WallClock,
} from './types.ts';

/** R22's forced save points: every gate, an observe that changed windows, and `stop()`. */
export type SavePoint = 'gate' | 'burn' | 'stop';

/** The bank's live state as plain data, monotonic instants (Task 8's shapes). */
export type BankStateRead = {
  /** Per identity: its families but `history`, its account's history (`null` without one), ceiling, incidents. */
  readonly identities: ReadonlyMap<TransportIdentityId, BankStateV>;
  /** The `history` family once per account (R9): the row saved under `bank_history:<account>`. */
  readonly histories: ReadonlyMap<string, FamilyState>;
};

/** What the persistence port sees of the core: read the state to save it, install a restored identity. */
export type BankStateAccess = {
  readonly read: () => BankStateRead;
  /** Replaces the identity's state; limiters made before it are rebuilt from the restored rows. */
  readonly install: (identity: TransportIdentityId, restored: RestoredState) => void;
};

/** The persistence port (R22, R23, R24). Task 20 implements it over the saver and `restore`. */
export type BankPersistence = {
  /** The first store read. On a read error it resolves with `unread()` true and keeps retrying (R24). */
  readonly load: (access: BankStateAccess) => Promise<void>;
  readonly unread: () => boolean;
  /** Saves a pass and answers the monotonic instant the save resolved or failed (R6). */
  readonly settle: (batch: readonly BankRequest[]) => Promise<number>;
  /** A forced save (R22). Never rejects: a failed save is counted in `health()`. */
  readonly saveOn: (point: SavePoint) => Promise<void>;
  readonly health: () => SaveHealth;
  /** Cancels the read retry. Called after the stop save. */
  readonly stop: () => void;
};

export type BankDeps = {
  readonly identities: readonly TransportIdentity[];
  readonly mono: MonotonicClock;
  readonly wall: WallClock;
  readonly log: BankLog;
  readonly persistence: BankPersistence;
  /** R31 at start. Later changes arrive through `setBackgroundEnabled`. */
  readonly backgroundEnabled: () => boolean;
  /** S48 R23: the families with their seeds; absent = the built-in ones only. */
  readonly families?: FamilyTable;
};

/** The spec's `Bank`, with the route's `origin` on an outside observe (X16) and the R31 toggle. */
export type CoreBank = Omit<Bank, 'observe'> & {
  observe: (o: ObserveInput, meta?: { readonly origin: string }) => ObserveResult;
  setBackgroundEnabled: (opts: { readonly enabled: boolean }) => void;
  /** R34: not saved, its owner names the origins at each start. */
  keepBackgroundSearch: BackgroundReserve['keep'];
  keepsBackgroundSearch: BackgroundReserve['keeps'];
};

/** R24: the grant of a stopped bank; S48 R25 answers it to a plugin's acquire with no bank registered. */
export const STOPPED_GRANT: Grant = { kind: 'stopped' } as const;

const NOT_OBSERVED: ObserveResult = { observed: false, burned: 0 } as const;

const traceKey = (identity: TransportIdentityId, family: Family): string =>
  `${identity}\u0000${family}`;

const accountKey = (account: string): string => `\u0000account\u0000${account}`;

/** The core's state: identities, limiters by owner, ceilings, incident rings, the pump, the trace ids. */
class BankEngine {
  readonly reserve = createBackgroundReserve();
  readonly #deps: BankDeps;
  readonly #identities = new Map<TransportIdentityId, TransportIdentity>();
  readonly #restored: RestoredRows;
  readonly #limiters = new Map<TransportIdentityId, Map<Family, FamilyLimiter>>();
  readonly #histories = new Map<string, FamilyLimiter>();
  readonly #ceilings = new Map<TransportIdentityId, BackgroundCeiling>();
  readonly #incidents = new Map<TransportIdentityId, IncidentRing>();
  /** An own grant's trace id waits under its origin, so an answer of another origin or an outside grant never takes it. */
  readonly #traces = new TraceIds();
  /** Limiters replaced by a late install, by owner key, until their rebuilt limiter takes their counters. */
  readonly #carried = new Map<string, FamilyCounters>();
  readonly #pump: Pump;
  readonly #observeState: ObserveState;
  #registry: Registry;
  #stopping: Promise<void> | null = null;
  readonly #families: FamilyTable;

  constructor(deps: BankDeps) {
    this.#deps = deps;
    this.#families = deps.families ?? createFamilyTable();
    this.#restored = new RestoredRows({ ...deps, table: this.#families });
    for (const identity of deps.identities) {
      if (this.#identities.has(identity.id)) {
        throw new Error(
          `createBank: identity "${identity.id}" is listed twice. Fix: pass each once.`,
        );
      }
      this.#identities.set(identity.id, identity);
      this.#ceilings.set(identity.id, createBackgroundCeiling());
      this.#incidents.set(identity.id, createIncidentRing());
    }
    this.#registry = this.#newRegistry();
    this.#pump = createPump({
      mono: deps.mono,
      limiterFor: (identity, family) => this.#limiterFor(identity, family),
      ceilingFor: (identity, origin) =>
        this.#ceilingFor(identity).reserving(this.reserve.heldFrom(identity, origin)),
      settle: async (batch) => await deps.persistence.settle(batch),
      backgroundEnabled: deps.backgroundEnabled(),
    });
    this.#observeState = {
      limiterFor: (identity, family) => this.#limiterFor(identity, family),
      incidentsFor: (identity) => this.#ringFor(identity),
      log: deps.log,
    };
  }

  access(): BankStateAccess {
    return {
      read: () => this.#read(),
      install: (identity, restored) => {
        this.#install(identity, restored);
      },
    };
  }

  // R24, R29: stopped first, then the identity, then the unread snapshot; the pump owns every other refusal.
  async acquire(req: BankRequest, signal: AbortSignal, hooks?: AcquireHooks): Promise<Grant> {
    if (this.#stopping !== null) {
      return STOPPED_GRANT;
    }
    this.#identity(req.identity);
    // S48 R23: a family no one declared has no window to pace it.
    if (!this.#families.has(req.family)) {
      throw new Error(`bank: unknown family "${req.family}". Fix: declare it at start.`);
    }
    const guard = guardHooks(this.#deps.log, req, hooks);
    const grant = this.#deps.persistence.unread()
      ? refuse('snapshot-unread', SNAPSHOT_UNREAD_RETRY_MS)
      : await this.#pump.enqueue(req, signal, guard.onAdmitted);
    this.#logGrant(req, grant);
    if (grant.kind === 'granted') {
      guard.onGranted();
    }
    return grant;
  }

  // R20: one observe per answer; a gate evicts and saves, a window change saves and wakes the pump (R22, R26).
  observe(o: ObserveInput, meta: { readonly origin: string } | undefined): ObserveResult {
    if (this.#stopping !== null) {
      return NOT_OBSERVED;
    }
    const identity = this.#identity(o.identity);
    const out = observeAnswer(this.#observeState, o, {
      nowMs: this.#deps.mono.now(),
      origin: o.spender === 'own' ? 'own' : (meta?.origin ?? ''),
      traceId: o.spender === 'own' ? this.#traces.take(o) : this.#traces.mint(),
    });
    if (out.gated !== null) {
      this.#evict(identity, out.gated);
      this.#save('gate');
    } else if (out.windowsChanged) {
      this.#save('burn');
    }
    if (out.windowsChanged) {
      this.#pump.wake();
    }
    return { observed: out.observed, burned: out.burned };
  }

  // The status is the first identity's (R30, S1's schema holds one).
  status(): BankStatus {
    const identity = this.#deps.identities[0];
    if (identity === undefined) {
      throw new Error('createBank: no identity. Fix: pass at least the default identity.');
    }
    return this.#statusFor(identity);
  }

  // S27 R11.
  statusOf(id: TransportIdentityId): BankStatus | null {
    const identity = this.#identities.get(id);
    return identity === undefined ? null : this.#statusFor(identity);
  }

  // S27 R11, D-S27P-5: a family with no limiter yet is estimated from one discarded after the call, never installed.
  estimate(id: TransportIdentityId, family: Family, priority: Priority): number | null {
    const identity = this.#identities.get(id);
    const owner = identity === undefined ? null : ownerOf(identity, family);
    if (owner === null || !this.#families.has(family)) {
      return null;
    }
    const nowMs = this.#deps.mono.now();
    const seed = startState(family, this.#restoredOf(owner), this.#families);
    const limiter = this.#live(owner) ?? limiterOf(family, seed, undefined);
    return waitOn(limiter, priority, nowMs);
  }

  #statusFor(identity: TransportIdentity): BankStatus {
    this.#materialize();
    const nowMs = this.#deps.mono.now();
    const families = new Map<Family, FamilyStatusInput>();
    const own = [...(this.#limiters.get(identity.id) ?? new Map<Family, FamilyLimiter>())];
    const history = identity.account === null ? undefined : this.#histories.get(identity.account);
    const all = history === undefined ? own : [...own, ['history', history] as const];
    for (const [family, limiter] of all) {
      const queued = this.#pump.queued(identity.id, family);
      families.set(family, familyInputOf(limiter, queued, nowMs));
    }
    return buildStatus(
      {
        identity: identity.id,
        families,
        ceiling: this.#ceilingFor(identity.id),
        reserved: this.reserve.held(identity.id),
        incidents: this.#ringFor(identity.id).entries(),
      },
      {
        health: () => this.#deps.persistence.health(),
        wallNow: () => this.#deps.wall.now(),
        families: this.#families,
      },
      nowMs,
    );
  }

  setBackgroundEnabled(opts: { readonly enabled: boolean }): void {
    this.#pump.setBackgroundEnabled(opts);
  }

  // R22, R29: release the queue, save once, then end the read retry. A second call shares the first.
  async stop(): Promise<void> {
    this.#stopping ??= this.#stopNow();
    await this.#stopping;
  }

  async #stopNow(): Promise<void> {
    this.#pump.stop();
    await this.#deps.persistence.saveOn('stop');
    this.#deps.persistence.stop();
  }

  #identity(id: TransportIdentityId): TransportIdentity {
    return known(this.#identities.get(id), id);
  }

  #limiterFor(identity: TransportIdentityId, family: Family): FamilyLimiter | null {
    const { account } = this.#identity(identity);
    // S48 R23: no limiter before the declaration, so none is ever paced by the saved window alone.
    return this.#families.has(family) ? this.#registry.limiterFor(identity, account, family) : null;
  }

  #ceilingFor(identity: TransportIdentityId): BackgroundCeiling {
    return known(this.#ceilings.get(identity), identity);
  }

  #ringFor(identity: TransportIdentityId): IncidentRing {
    return known(this.#incidents.get(identity), identity);
  }

  // Made on first use: from the restored row when one was installed, else the family's seed (R7, R8).
  #newRegistry(): Registry {
    return createRegistry({ create: (owner) => this.#make(owner) });
  }

  #live(owner: LimiterOwner): FamilyLimiter | undefined {
    return owner.kind === 'account'
      ? this.#histories.get(owner.account)
      : this.#limiters.get(owner.id)?.get(owner.family);
  }

  #restoredOf(owner: LimiterOwner): FamilyState | undefined {
    if (owner.kind === 'identity') {
      return this.#restored.of(owner.id)?.families.get(owner.family);
    }
    return mergedHistory(
      [...this.#identities.values()]
        .filter((i) => i.account === owner.account)
        .map((i) => this.#restored.of(i.id)?.history ?? null),
    );
  }

  // A live limiter the registry forgot at another identity's install is kept as is.
  #make(owner: LimiterOwner): FamilyLimiter {
    const live = this.#live(owner);
    if (live !== undefined) {
      return live;
    }
    const restored = this.#restoredOf(owner);
    if (owner.kind === 'account') {
      const made = limiterOf('history', restored, this.#carry(accountKey(owner.account)));
      this.#histories.set(owner.account, made);
      return made;
    }
    const seed = startState(owner.family, restored, this.#families);
    const made = limiterOf(owner.family, seed, this.#carry(traceKey(owner.id, owner.family)));
    const families = this.#limiters.get(owner.id) ?? new Map<Family, FamilyLimiter>();
    families.set(owner.family, made);
    this.#limiters.set(owner.id, families);
    return made;
  }

  // The counters a limiter observed while the snapshot was unread (R12 strikes, R30 totals), taken once.
  #carry(key: string): FamilyCounters | undefined {
    const live = this.#carried.get(key);
    this.#carried.delete(key);
    return live;
  }

  // Before any grant (R24), possibly after observes while unread: what they set merges in, a gate only extends (R12).
  // This identity's limiters are rebuilt from the merged rows on next use, the counters carried over.
  #install(id: TransportIdentityId, restored: RestoredState): void {
    const { account } = this.#identity(id);
    const nowMs = this.#deps.mono.now();
    this.#restored.install(id, restored);
    for (const [family, live] of this.#limiters.get(id) ?? []) {
      this.#restored.mergeRow(id, family, familyStateOf(live, nowMs));
      this.#carried.set(traceKey(id, family), live);
    }
    this.#limiters.delete(id);
    const liveHistory = account === null ? undefined : this.#histories.get(account);
    if (account !== null && liveHistory !== undefined) {
      this.#restored.mergeHistory(id, familyStateOf(liveHistory, nowMs));
      this.#carried.set(accountKey(account), liveHistory);
      this.#histories.delete(account);
    }
    const searches = [...restored.backgroundSearchesMs, ...this.#ceilingFor(id).entries()];
    this.#ceilings.set(id, createBackgroundCeiling(searches.toSorted((a, b) => a - b)));
    const incidents = [...restored.incidents, ...this.#ringFor(id).entries()];
    this.#incidents.set(id, createIncidentRing(incidents));
    this.#registry = this.#newRegistry();
  }

  // A restored family not used since start is read, saved and shown as restored, never as absent or seeded.
  #materialize(): void {
    for (const id of this.#identities.keys()) {
      const rows = this.#restored.of(id);
      for (const family of rows?.families.keys() ?? []) {
        this.#limiterFor(id, family);
      }
      if (rows !== undefined && rows.history !== null) {
        this.#limiterFor(id, 'history');
      }
    }
  }

  #read(): BankStateRead {
    this.#materialize();
    const nowMs = this.#deps.mono.now();
    const histories = new Map<string, FamilyState>();
    for (const [account, limiter] of this.#histories) {
      histories.set(account, familyStateOf(limiter, nowMs));
    }
    const identities = new Map<TransportIdentityId, BankStateV>();
    for (const identity of this.#identities.values()) {
      const families = new Map(this.#restored.undeclared(identity.id));
      for (const [family, limiter] of this.#limiters.get(identity.id) ?? []) {
        families.set(family, familyStateOf(limiter, nowMs));
      }
      const history = identity.account === null ? undefined : histories.get(identity.account);
      identities.set(identity.id, {
        families,
        history:
          identity.account === null || history === undefined
            ? null
            : { account: identity.account, family: history },
        backgroundSearchesMs: this.#ceilingFor(identity.id).entries(),
        incidents: this.#ringFor(identity.id).entries(),
      });
    }
    return { identities, histories };
  }

  // R14 on every identity that spends the gated limiter: the account's identities for `history` (R9).
  #evict(identity: TransportIdentity, gated: GateSet): void {
    const sharing =
      gated.family === 'history' && identity.account !== null
        ? [...this.#identities.values()].filter((i) => i.account === identity.account)
        : [identity];
    for (const other of sharing) {
      this.#pump.onGate({ ...gated, identity: other.id });
    }
  }

  #save(point: SavePoint): void {
    // saveOn never rejects by contract; a rejection is a port defect, logged and not retried.
    void this.#deps.persistence.saveOn(point).then(
      () => undefined,
      (error: unknown) => {
        this.#deps.log.warn({ event: 'bank.save-on.rejected', point, error: String(error) });
      },
    );
  }

  // R32: one line per grant or refusal, none for `stopped`.
  #logGrant(req: BankRequest, grant: Grant): void {
    const subject = {
      identity: req.identity,
      family: req.family,
      priority: req.priority,
      origin: req.origin,
    };
    switch (grant.kind) {
      case 'granted': {
        // Bounded: a grant observed outside or never sent never takes its id.
        this.#traces.granted(req);
        this.#deps.log.info(grantLine(subject));
        break;
      }
      case 'refused':
        this.#deps.log.info(
          refusalLine({ ...subject, reason: grant.reason, retryAfterMs: grant.retryAfterMs }),
        );
        break;
      case 'stopped':
        break;
    }
  }
}

/** Builds the bank and resolves once `persistence.load` has made its first read (R24). */
export const createBank = async (deps: BankDeps): Promise<CoreBank> => {
  if (deps.identities.length === 0) {
    throw new Error('createBank: no identity. Fix: pass at least the default identity.');
  }
  const engine = new BankEngine(deps);
  await deps.persistence.load(engine.access());
  return {
    acquire: async (req, signal, hooks) => await engine.acquire(req, signal, hooks),
    observe: (o, meta) => engine.observe(o, meta),
    status: () => engine.status(),
    statusOf: (identity) => engine.statusOf(identity),
    estimate: (identity, family, priority) => engine.estimate(identity, family, priority),
    stop: async () => engine.stop(),
    keepBackgroundSearch: engine.reserve.keep,
    keepsBackgroundSearch: engine.reserve.keeps,
    setBackgroundEnabled: (opts) => {
      engine.setBackgroundEnabled(opts);
    },
  };
};
