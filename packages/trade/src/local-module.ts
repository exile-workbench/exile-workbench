// The local-module seam (S27 R2-R4): what a local module's file exports, the host it is handed and the parts it answers with. Types and the one id rule, no wiring.
import type { Result } from '@exile-workbench/contracts';
import { OWN_ID } from './bank/constants.ts';
import type { Bank, Cancel, TradeTransport, TransportIdentity } from './bank/types.ts';
import type { TransportChooser } from './client/choose.ts';
import type { HttpFn } from './http/shared.ts';
import type { SessionStore } from './session/store.ts';
import type { Dpapi } from './session/types.ts';

/** A module's name and an identity's id (R2, R4). */
export const LOCAL_ID: RegExp = /^[a-z][a-z0-9-]{0,31}$/;

/** R4: an id of `LOCAL_ID` other than `own`, the daemon's own identity. */
export const isLocalIdentityId = (id: string): boolean => id !== OWN_ID && LOCAL_ID.test(id);

/** R3: every line carries the module's name. */
type LocalModuleLog = {
  readonly info: (fields: Readonly<Record<string, unknown>>) => void;
  readonly warn: (fields: Readonly<Record<string, unknown>>) => void;
};

/** R3: everything of the daemon a local module reaches, and nothing else. */
export type LocalModuleHost = {
  /** The module's own folder `<dataDir>\local\<name>\`, created. */
  readonly dataDir: string;
  readonly version: string;
  /** The monotonic clock. */
  readonly now: () => number;
  readonly setTimer: (ms: number, fn: () => void) => Cancel;
  readonly log: LocalModuleLog;
  readonly dpapi: Dpapi;
  /** A session store over one plain sub-folder of the module's folder; any other `dir` throws. */
  readonly sessionStore: (dir: string) => SessionStore;
  /**
   * True when `value` equals the own session store's current value, which no host member answers; false while none is
   * stored. Rejects with a fixed text while a stored one cannot be read: unknown is never `false`.
   */
  readonly sameAsOwnSession: (value: string) => Promise<boolean>;
  /** S3's transport factory: the module brings its HTTP function, the factory keeps the host, the cookie header and the User-Agent rule. */
  readonly ownTransport: (o: {
    readonly identity: TransportIdentity;
    readonly session: () => Promise<Result<string, unknown>>;
    readonly contact: string;
    readonly http: HttpFn;
  }) => TradeTransport;
  /** The default identity's account. */
  readonly ownAccount: () => string | null;
  /** R11a: the exit address GGG's edge sees on that identity, null on any refusal or failure and before the bank registered. */
  readonly probeExit: (identity: string) => Promise<string | null>;
  /** R11b: the account GGG's own page names for one of this module's identities, null on any refusal or failure, for any other identity and before the bank registered. */
  readonly accountOf: (identity: string) => Promise<string | null>;
  /**
   * S2 R35: true once GGG refused that identity's credential on an account read (401, 403, or the bank's
   * `identity-refused`), until a session is saved for that same identity: a timer asks `accountOf` again only after that.
   */
  readonly accountRefused: (identity: string) => boolean;
  /** `null` until the bank module registered. */
  readonly bank: {
    readonly estimate: Bank['estimate'];
    readonly statusOf: Bank['statusOf'];
  };
};

/** R4: what `start` answers with, at once: its own transports. */
export type LocalModuleParts = {
  readonly transports: readonly TradeTransport[];
  /** Taken and never asked: a plugin built before 26.12.2026 hands the policy of the guard that is gone (R9). */
  readonly policy?: unknown;
  readonly chooser?: TransportChooser;
  readonly stop: () => Promise<void>;
};

/** R2: a listed file's default export. */
export type LocalModule = {
  readonly name: string;
  readonly start: (host: LocalModuleHost) => Promise<LocalModuleParts>;
};
