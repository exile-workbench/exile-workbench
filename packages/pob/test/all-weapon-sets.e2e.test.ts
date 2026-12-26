// @layer e2e. The seam: which weapon set PoB runs a skill on, and which one it cannot run on, is PoB's own answer. Every skill put on one set by one change, in the words of a caller.
import { loadScaledMs } from '@exile-workbench/config/testing';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { fileOf } from './corpus.testkit.ts';
import { sharedPobs, type Opened } from './pob.testkit.ts';

const GAME_MS = loadScaledMs(90_000);
const shared = sharedPobs();

// A bow with Lightning Arrow in set 1, a spear with Whirling Slash in set 2, Herald of Thunder and Mirage Deadeye in both.
const loaded = async (pob: Opened): Promise<string> =>
  await pob.made('load', { xml: fileOf('p2-made-two-sets') });

const SPEAR = { kind: 'main-skill', skill: 'Whirling Slash' } as const;
const ALL = { kind: 'weapon-sets', skill: 'all', sets: [2] } as const;
const MOVED = /on weapon set 2 now: Herald of Thunder; Mirage Deadeye(?!; Mirage)/u;
const STAYS =
  /not on weapon set 2: Lightning Arrow \(Main Hand weapon is not usable with this skill\)/u;
const APART =
  'Skills on the other weapon set, counted without what set 2 gives them: Herald of Thunder, Mirage Deadeye. {"kind":"weapon-sets","skill":"all","sets":[2]} puts every skill that can run there on set 2';

describe('all skills on one weapon set', () => {
  it(
    'names those that went and those that cannot run there, in try, change and rank, and then no skill stands apart',
    async () => {
      await shared.withPob(async (pob) => {
        const id = await loaded(pob);
        const changes = [SPEAR, ALL];

        const tried = await pob.answered('try', { build_id: id, changes });
        const ranked = await pob.answered('rank', {
          ...{
            build_id: id,
            candidates: [
              { name: 'together', changes },
              { name: 'apart', changes: [SPEAR] },
            ],
          },
        });
        const spear = await pob.made('change', { build_id: id, changes: [SPEAR] });
        const apart = await pob.answered('stats', { build_id: spear });
        const together = await pob.answered('change', { build_id: spear, changes: [ALL] });

        for (const { text } of [tried, ranked, together]) {
          expect(text).toMatch(MOVED);
          expect(text).toMatch(STAYS);
        }
        expect(apart.text).toContain(APART);
        expect(together.text).not.toContain('Skills on the other weapon set');
        const { build_id: made } = z.object({ build_id: z.string() }).parse(together.data);
        const again = await pob.answered('try', { build_id: made, changes: [ALL] });
        expect(again.text).toContain(
          'every skill that can run on weapon set 2 stands on it already',
        );
      });
    },
    GAME_MS,
  );

  it(
    'leaves a skill its weapon grants on the set of that weapon, and says so',
    async () => {
      await shared.withPob(async (pob) => {
        const id = await pob.made('load', { xml: fileOf('p2-flameblast') });

        const { text } = await pob.answered('try', { build_id: id, changes: [ALL] });

        expect(text).toContain(
          'not on weapon set 2: Unleash (Weapon 1 grants it, so it runs on the set of that slot)',
        );
      });
    },
    GAME_MS,
  );
});
