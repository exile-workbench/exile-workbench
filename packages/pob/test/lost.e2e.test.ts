// @layer e2e. S40 R11a, AC53, AC54: what a build's text names is held against what PoB took: an unknown gem, an item PoB cannot read, the main skill. That no other build has a loss is checked over the corpus (`compareBuilds`).
import { loadScaledMs } from '@exile-workbench/config/testing';
import { describe, expect, it } from 'vitest';
import type { Lost } from '../src/engine/protocol.ts';
import { measuredOf, withEngine, xmlOf } from './corpus.testkit.ts';
import type { Vendor } from './corpus.testkit.ts';
import { sharedPobs } from './pob.testkit.ts';

const ENGINE_MS = loadScaledMs(90_000);
const shared = sharedPobs();
const NOTHING = { gems: [], items: [], elsewhere: [], mainSkill: null } as const;

const lostOf = async (vendor: Vendor, xmls: readonly string[]): Promise<readonly Lost[]> =>
  withEngine(vendor, async (ask) => {
    const all: Lost[] = [];
    for (const xml of xmls) {
      all.push(measuredOf(await ask({ op: 'measure', xml, changes: [] })).facts.lost);
    }
    return all;
  });

/** Every gem of this name under a name and ids no PoB knows. */
const withoutGem = (xml: string, name: string, other: string): string =>
  xml.replaceAll(/<Gem [^>]*>/g, (tag) =>
    tag.includes(`nameSpec="${name}"`)
      ? tag
          .replace(/ gemId="[^"]*"/, (id) =>
            id.includes('Support') ? ' gemId="SupportGemBogus"' : ' gemId="SkillGemBogus"',
          )
          .replace(/ skillId="[^"]*"/, '')
          .replace(/ variantId="[^"]*"/, '')
          .replace(/ nameSpec="[^"]*"/, ` nameSpec="${other}"`)
      : tag,
  );

describe('what the text names and PoB did not take', () => {
  it('is named in PoE2, the gem of the main skill too', { timeout: ENGINE_MS }, async () => {
    const xml = xmlOf('p2-made-stages');
    const support = withoutGem(xml, 'Rage I', 'Bogus Support');
    const all = await lostOf('pob2', [
      support,
      withoutGem(xml, 'Lightning Arrow', 'Bogus Skill'),
      xml.replaceAll('Warmonger Bow', 'Bogus Bow Of Nothing'),
      support.replaceAll(/<Gem [^>]*Bogus Support[^>]*>/g, (tag) =>
        tag.replace(' enabled="true"', ' enabled="false"'),
      ),
    ]);
    expect(all).toEqual([
      { ...NOTHING, gems: ['Bogus Support'] },
      { ...NOTHING, gems: ['Bogus Skill'], mainSkill: { name: 'Bogus Skill', known: false } },
      {
        ...NOTHING,
        items: [{ slot: 'Weapon 1', name: 'Corpus Bow, Bogus Bow Of Nothing', why: 'unread' }],
        elsewhere: [1, 3].map((set) => ({
          ...{ slot: 'Weapon 1', name: 'Corpus Bow, Bogus Bow Of Nothing', set },
        })),
      },
      NOTHING,
    ]);
  });

  it('stays named in a stage that was not active', { timeout: ENGINE_MS }, async () => {
    await shared.withPob(async (pob) => {
      // The helmet PoB cannot read stands in the stage Campaign alone, the build is on Maps.
      const xml = xmlOf('p2-made-stages')
        .replace(/(<ItemSet id="1"[^>]*>)/, '$1<Slot itemId="99" itemPbURL="" name="Helmet"/>')
        .replace(
          /<ItemSet /,
          '<Item id="99">\nRarity: NORMAL\nBogus Hat Of Nothing\n</Item><ItemSet ',
        );
      const id = await pob.made('load', { xml });
      const other = await pob.made('change', {
        build_id: id,
        changes: [{ kind: 'config', option: 'enemyIsBoss', value: 'Uber' }],
      });
      expect((await pob.answered('stats', { build_id: other })).text).not.toContain('Bogus Hat');
      const campaign = await pob.made('change', {
        build_id: other,
        changes: [{ kind: 'stage', title: 'Campaign' }],
      });
      expect((await pob.answered('stats', { build_id: campaign })).text).toContain(
        `1 items are not in the numbers since the load of ${id}: Helmet: Bogus Hat Of Nothing`,
      );
    });
  });

  it('names a gem of PoE1, one this PoB renamed since too', { timeout: ENGINE_MS }, async () => {
    const xml = xmlOf('p1-cospri-coc');
    expect(await lostOf('pob1', [withoutGem(xml, 'Cyclone', 'Bogus Skill')])).toEqual([
      { ...NOTHING, gems: ['Bogus Skill', 'Blood Magic'] },
    ]);
  });
});
