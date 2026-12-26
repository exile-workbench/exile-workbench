// @layer unit. S31 R9 over S23 R25: the Economy screen's PoE1 page read takes the stored pass through the ninja-poe1
// peer's marking reader, never its status read, as the agent doors do.
import { LeagueIdSchema } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { basePeers, testModuleContext } from '../../module-context.testing.ts';
import { poe1EconomySourceOf } from './economy-poe1-source.ts';

const LEAGUE = LeagueIdSchema.parse('Mercenaries');

describe('Economy PoE1 source', () => {
  it("a PoE1 page read with no pass answers none through the ninja-poe1 peer's marking reader, never its status read", () => {
    const reads: string[] = [];
    const ctx = testModuleContext('ninja', {
      storeFor: () => ({ ok: true, value: testModuleContext('poe1-store').store }),
      leagueOf: (game) => (game === 'poe1' ? LEAGUE : null),
      peers: {
        ...basePeers(),
        ninjaPoe1: {
          latest: () => {
            reads.push('latest');
            return null;
          },
          priors: () => [],
          asked: () => {
            reads.push('asked');
            return null;
          },
          passAgeMs: () => null,
        },
      },
    });
    const source = poe1EconomySourceOf(ctx)();
    expect(source.ok && [source.value.league(), source.value.latest(LEAGUE)]).toEqual([
      LEAGUE,
      null,
    ]);
    expect(reads).toEqual(['asked']);
  });
});
