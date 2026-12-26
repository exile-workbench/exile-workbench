// @layer module. S25 R11, AC5: /status reads the PoE1 league through leagueOf and the PoE1 store's health from the daemon view, always sending both members.
import { LeagueIdSchema, type Game, type LeagueId } from '@exile-workbench/contracts';
import { fastify } from 'fastify';
import { describe, expect, it } from 'vitest';
import type { DaemonView } from '../../define-module.ts';
import { useZodProvider } from '../../http/zod-provider.ts';
import { tradeReadsOf } from '../../start/trade.ts';
import { statusModule } from './index.ts';
import { contextOver, getStatus, m1, storePart } from './status.testkit.ts';

const viewWith = (storePoe1: DaemonView['storePoe1']) => (): DaemonView => ({
  version: '0.1.0',
  revision: 'test',
  port: 17_861,
  uptimeMs: 0,
  ready: true,
  store: null,
  ...(storePoe1 === undefined ? {} : { storePoe1 }),
  modules: [],
});

const statusOver = async (
  section: unknown,
  storePoe1: DaemonView['storePoe1'],
): Promise<Awaited<ReturnType<typeof getStatus>>['status']> => {
  const app = useZodProvider(fastify());
  const reads = tradeReadsOf(section);
  const leagueOf = (game: Game): LeagueId | null => reads.leagueOf(game);
  await statusModule.start(
    {
      ...contextOver(app, viewWith(storePoe1)),
      poe2League: reads.poe2League,
      leagueOf,
    },
    {},
  );
  await app.ready();
  const { status } = await getStatus(app);
  await app.close();
  return status;
};

describe('status per game', () => {
  it('trade.poe1League Mercenaries and poe2League Rise of the Abyssal read Mercenaries in config.poe1League and Rise of the Abyssal through leagueOf poe2 and poe2League, an absent poe1League reads an empty string, and storePoe1 is the PoE1 health or null', async () => {
    const section = { poe1League: 'Mercenaries', poe2League: 'Rise of the Abyssal' };
    const health = storePart(m1());
    const reads = tradeReadsOf(section);

    const both = await statusOver(section, health);
    const absent = await statusOver({ poe2League: 'Rise of the Abyssal' }, null);

    expect([reads.leagueOf('poe1'), reads.leagueOf('poe2'), reads.poe2League()]).toEqual([
      LeagueIdSchema.parse('Mercenaries'),
      LeagueIdSchema.parse('Rise of the Abyssal'),
      LeagueIdSchema.parse('Rise of the Abyssal'),
    ]);
    expect([both.config.poe1League, both.config.poe2League, both.storePoe1]).toEqual([
      'Mercenaries',
      'Rise of the Abyssal',
      health,
    ]);
    expect([absent.config.poe1League, absent.storePoe1]).toEqual(['', null]);
    expect(Object.hasOwn(absent, 'storePoe1')).toBe(true);
  });

  it('with the PoE2 ninja module off and ninja-poe1 running, /status.ninja still carries poe1PassAgeMs beside null PoE2 ages', async () => {
    const app = useZodProvider(fastify());
    const base = contextOver(app, viewWith(null));
    await statusModule.start(
      {
        ...base,
        peers: {
          ...base.peers,
          ninjaPoe1: {
            latest: () => null,
            priors: () => [],
            asked: () => null,
            passAgeMs: () => 1234.6,
          },
        },
      },
      {},
    );
    await app.ready();
    const { status } = await getStatus(app);
    await app.close();

    expect(status.ninja).toEqual({ passAgeMs: null, uniquesAgeMs: null, poe1PassAgeMs: 1235 });
  });
});
