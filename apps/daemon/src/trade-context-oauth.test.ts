// @layer module (the session store probes a data folder that does not exist). S35 R3, R5: the PoE2 characters' OAuth
// transport is built only beside the own transport, on home's identity.
import type { OAuthCall, OAuthTransportOptions, TradeTransport } from '@exile-workbench/trade';
import { describe, expect, it } from 'vitest';
import type { Clock } from './adapters/clock.ts';
import { createComposedTrade, type ComposedTradeOptions } from './start/trade.ts';

const TOKEN = 'TOKEN-CANARY-oauth-5e1d';
const CALL = { token: TOKEN, version: '0.23.1' } as const satisfies OAuthCall;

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

type Bare = {
  readonly factory: (options: OAuthTransportOptions) => (call: OAuthCall) => TradeTransport;
  readonly built: OAuthTransportOptions[];
};

/** An OAuth factory recording what it was built with. */
const bareOAuth = (): Bare => {
  const built: OAuthTransportOptions[] = [];
  const factory = (options: OAuthTransportOptions) => {
    built.push(options);
    return (call: OAuthCall): TradeTransport => ({
      identity: options.identity,
      userAgent: `OAuth pob/${call.version} (contact: ${options.contact})`,
      send: unused,
    });
  };
  return { factory, built };
};

const optionsOf = (
  section: unknown,
  oauth: Bare,
  dpapi: ComposedTradeOptions['dpapi'],
): ComposedTradeOptions => ({
  inputs: { transports: [] },
  clock: stillClock,
  dataDir: 'B:\\ew-test-no-such-folder-5e1d',
  section,
  version: '0.1.0',
  http: unused,
  dpapi,
  own: (o) => ({ identity: o.identity, send: unused }),
  ninja: (o) => ({ identity: o.identity, send: unused }),
  oauth: oauth.factory,
});

const fakeDpapi = () => ({
  protect: (b: Uint8Array) => b,
  unprotect: (b: Uint8Array) => b,
});

describe('OAuth transport in the trade context', () => {
  it("is built once beside the own transport on home's identity and contact, and the token stays out of its identity and fields", () => {
    const oauth = bareOAuth();
    const section = { contact: 'user@example.com', ownAccounts: ['Account1#0001'] };
    const context = createComposedTrade(optionsOf(section, oauth, fakeDpapi));
    const transport = context.oauth?.(CALL);
    const home = { id: 'own', account: 'Account1#0001', exit: 'direct' };

    expect(oauth.built.map((b) => [b.identity, b.contact])).toEqual([[home, 'user@example.com']]);
    expect(transport?.identity).toEqual(home);
    const fields = JSON.stringify([transport?.identity, transport?.userAgent, oauth.built]);
    expect(fields).not.toContain(TOKEN);
  });

  it('with no contact or no DPAPI the member is null and the context still builds', () => {
    const noContact = createComposedTrade(optionsOf({}, bareOAuth(), fakeDpapi));
    const noDpapi = createComposedTrade(
      optionsOf({ contact: 'user@example.com' }, bareOAuth(), () => {
        throw new Error('no DPAPI');
      }),
    );

    expect(noContact.oauth).toBeNull();
    expect(noContact.ownError).toBe('Add your e-mail in Configure');
    expect(noDpapi.oauth).toBeNull();
    expect(noDpapi.ownError).toMatch(/^session store: /u);
  });
});
