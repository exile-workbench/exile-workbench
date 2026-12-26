// The trade start step: the `trade` section's schema (its one home) and the trade context the root builds from it, the session store and the own transport.
import {
  isPlainEmail,
  LeagueIdSchema,
  type Game,
  type LeagueId,
  type Result,
} from '@exile-workbench/contracts';
import { NO_CONTACT_ERROR } from '@exile-workbench/contracts/status';
import {
  CDN_HOST,
  createSessionStore,
  OWN_ID,
  userAgentOf,
  type BuildSiteTransportOptions,
  type createGlobalHttp,
  type Dpapi,
  type MonotonicClock,
  type SessionStore,
  type OAuthCall,
  type OAuthTransportOptions,
  type TradeTransport,
  type TransportIdentity,
} from '@exile-workbench/trade';
import { parseLoose } from '@exile-workbench/store';
import { z } from 'zod';
import type { Clock } from '../adapters/clock.ts';
import type { TradeContext } from '../define-module.ts';
import { createTradeContext, type TradeInputs } from '../trade-context.ts';
import type { LoadedPlugins } from './plugins.ts';

/** Parses `{}` (TS-MOD-19): with no contact the own transport is not built and the trade module does not start. */
export const TradeSettingsSchema = z.strictObject({
  contact: z.string().optional(),
  /** The configured PoE2 league: the ninja job, /status config and the price module read it. */
  poe2League: LeagueIdSchema.optional(),
  /**
   * The configured PoE1 league, read through `ctx.leagueOf('poe1')`. Absent = none (no first-start fill).
   * A string here, judged by LeagueIdSchema at the read, so a bad value degrades PoE1 only, never the file.
   */
  poe1League: z.string().optional(),
  /** Every account whose listings are own, matched exactly. Absent = none. */
  ownAccounts: z.array(z.string()).optional(),
});

/**
 * What a PUT of the section must meet beside its schema. The stored file is not judged by it: a bad contact there
 * only leaves the trade module off, a refused section would stop the daemon's start. '' takes the contact back.
 */
export const TradePutSchema = z.looseObject({
  contact: z
    .string()
    .refine((contact) => contact === '' || isPlainEmail(contact), {
      error: 'not an e-mail address, such as you@example.com',
    })
    .optional(),
});

type WarnLog = { readonly warn: (obj: object, msg: string) => void };

const NO_LOG = { warn: () => undefined } as const satisfies WarnLog;

/**
 * The configured league per game of the `trade` section, null when it is absent or the section is invalid. A poe1League
 * that fails LeagueIdSchema is null with one warn line: PoE1 has no league, PoE2 reads on.
 */
const leaguesOf = (section: unknown, log: WarnLog): Readonly<Record<Game, LeagueId | null>> => {
  // The published document keeps a newer build's unknown members: they are left out, as the settings step does.
  const loose = parseLoose('trade', TradeSettingsSchema, section ?? {});
  const parsed = loose.ok ? TradeSettingsSchema.safeParse(loose.value.value).data : undefined;
  const poe1 =
    parsed?.poe1League === undefined ? null : LeagueIdSchema.safeParse(parsed.poe1League);
  if (poe1?.success === false) {
    log.warn(
      { zodPath: 'trade.poe1League', error: z.prettifyError(poe1.error) },
      'trade.poe1-league-invalid',
    );
  }
  return { poe1: poe1?.data ?? null, poe2: parsed?.poe2League ?? null };
};

/** The own accounts of the `trade` section, empty when the list is absent or the section is invalid. */
export const ownAccountsOf = (section: unknown): readonly string[] =>
  TradeSettingsSchema.safeParse(section ?? {}).data?.ownAccounts ?? [];

type TradeReads = {
  /** `leagueOf('poe2')`. */
  readonly poe2League: () => LeagueId | null;
  /** The game's configured league, null when none is set. */
  readonly leagueOf: (game: Game) => LeagueId | null;
  readonly ownAccounts: () => readonly string[];
};

/**
 * The league reads over the published `trade` section, read at each call and parsed once per published
 * document (the store publishes a new object on each write), so a newly written league applies to the next call.
 * A bad league's line is logged once per document. The own accounts stay read at start (the bank identity is built from them).
 */
export const liveTradeReadsOf = (read: () => unknown, log: WarnLog = NO_LOG): TradeReads => {
  const first = read();
  let held = { section: first, leagues: leaguesOf(first, log) };
  const ownAccounts = ownAccountsOf(first);
  const leagueOf = (game: Game): LeagueId | null => {
    const section = read();
    if (section !== held.section) {
      held = { section, leagues: leaguesOf(section, log) };
    }
    return held.leagues[game];
  };
  return { poe2League: () => leagueOf('poe2'), leagueOf, ownAccounts: () => ownAccounts };
};

/** The context's reads of one fixed `trade` section; `log` takes the bad-poe1League line (the root hands the daemon log). */
export const tradeReadsOf = (section: unknown, log: WarnLog = NO_LOG): TradeReads =>
  liveTradeReadsOf(() => section, log);

/** The first non-empty own account (the account shop-watch watches), null with none. */
export const firstOwnAccount = (names: readonly string[]): string | null =>
  names.find((name) => name !== '') ?? null;

/**
 * The bank's default identity, so the bank's persistence keys stay when the own transport arrives. Its account
 * is read once at start (the `trade` section is restart-needed), so history acquires are keyed by it.
 */
export const ownIdentityOf = (section: unknown): TransportIdentity => ({
  id: OWN_ID,
  account: firstOwnAccount(ownAccountsOf(section)),
  exit: 'direct',
});

type OwnFactory = (options: {
  readonly identity: TransportIdentity;
  readonly session: SessionStore['source'];
  readonly contact: string;
  readonly version: string;
  readonly http: ReturnType<typeof createGlobalHttp>;
}) => TradeTransport;

type NinjaFactory = (options: {
  readonly http: ReturnType<typeof createGlobalHttp>;
  readonly userAgent: string;
  readonly identity: TransportIdentity;
  readonly clock: MonotonicClock;
  /** Absent = poe.ninja. */
  readonly host?: string;
}) => TradeTransport;

export type ComposedTradeOptions = {
  /** The entry's part: the root builds the ninja transport itself. */
  readonly inputs: Omit<TradeInputs, 'ninja' | 'local'>;
  /** The loaded plugins' transports. Absent = none. */
  readonly local?: Pick<LoadedPlugins, 'rows' | 'ready' | 'chooser'>;
  readonly clock: Clock;
  readonly dataDir: string;
  /** The `trade` section as the settings step left it, undefined when absent. */
  readonly section: unknown;
  readonly version: string;
  readonly http: ReturnType<typeof createGlobalHttp>;
  readonly dpapi: () => Dpapi;
  /** The bare own-transport factory: only compose.ts may name it. */
  readonly own: OwnFactory;
  /** The bare poe.ninja transport factory: only compose.ts may name it. */
  readonly ninja: NinjaFactory;
  /** The bare OAuth transport factory, built beside the own transport. Absent = the PoE2 character doors are not wired. */
  readonly oauth?: (options: OAuthTransportOptions) => (call: OAuthCall) => TradeTransport;
  /** The bare build-site transport factory, one transport a link. Absent = the build-site door is off. */
  readonly buildSite?: (options: BuildSiteTransportOptions) => TradeTransport;
};

type SessionPart = { readonly store: SessionStore | null; readonly error: string | null };
type OwnPart = {
  readonly transport: TradeTransport | null;
  readonly error: string | null;
  /** home's OAuth factory, built only with the own transport (same identity, same contact). */
  readonly oauth: ((call: OAuthCall) => TradeTransport) | null;
};

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const noSession = (error: unknown): SessionPart => ({
  store: null,
  error: `session store: ${messageOf(error)}`,
});

const noOwn = (error: string): OwnPart => ({ transport: null, error, oauth: null });

/** A DPAPI that does not load leaves no session store, and so no own transport. */
export const sessionPartOf = (dataDir: string, dpapi: () => Dpapi): SessionPart => {
  try {
    const store = createSessionStore({ dir: dataDir, dpapi: dpapi() });
    return { store, error: null };
  } catch (error) {
    return noSession(error);
  }
};

// The plain e-mail of a valid section, else why there is none. The settings route stores no other text but ''.
const contactOf = (section: unknown): Result<string, string> => {
  const parsed = TradeSettingsSchema.safeParse(section ?? {});
  if (!parsed.success) {
    return {
      ok: false,
      error: `trade section invalid in settings.json: ${z.prettifyError(parsed.error)}`,
    };
  }
  const contact = parsed.data.contact;
  return contact === undefined || !isPlainEmail(contact)
    ? { ok: false, error: NO_CONTACT_ERROR }
    : { ok: true, value: contact };
};

// A missing or bad contact builds no own transport and names why.
const ownPartOf = (options: ComposedTradeOptions, session: SessionStore): OwnPart => {
  const found = contactOf(options.section);
  if (!found.ok) {
    return noOwn(found.error);
  }
  const contact = found.value;
  const identity = ownIdentityOf(options.section);
  try {
    const transport = options.own({
      identity,
      session: session.source,
      contact,
      version: options.version,
      http: options.http,
    });
    const oauth = options.oauth?.({ identity, contact, http: options.http }) ?? null;
    return { transport, error: null, oauth };
  } catch (error) {
    return noOwn(messageOf(error));
  }
};

// The own transport's contact rule, so a bad section, a missing or a non-email contact builds no ninja transport. It needs no session.
const ninjaOf = (options: ComposedTradeOptions, host?: string): TradeTransport | null => {
  const found = contactOf(options.section);
  return found.ok
    ? options.ninja({
        http: options.http,
        userAgent: userAgentOf({ version: options.version, contact: found.value }),
        identity: ownIdentityOf(options.section),
        clock: { now: options.clock.monoMs, setTimer: options.clock.setTimer },
        ...(host === undefined ? {} : { host }),
      })
    : null;
};

// Built by poe.ninja's contact rule, but the contact is for GGG alone and goes to no build site.
const buildSiteOf = (
  options: ComposedTradeOptions,
): NonNullable<TradeInputs['buildSite']> | null => {
  const { buildSite, http, clock, version, section } = options;
  const contact = contactOf(section);
  return buildSite !== undefined && contact.ok
    ? (host, follow) =>
        buildSite({
          http,
          userAgent: `ExileWorkbench/${version}`,
          identity: ownIdentityOf(section),
          clock: { setTimer: clock.setTimer },
          host,
          follow,
        })
    : null;
};

type LocalParts = NonNullable<ComposedTradeOptions['local']>;
type LocalRow = LocalParts['rows'][number];
type LocalTrade = Pick<LocalParts, 'rows' | 'chooser'> & {
  readonly groups: NonNullable<TradeInputs['local']>;
};

/** Whether ownPartOf will build the own transport: a plain e-mail contact and a session store. */
export const hasOwnTransport = (
  options: Pick<ComposedTradeOptions, 'section' | 'dataDir' | 'dpapi'>,
): boolean => {
  const contact = contactOf(options.section);
  return contact.ok && sessionPartOf(options.dataDir, options.dpapi).store !== null;
};

// Home is every identity's fallback, so with no own transport nothing joins and every row that loaded is off.
const localTradeOf = (local: LocalParts, own: OwnPart): LocalTrade => {
  if (own.transport === null) {
    const rows = local.rows.map((row): LocalRow =>
      row.state === 'ready'
        ? { name: row.name, state: 'off', error: 'no own transport', identities: 0 }
        : row,
    );
    return { groups: [], rows, chooser: null };
  }
  const groups = local.ready.map(({ name, transports }) => ({ module: name, transports }));
  return { groups, rows: local.rows, chooser: local.chooser };
};

const NO_LOCAL = { rows: [], ready: [], chooser: null } as const satisfies NonNullable<
  ComposedTradeOptions['local']
>;

/** The trade context with the trade client's parts: the own transport after the entry's ones, the plugins' after it, and poe.ninja's beside them. */
export const createComposedTrade = (options: ComposedTradeOptions): TradeContext => {
  const session = sessionPartOf(options.dataDir, options.dpapi);
  const own =
    session.store === null
      ? noOwn(session.error ?? 'no session store')
      : ownPartOf(options, session.store);
  const transports =
    own.transport === null
      ? options.inputs.transports
      : [...options.inputs.transports, own.transport];
  const local = localTradeOf(options.local ?? NO_LOCAL, own);
  const context = createTradeContext({
    ...options.inputs,
    transports,
    ninja: ninjaOf(options),
    cdn: ninjaOf(options, CDN_HOST),
    local: local.groups,
    oauth: own.oauth,
    buildSite: buildSiteOf(options),
  });
  return {
    ...context,
    local: { ...context.local, rows: () => local.rows, chooser: local.chooser },
    session: session.store,
    ownError: own.error,
  };
};
