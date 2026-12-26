// @layer e2e. S43 R38, AC27: the kind `tree` on a real PoB, put on a copy of a corpus build that lost its tree.
import { loadScaledMs } from '@exile-workbench/config/testing';
import { describe, expect, it } from 'vitest';
import { parseBuildXml } from '../src/builds/build-id.ts';
import { treeSource } from '../src/changes/tree-source.ts';
import type { Change } from '../src/engine/protocol.ts';
import {
  expectedOutputs,
  measuredOf,
  outputDifferences,
  sharedEngine,
  withEngine,
  xmlOf,
  type Ask,
  type Vendor,
} from './corpus.testkit.ts';
import { refusalOf, toldOf } from './try.testkit.ts';

const ENGINE_MS = loadScaledMs(90_000);
/** The quest rewards of `p2-made-two-sets`. */
const REWARDS = [
  ...['9654', '14354', '17386', '34570', '46213', '48343', '49123', '49308', '55625'],
] as const;
const onEngine = sharedEngine();

type TreeChange = Extract<Change, { readonly kind: 'tree' }>;

/** The active tree of a build as PoB saves it: a raw old file names passives PoB drops. */
const treeOf = async (ask: Ask, xml: string): Promise<TreeChange> => {
  const boss = { kind: 'config', option: 'enemyIsBoss', value: 'Pinnacle' } as const;
  const saved = measuredOf(await ask({ op: 'measure', xml, changes: [boss] }));
  return cutTree(saved.xml, saved.facts.sets.trees.active);
};

const cutTree = (xml: string, place: number): TreeChange => {
  const root = parseBuildXml(xml);
  const source = root.ok ? treeSource(root.value, place) : null;
  if (source === null) {
    throw new Error(`no tree ${String(place)}`);
  }
  return { kind: 'tree', xml: source, tree: 1 };
};

/** The build with every tree empty: no passive, pick, weapon set or jewel. A quest reward is a fact of the character and stays. */
const withoutTree = (xml: string): string =>
  xml
    .replaceAll(/(?<=<Spec\b[^>]*?\bnodes=")[^"]*/gu, (nodes) =>
      nodes
        .split(',')
        .filter((passive) => REWARDS.some((id) => id === passive))
        .join(','),
    )
    .replaceAll(/(<Spec\b[^>]*?\bmasteryEffects=")[^"]*"/gu, '$1"')
    .replaceAll(/<WeaponSet\d[^>]*\/>/gu, '')
    .replaceAll(/<(?:AttributeOverride|VariantOverride|Override|Socket) [^>]*\/>/gu, '')
    .replaceAll(/<Override [^>]*>[\s\S]*?<\/Override>/gu, '');

const CASES: readonly { readonly vendor: Vendor; readonly id: string }[] = [
  { vendor: 'pob2', id: 'p2-made-two-sets' },
  { vendor: 'pob1', id: 'p1-cospri-coc' },
] as const;

describe('the tree of another build', () => {
  it.each(CASES)(
    'gives the numbers of the corpus file, picks, weapon sets and clusters included: $id',
    async ({ vendor, id }) => {
      const copy = withoutTree(xmlOf(id));
      const { bare, tried, stored } = await onEngine(vendor, async (ask) => {
        const changes = [await treeOf(ask, xmlOf(id))];
        return {
          bare: measuredOf(await ask({ op: 'measure', xml: copy, changes: [] })),
          tried: toldOf(await ask({ op: 'try', xml: copy, changes })),
          stored: measuredOf(await ask({ op: 'measure', xml: copy, changes })).xml,
        };
      });
      // A process that has not seen the change.
      const again = await withEngine(vendor, async (ask) =>
        measuredOf(await ask({ op: 'measure', xml: stored, changes: [] })),
      );

      expect(bare.facts.identity.passives).toBe(0);
      expect(outputDifferences(expectedOutputs(id), bare.outputs)).not.toEqual([]);
      expect(outputDifferences(expectedOutputs(id), tried.after.outputs)).toEqual([]);
      expect(outputDifferences(expectedOutputs(id), again.outputs)).toEqual([]);
      expect(tried.notes.touched).toContainEqual({ kind: 'set', list: 'tree' });
      expect(tried.after.facts.passives.asked.length).toBeGreaterThan(50);
      expect(tried.after.facts.passives).toEqual(again.facts.passives);
    },
    3 * ENGINE_MS,
  );

  it(
    'takes the place of the jewels too: a socket it has empty is empty after it',
    async () => {
      const id = 'p1-cospri-coc';
      const told = await onEngine('pob1', async (ask) => {
        const tree = await treeOf(ask, withoutTree(xmlOf(id)));
        return toldOf(await ask({ op: 'try', xml: xmlOf(id), changes: [tree] }));
      });

      const jewels = ({ facts }: typeof told.base): number =>
        facts.items.filter(({ slot }) => slot.startsWith('Jewel ')).length;
      expect([jewels(told.base), jewels(told.after)]).toEqual([13, 0]);
      expect(told.after.facts.identity.passives).toBe(0);
    },
    ENGINE_MS,
  );

  it(
    'comes with its own version, and one of another class or with a part PoB drops is refused',
    async () => {
      const id = 'p1-cospri-coc';
      await onEngine('pob1', async (ask) => {
        const xml = xmlOf(id);
        const asked = async (change: TreeChange) => ask({ op: 'try', xml, changes: [change] });
        const own = await treeOf(ask, withoutTree(xml));
        const newer = { ...own, xml: own.xml.replace('treeVersion="3_13"', 'treeVersion="3_25"') };

        const told = toldOf(await asked(newer));
        expect(told.base.facts.identity.treeVersion).toBe('3_13');
        expect(told.after.facts.identity.treeVersion).toBe('3_25');

        expect(refusalOf(await asked(await treeOf(ask, xmlOf('p1-vortex'))))).toEqual({
          code: 'does-not-fit',
          message: 'the other tree is of the class Witch, this build is of Ranger',
        });
        const raw = refusalOf(await asked(cutTree(xml, 1)));
        expect(raw.code).toBe('not-applied');
        expect(raw.message).toMatch(
          /^PoB did not keep all of the other tree, it lacks: passives \(/u,
        );
        expect(refusalOf(await asked({ ...own, tree: 2 }))).toMatchObject({
          code: 'unknown-stage',
        });
        const unserved = own.xml.replace('treeVersion="3_13"', 'treeVersion="9_9"');
        expect(refusalOf(await asked({ ...own, xml: unserved }))).toMatchObject({
          code: 'does-not-fit',
        });
      });
    },
    ENGINE_MS,
  );
});
