// @layer unit. S8 final review M1 (S3 R3, S8 R3, spec Q12), S43 R18, R22: the ninja and the build-site transports are built only for a contact the own transport accepts.
import type { BuildSiteTransportOptions, TradeTransport } from '@exile-workbench/trade';
import { describe, expect, it } from 'vitest';
import type { Clock } from '../adapters/clock.ts';
import {
  createComposedTrade,
  firstOwnAccount,
  ownAccountsOf,
  ownIdentityOf,
  tradeReadsOf,
  type ComposedTradeOptions,
} from './trade.ts';

const stillClock = {
  nowMs: () => 1_800_000_000_000,
  monoMs: () => 0,
  sleep: async () => Promise.resolve(),
  setTimer: () => () => undefined,
  random: () => 0,
  runId: () => '0'.repeat(32),
} as const satisfies Clock;

const unused = (): never => {
  throw new Error('not used');
};

/** Options whose ninja factory records each User-Agent it is built with; DPAPI fails, so no session store and no disk. */
const optionsOf = (section: unknown) => {
  const userAgents: string[] = [];
  const hosts: (string | null)[] = [];
  const ninja: ComposedTradeOptions['ninja'] = (o): TradeTransport => {
    userAgents.push(o.userAgent);
    hosts.push(o.host ?? null);
    return { identity: o.identity, send: unused };
  };
  const options: ComposedTradeOptions = {
    inputs: { transports: [] },
    clock: stillClock,
    dataDir: 'unused',
    section,
    version: '0.1.0',
    http: unused,
    dpapi: () => {
      throw new Error('no DPAPI in a unit test');
    },
    own: unused,
    ninja,
  };
  return { options, userAgents, hosts };
};

describe('createComposedTrade build sites', () => {
  it('builds a transport a link with the name and the version alone, and none without a contact', () => {
    const built: BuildSiteTransportOptions[] = [];
    const composed = (section: unknown) =>
      createComposedTrade({
        ...optionsOf(section).options,
        buildSite: (o) => {
          built.push(o);
          return { identity: o.identity, userAgent: o.userAgent, send: unused };
        },
      });
    const follow: BuildSiteTransportOptions['follow'] = () => ({ path: null, host: 'pobb.in' });

    const transport = composed({ contact: 'user@example.com', ownAccounts: ['a'] }).buildSite?.(
      'pobb.in',
      follow,
    );
    expect(transport?.userAgent).toBe('ExileWorkbench/0.1.0');
    expect(built.map((o) => [o.host, o.userAgent])).toEqual([['pobb.in', 'ExileWorkbench/0.1.0']]);
    expect(built[0]?.follow).toBe(follow);

    for (const section of [undefined, { contact: 'a@b@c' }, { contact: 42 }]) {
      expect(composed(section).buildSite, JSON.stringify(section)).toBeNull();
    }
    expect(built).toHaveLength(1);
  });
});

describe('createComposedTrade ninja', () => {
  it('builds the ninja transport for a plain e-mail contact and none for a contact the own transport refuses', () => {
    const plain = optionsOf({ contact: 'user@example.com' });
    const composed = createComposedTrade(plain.options);
    expect(composed.ninja).not.toBeNull();
    // S37 R2: the same factory builds the exchange digest's transport, GGG's CDN as its host.
    expect(composed.cdn).not.toBeNull();
    expect(plain.hosts).toEqual([null, 'https://web.poecdn.com']);
    expect(plain.userAgents).toEqual([
      'ExileWorkbench/0.1.0 (contact: user@example.com)',
      'ExileWorkbench/0.1.0 (contact: user@example.com)',
    ]);

    for (const contact of ['not-an-email', 'a@b@c', 'user (x)@example.com', '@example.com']) {
      const refused = optionsOf({ contact });
      const none = createComposedTrade(refused.options);
      expect(none.ninja, contact).toBeNull();
      expect(none.cdn, contact).toBeNull();
      expect(refused.userAgents, contact).toEqual([]);
    }
  });
});

describe('trade start', () => {
  it('ownAccounts a, b builds the own identity with account a, an empty first name is skipped, and an empty list builds account null', () => {
    const identityOf = (ownAccounts: readonly string[]) =>
      createComposedTrade(optionsOf({ contact: 'user@example.com', ownAccounts }).options).ninja
        ?.identity;
    expect(identityOf(['a', 'b'])).toEqual({ id: 'own', account: 'a', exit: 'direct' });
    expect(identityOf(['', 'b'])).toEqual({ id: 'own', account: 'b', exit: 'direct' });
    expect(identityOf([])).toEqual({ id: 'own', account: null, exit: 'direct' });
    expect(ownIdentityOf({ ownAccounts: ['a', 'b'] }).account).toBe('a');
    expect(firstOwnAccount(['', ''])).toBeNull();
  });
});

describe('ownAccountsOf', () => {
  it('reads the listed own accounts, and an absent section, an absent list or an invalid section is the empty list', () => {
    expect(ownAccountsOf({ ownAccounts: ['Me#1', 'Alt#2'] })).toEqual(['Me#1', 'Alt#2']);
    expect(ownAccountsOf(undefined)).toEqual([]);
    expect(ownAccountsOf({ contact: 'user@example.com' })).toEqual([]);
    expect(ownAccountsOf({ ownAccounts: 'Me#1' })).toEqual([]);
    expect(ownAccountsOf({ ownAccounts: ['Me#1'], unknown: true })).toEqual([]);
  });

  it('the context reads carry the league and the own accounts of the section', () => {
    const reads = tradeReadsOf({ poe2League: 'Dawn', ownAccounts: ['Me#1', 'Alt#2'] });
    expect(reads.poe2League()).toBe('Dawn');
    expect(reads.ownAccounts()).toEqual(['Me#1', 'Alt#2']);
    expect(tradeReadsOf(undefined).ownAccounts()).toEqual([]);
  });
});
