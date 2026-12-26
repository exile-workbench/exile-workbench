// @layer module. S15b AC25, R22: the composed daemon (runMain) over the real MODULES lists my-market and sales in section sell, answers GET /hub/data/my-market/items, and screens.ts holds both lines.
import { HubScreensAnswerSchema } from '@exile-workbench/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { callComposed as call, composedDaemons, screensTsIds } from './composed-daemon.testing.ts';

const SELL_IDS = ['my-market', 'sales'] as const;
// One in-process daemon start and stop over a fresh store, under gate load.
const TEST_TIMEOUT_MS = 30_000;

describe('compose hub sell', () => {
  const daemons = composedDaemons();
  afterEach(daemons.clean);

  it(
    "the composed daemon lists my-market and sales in section sell with games poe1 and poe2 and no noData on GET /hub/screens, answers GET /hub/data/my-market/items, and S14's screens contract test passes with both ids in screens.ts",
    async () => {
      const daemon = await daemons.start(await daemons.folder('ew-hub-sell-'));

      const answer = await call(daemon, { method: 'GET', path: '/hub/screens' });
      expect(answer.status).toBe(200);
      const sell = HubScreensAnswerSchema.parse(answer.body).screens.filter(
        (s) => s.section === 'sell',
      );
      expect(sell).toEqual([
        {
          id: 'my-market',
          section: 'sell',
          title: 'My market',
          games: ['poe1', 'poe2'],
          noData: {},
          module: 'market-watch',
        },
        {
          id: 'sales',
          section: 'sell',
          title: 'Sales',
          games: ['poe1', 'poe2'],
          noData: {},
          module: 'sales-watch',
        },
      ]);

      // An empty store: no listing, so the items answer is empty and well-formed.
      const items = await call(daemon, {
        method: 'GET',
        path: '/hub/data/my-market/items?league=Standard',
      });
      expect(items).toEqual({ status: 200, body: { ok: true, league: 'Standard', items: [] } });

      expect(await screensTsIds(SELL_IDS)).toEqual([...SELL_IDS]);
    },
    TEST_TIMEOUT_MS,
  );
});
