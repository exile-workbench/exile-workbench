// @layer unit. S27 R2-R4 / AC3: the local-module seam through the package barrel: its types resolve and the id rule is the one both loader and module read.
import { describe, expect, expectTypeOf, it } from 'vitest';
import * as trade from './index.ts';
import type {
  Bank,
  LocalModule,
  LocalModuleHost,
  LocalModuleParts,
  TradeTransport,
  TransportChooser,
} from './index.ts';

const idsOf = (parts: Pick<LocalModuleParts, 'transports'>): readonly string[] =>
  parts.transports.map((t) => t.identity.id);

const transportOf = (id: string): TradeTransport => ({
  identity: { id, account: 'x#1', exit: 'proxied' },
  send: async () => Promise.reject(new Error('never sent')),
});

describe('trade barrel local modules', () => {
  it('LocalModule, LocalModuleHost, LocalModuleParts and TransportChooser resolve as types, LOCAL_ID and isLocalIdentityId are exported and a parts object with an id own fails isLocalIdentityId', () => {
    expectTypeOf<Parameters<LocalModule['start']>>().toEqualTypeOf<[host: LocalModuleHost]>();
    expectTypeOf<ReturnType<LocalModule['start']>>().toEqualTypeOf<Promise<LocalModuleParts>>();
    expectTypeOf<LocalModuleParts['chooser']>().toEqualTypeOf<TransportChooser | undefined>();
    expectTypeOf<LocalModuleHost['bank']['estimate']>().toEqualTypeOf<Bank['estimate']>();

    const parts = { transports: [transportOf('own'), transportOf('a-1')] };
    expect(idsOf(parts).map(trade.isLocalIdentityId)).toEqual([false, true]);
    const bad = ['', 'A-1', '1a', 'a_1', 'a.1', `a${'b'.repeat(32)}`, 'a-1\n'];
    expect(bad.map(trade.isLocalIdentityId)).toEqual(bad.map(() => false));
    expect(trade.LOCAL_ID.test('fixture-module')).toBe(true);
    expect(trade.LOCAL_ID.test('../x')).toBe(false);
  });
});
