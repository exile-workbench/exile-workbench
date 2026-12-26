// @layer e2e. S40 R29, R30 / AC61, AC62: a copied waystone through the route to the real Path of Building and back, on a corpus build held as an imported character, and every modifier of the worst rolls measured on it.
import { loadScaledMs } from '@exile-workbench/config/testing';
import { parseJson } from '@exile-workbench/contracts';
import { WaystoneDangerSchema, WaystoneDangersSchema } from '@exile-workbench/contracts/pob';
import { DANGERS_WITHOUT_NUMBER, WORST_ROLLS, type WaystoneDeps } from '@exile-workbench/pob';
import { afterAll, describe, it, vi } from 'vitest';
import { corpusBuilds } from '../../../../../tools/pob-corpus/src/builds.ts';
import { NOW, pobRigs } from './pob.testkit.ts';
import { realEngines, xmlOf } from './real-engines.testkit.ts';
import type { HeldBuilds } from './waystone-build.ts';
import { measureOver } from './waystone.ts';

const E2E_MS = loadScaledMs(120_000);
const COPY = `Item Class: Waystones
Rarity: Rare
Desolate Route
Waystone (Tier 15)
--------
Revives Available: 0 (augmented)
Monster Effectiveness: +26% (augmented)
Waystone Drop Chance: +135% (augmented)
--------
Item Level: 80
--------
Players in Area are 20% Delirious (enchant)
--------
{ Prefix Modifier "Painful" (Tier: 1) }
24(20-26)% increased Monster Damage
{ Prefix Modifier "Frostbitten" (Tier: 1) }
Monsters deal 24(20-26)% of Damage as Extra Cold
{ Prefix Modifier "Shocking" (Tier: 1) }
Area has patches of Shocked Ground — Unscalable Value
{ Prefix Modifier "Teeming" (Tier: 1) }
20(18-20)% increased Pack Size
{ Suffix Modifier "of Exposure" (Tier: 1) }
-10(-12--9)% maximum Player Resistances
{ Suffix Modifier "of Prisms" (Tier: 1) }
+40% Monster Elemental Resistances
{ Suffix Modifier "of Splitting" (Tier: 1) }
Monsters fire 2 additional Projectiles
{ Suffix Modifier "of Destruction" (Tier: 1) }
Monsters have 293(260-300)% increased Critical Hit Chance
+26(26-30)% to Monster Critical Damage Bonus
{ Suffix Modifier "of Weakness" (Tier: 1) }
Players are periodically Cursed with Elemental Weakness — Unscalable Value
--------
Corrupted
--------
Can be used in a Map Device, allowing you to enter a Map. Waystones can only be used once.
--------
Note: ~b/o 5 exalted
`;

const heldFlameblast = async (): Promise<WaystoneDeps['builds']> => {
  const found = corpusBuilds().find(({ id }) => id === 'p2-flameblast');
  if (found === undefined) {
    throw new Error('the corpus has no p2-flameblast');
  }
  const build: Awaited<ReturnType<HeldBuilds['list']>>[number] = {
    id: 'b0123456789ab',
    game: 'poe2',
    label: 'level 92 Infernalist, Flameblast',
    source: { kind: 'import' },
    fileStamp: null,
    loadedAtMs: NOW,
  };
  const xml = await xmlOf(found.file);
  const never = async (): Promise<never> =>
    Promise.reject(new Error('a waystone only reads the builds'));
  return {
    put: never,
    setMeasured: never,
    broken: never,
    putAuto: never,
    dropAuto: never,
    list: async () => Promise.resolve([build]),
    get: async (id) => Promise.resolve(id === build.id ? { ...build, xml, measured: null } : null),
  };
};

// Kept at this level for what the real Path of Building measures.
describe.concurrent('a copied waystone on the real Path of Building', () => {
  const { start, stopAll } = pobRigs();
  afterAll(stopAll);
  const onFlameblast = async () => {
    const builds = await heldFlameblast();
    const engines = realEngines();
    const waystone = { builds, measure: measureOver({ engines, builds }), pin: '' };
    return { engines, rig: await start({ waystone }) };
  };

  it(
    'is answered with a verdict for each of its modifiers and with the whole map as one state',
    async ({ expect }) => {
      const { engines, rig } = await onFlameblast();
      const payload = JSON.stringify({ itemText: COPY });
      const answer = await rig
        .call('POST', '/pob/waystone', { payload })
        .finally(async () => engines.stop());
      process.stderr.write(`e2e evidence waystone: ${answer.body}\n`);
      const parsed = parseJson(answer.body, WaystoneDangerSchema, 'WaystoneDanger');
      const danger = parsed.ok ? parsed.value : null;

      expect(danger).toMatchObject({ status: 'ok', build: { name: 'Infernalist, Flameblast' } });
      const modifiers = danger?.status === 'ok' ? danger.modifiers : [];
      expect(modifiers.map(({ kind, line }) => [kind, line])).toEqual([
        ['not-measured', 'Monster Effectiveness: +26% (augmented)'],
        ['not-measured', 'Players in Area are 20% Delirious (enchant)'],
        ['measured', '24(20-26)% increased Monster Damage'],
        ['measured', 'Monsters deal 24(20-26)% of Damage as Extra Cold'],
        ['measured', 'Area has patches of Shocked Ground — Unscalable Value'],
        ['loot', '20(18-20)% increased Pack Size'],
        ['measured', '-10(-12--9)% maximum Player Resistances'],
        ['measured', '+40% Monster Elemental Resistances'],
        ['not-measured', 'Monsters fire 2 additional Projectiles'],
        ['measured', 'Monsters have 293(260-300)% increased Critical Hit Chance'],
        ['measured', '+26(26-30)% to Monster Critical Damage Bonus'],
        ['measured', 'Players are periodically Cursed with Elemental Weakness — Unscalable Value'],
      ]);
      const whole = danger?.status === 'ok' ? danger.whole : null;
      const worst = Math.max(
        ...modifiers.map((one) => (one.kind === 'measured' ? one.hitsLostPct : 0)),
      );
      expect(worst).toBeGreaterThan(10);
      expect(whole?.hitsLostPct).toBeGreaterThan(worst);
      expect(whole).toMatchObject({ unmeasured: 3, atLeast: true });
    },
    E2E_MS,
  );

  it(
    'measures every modifier of the worst rolls, none refused and none lost',
    async ({ expect }) => {
      const { engines, rig } = await onFlameblast();
      const dangers = await vi
        .waitFor(
          async () => {
            const { body } = await rig.call('GET', '/pob/waystone/dangers');
            const parsed = parseJson(body, WaystoneDangersSchema, 'WaystoneDangers');
            expect(parsed.ok && parsed.value.status !== 'measuring').toBe(true);
            return parsed.ok ? parsed.value : null;
          },
          { timeout: E2E_MS, interval: 25 },
        )
        .finally(async () => engines.stop());
      process.stderr.write(`e2e evidence dangers: ${JSON.stringify(dangers)}\n`);

      const { modifiers, unmeasured } =
        dangers?.status === 'ok' ? dangers : { modifiers: [], unmeasured: 0 };
      // This build has no figure for a few of them: those are counted, none is lost.
      expect(modifiers.length + unmeasured).toBe(WORST_ROLLS.length + DANGERS_WITHOUT_NUMBER);
      expect(modifiers.length).toBeGreaterThan(WORST_ROLLS.length - 5);
      expect(Math.max(...modifiers.map((one) => one.hitsLostPct))).toBeGreaterThan(20);
    },
    E2E_MS,
  );
});
