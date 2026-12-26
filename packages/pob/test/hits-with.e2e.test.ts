// @layer e2e. S42 R8: the slots of the weapons the main skill hits with, as each Path of Building marks them: an attack of one weapon, of two, and a spell.
import { loadScaledMs } from '@exile-workbench/config/testing';
import { describe, expect, it } from 'vitest';
import { measuredOf, withEngine, xmlOf, type Vendor } from './corpus.testkit.ts';

const ENGINE_MS = loadScaledMs(60_000);

/** The main skill of each build with the weapons it hits with. */
const hitsOf = async (vendor: Vendor, builds: readonly string[]) =>
  withEngine(vendor, async (ask) => {
    const found: (readonly [string, readonly string[] | undefined])[] = [];
    for (const build of builds) {
      const { mainSkill } = measuredOf(
        await ask({ op: 'measure', xml: xmlOf(build), changes: [] }),
      ).facts;
      found.push([mainSkill?.name ?? 'none', mainSkill?.hitsWith]);
    }
    return found;
  });

describe('the weapons the main skill hits with', () => {
  it('are both, one or none in PoE1', { timeout: ENGINE_MS }, async () => {
    expect(await hitsOf('pob1', ['p1-dual-savior', 'p1-toxic-rain', 'p1-vortex'])).toEqual([
      [expect.any(String), ['Weapon 1', 'Weapon 2']],
      ['Toxic Rain', ['Weapon 1']],
      ['Vortex', []],
    ]);
  });

  it('are the bow or none in PoE2', { timeout: ENGINE_MS }, async () => {
    expect(await hitsOf('pob2', ['p2-made-two-sets', 'p2-flameblast'])).toEqual([
      ['Lightning Arrow', ['Weapon 1']],
      ['Flameblast', []],
    ]);
  });
});
