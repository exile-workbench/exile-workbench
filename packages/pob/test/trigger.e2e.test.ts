// @layer e2e. S40 R13, R14: what PoB says of a triggered main skill in both games, and which options stand at its own default.
import { loadScaledMs } from '@exile-workbench/config/testing';
import { describe, expect, it } from 'vitest';
import type { BuildFacts } from '../src/engine/protocol.ts';
import { measuredOf, sharedEngine, xmlOf } from './corpus.testkit.ts';
import type { Vendor } from './corpus.testkit.ts';

const ENGINE_MS = loadScaledMs(60_000);
const withEngine = sharedEngine();

const gemXml = (id: string, name: string, skillId: string): string =>
  `<Gem enabled="true" enableGlobal1="true" enableGlobal2="true" count="1" level="10" quality="0" gemId="Metadata/Items/Gems/${id}" nameSpec="${name}" skillId="${skillId}"/>`;

/** The made PoE2 build with Comet in Cast on Critical as its main skill. Its bow skill gives the critical hits. */
const castOnCritical = (xml: string): string => {
  const second =
    '<Skill enabled="true" label="" mainActiveSkill="2" set1="true" set2="true" set3="true">';
  const gems = [
    gemXml('SkillGemCastOnCriticalStrike', 'Cast on Critical', 'MetaCastOnCritPlayer'),
    gemXml('SkillGemComet', 'Comet', 'CometPlayer'),
  ].join('');
  let seen = 0;
  return xml
    .replace('mainSocketGroup="1"', 'mainSocketGroup="2"')
    .replace(/<Skill [^>]*>[\s\S]*?<\/Skill>/g, (skill) => {
      seen += 1;
      return seen === 2 ? `${second}${gems}</Skill>` : skill;
    });
};

const factsOf = async (vendor: Vendor, xml: string): Promise<BuildFacts> =>
  withEngine(
    vendor,
    async (ask) => measuredOf(await ask({ op: 'measure', xml, changes: [] })).facts,
  );

describe('a main skill that is triggered', () => {
  it(
    'names its trigger in PoE1, and the options at the default of PoB',
    { timeout: ENGINE_MS },
    async () => {
      const { mainSkill, config } = await factsOf('pob1', xmlOf('p1-cospri-coc'));
      // The build's own support gem, as its file names it.
      expect(mainSkill?.trigger).toMatchObject({
        by: 'Awakened Cast On Critical Strike',
        counted: 'triggered',
      });
      expect(config.input.get('enemySizePreset')).toBe('Medium');
      expect(config.defaults).toContain('enemySizePreset');
      expect(config.defaults.every((name) => config.input.has(name))).toBe(true);
    },
  );

  it(
    'names its trigger in PoE2, none for a skill cast by hand',
    { timeout: ENGINE_MS },
    async () => {
      const xml = xmlOf('p2-made-two-sets');
      const [byHand, triggered] = await withEngine('pob2', async (ask) => [
        measuredOf(await ask({ op: 'measure', xml, changes: [] })).facts,
        measuredOf(await ask({ op: 'measure', xml: castOnCritical(xml), changes: [] })).facts,
      ]);
      expect(byHand.mainSkill).toMatchObject({ name: 'Lightning Arrow', trigger: null });
      expect(byHand.config.defaults).toContain('enemySizePreset');
      expect(triggered.mainSkill).toMatchObject({
        name: 'Comet',
        trigger: { by: 'Cast on Critical', counted: 'triggered' },
      });
    },
  );
});
