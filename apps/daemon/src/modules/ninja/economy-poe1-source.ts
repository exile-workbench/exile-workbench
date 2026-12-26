// The Economy screen's PoE1 source (S31 R9): the stored ninja-poe1 pass of the PoE1 league, read per request through the
// `ninjaPoe1` peer (ninja-poe1 registers after this module): poe1EconomySourceOf.
import type { Result } from '@exile-workbench/contracts';
import type { BaseContext } from '../../define-module.ts';
import type { Poe1EconomySource } from './economy-poe1.ts';

/** S31 R9 over S23 R25: the screen's PoE1 read is an ask, so a missing or old pass is marked wanted. */
export const poe1EconomySourceOf =
  (ctx: Pick<BaseContext, 'storeFor' | 'peers' | 'leagueOf'>) =>
  (): Result<Poe1EconomySource, string> => {
    const store = ctx.storeFor?.('poe1');
    return store?.ok === true
      ? {
          ok: true,
          value: {
            latest: (league) => ctx.peers.ninjaPoe1?.asked(league) ?? null,
            league: () => ctx.leagueOf?.('poe1') ?? null,
          },
        }
      : { ok: false, error: 'the PoE1 store is not open' };
  };
