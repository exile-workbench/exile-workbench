// @layer module. S15d AC4, R5: the composed daemon (runMain) over the real MODULES registers stash and snapshots in section wealth for PoE1, stash sits after lifecycle and before hub, and screens.ts holds both lines in nav order.
import { HubScreensAnswerSchema } from '@exile-workbench/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { callComposed as call, composedDaemons, screensTsIds } from './composed-daemon.testing.ts';
import { MODULES } from './modules.ts';

const WEALTH_IDS = ['stash', 'snapshots'] as const;
// One in-process daemon start and stop over a fresh store, under gate load.
const TEST_TIMEOUT_MS = 30_000;

describe('Wealth screens registration', () => {
  const daemons = composedDaemons();
  afterEach(daemons.clean);

  it(
    'stash is the last module and records stash and snapshots in section wealth for poe1, and screens.ts holds both ids',
    async () => {
      // D-S15d-X1: S14 R1 keeps hub last, so stash is the last module before it.
      expect(MODULES.map((m) => m.name).slice(-3)).toEqual(['lifecycle', 'stash', 'hub']);

      const daemon = await daemons.start(await daemons.folder('ew-hub-wealth-'));
      const answer = await call(daemon, { method: 'GET', path: '/hub/screens' });
      expect(answer.status).toBe(200);
      const wealth = HubScreensAnswerSchema.parse(answer.body).screens.filter(
        (s) => s.section === 'wealth',
      );
      expect(wealth).toEqual([
        {
          id: 'stash',
          section: 'wealth',
          title: 'Stash',
          games: ['poe1'],
          noData: {},
          module: 'stash',
        },
        {
          id: 'snapshots',
          section: 'wealth',
          title: 'Snapshots',
          games: ['poe1'],
          noData: {},
          module: 'stash',
        },
      ]);

      expect(await screensTsIds(WEALTH_IDS)).toEqual([...WEALTH_IDS]);
    },
    TEST_TIMEOUT_MS,
  );
});
