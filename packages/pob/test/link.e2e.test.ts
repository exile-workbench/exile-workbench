// @layer e2e. S43 AC18: the recorded codes of both games behind a link of a build site, loaded by a real PoB. The site's answer is played from its recording: nobody is asked.
import { loadScaledMs, readFixture } from '@exile-workbench/config/testing';
import { AgentBuildSiteAnswerSchema } from '@exile-workbench/contracts';
import type { AgentBuildSiteAnswer, AgentBuildSiteQuery } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { corpusBuilds } from '../../../tools/pob-corpus/src/builds.ts';
import { opens } from '../src/builds/read-build.ts';
import { fakeDoors } from '../src/doors/doors.testkit.ts';
import { xmlOf } from './corpus.testkit.ts';
import { sharedPobs, toldOutputs, withFolder, wrongOutputs } from './pob.testkit.ts';

const POB_MS = loadScaledMs(60_000);
const shared = sharedPobs();

/** The builds whose corpus file is the body pobb.in answered (PROVENANCE.md beside them). */
const RECORDED = corpusBuilds().filter(
  ({ file, whatIfOf }) => file.includes('/pobbin/') && whatIfOf === undefined,
);
const addressOf = (corpus: string): string => `https://pobb.in/${corpus}`;

/** What the daemon's door makes of the recorded body, line 1 of the file, behind a link of PoE1: it judges the game by this same function. */
const answerFor = (corpus: string, file: string): AgentBuildSiteAnswer => {
  const [code = ''] = readFixture(file).split('\n');
  const game = opens(code)?.game;
  return AgentBuildSiteAnswerSchema.parse({
    ...{ ok: true, site: 'pobbin', game, id: corpus, code },
    fetchedAt: '2026-12-14T07:00:00.000Z',
    ...(game === 'poe1' ? {} : { linkGame: 'poe1' }),
  });
};

const LoadedSchema = z.object({
  build_id: z.string(),
  basis: z.object({ game: z.string() }),
});
const OTHER_GAME =
  'WARNING: the link is one of Path of Exile 1, the build behind it is of Path of Exile 2 and is loaded as that';

describe('the recorded codes', () => {
  it(
    'load to their corpus numbers, a wrong game in the link is named',
    async () => {
      const doors = fakeDoors({ buildSite: RECORDED.map(({ id, file }) => answerFor(id, file)) });
      const wrong: string[] = [];
      const told: unknown[] = [];
      const use: Parameters<typeof shared.withPobIn>[1] = async (pob) => {
        for (const { id: corpus } of RECORDED) {
          const { text, data } = await pob.answered('load', { link: addressOf(corpus) });
          const { build_id: id, basis } = LoadedSchema.parse(data);
          told.push([corpus, basis.game, text.includes(OTHER_GAME)]);
          const expected = toldOutputs(corpus);
          // Its file was made on a tree of before 1_0 and holds no quest reward: `load` counts those of an older PoB.
          const isOlder = corpus === 'p2-flameblast';
          const same = isOlder ? await pob.made('load', { xml: xmlOf(corpus) }) : null;
          const wanted = same === null ? expected : await pob.outputs(same, [...expected.keys()]);
          wrong.push(...(await wrongOutputs(pob, id, wanted)));
        }
      };
      await withFolder(async (dir) => shared.withPobIn(dir, use, { doors: doors.port }));

      expect(wrong).toEqual([]);
      expect(told).toEqual([
        ['p1-rf-stages', 'poe1', false],
        ['p1-spectre', 'poe1', false],
        ['p1-ci-winter-orb', 'poe1', false],
        ['p1-summoner-import', 'poe1', false],
        ['p2-flameblast', 'poe2', true],
      ]);
      const links = RECORDED.map(({ id }): AgentBuildSiteQuery => ({ link: addressOf(id) }));
      expect(doors.asked.map(([, ask]) => ask)).toEqual(links);
    },
    2 * POB_MS,
  );
});
