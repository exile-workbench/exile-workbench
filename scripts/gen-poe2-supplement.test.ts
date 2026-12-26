// @layer module. S6 R14 (amended 13.12.2026): the committed PoE2 supplement is what gen-poe2-supplement builds from its recorded sources and the pinned vendor/ee2, a row EE2 caught up on drops out, and a missing input does not run (exit 2).
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { runScript, tempFolders } from '../apps/overlay/build/fake-vendor.ts';
import { loadScaledMs } from '../packages/config/testing/index.ts';
import { hashOf, matchersOf } from './lib/poe2-stat-lines.mjs';
import { readEe2 } from './lib/poe2-supplement-record.mjs';
import { keptRows, ndjson } from './lib/poe2-supplement.mjs';

const SCRIPT = fileURLToPath(new URL('gen-poe2-supplement.mjs', import.meta.url));
const run = async (args: readonly string[]) => runScript(SCRIPT, args);

describe('gen-poe2-supplement', () => {
  const folders = tempFolders('ew-gen-poe2-supplement-');
  afterEach(folders.removeAll);

  it(
    '--check on the committed files exits 0',
    async () => {
      const checked = await run(['--check']);
      expect([checked.code, checked.stderr]).toEqual([0, '']);
    },
    loadScaledMs(60_000),
  );

  it('a root without its inputs does not run (exit 2)', async () => {
    const ran = await run(['--check', '--root', folders.make()]);
    expect([ran.code, ran.stderr.includes('did not run')]).toEqual([2, true]);
  });
});

describe('the rows that go in', () => {
  const SHOES = { name: 'Frayed Shoes', refName: 'Frayed Shoes', namespace: 'ITEM', tags: ['x'] };
  const recorded = () => ({
    uniques: [
      ['Nightwalker', 'Frayed Shoes'],
      ['Windripper', 'Greatbow'],
      ['Nowhere', 'No Such Base'],
    ] satisfies [string, string][],
    bases: [
      ['Greatbow', 'weapon'],
      ['Lead Trap', 'weapon'],
      ['Unknown Base', 'weapon'],
    ] satisfies [string, string][],
    baseItems: {
      Greatbow: { category: 'Bow', tags: ['oriath_basetype'], w: 2, h: 4, ar: 0, ev: 0, es: 0 },
      'Lead Trap': { category: 'TrapTool', tags: [], w: 2, h: 2, ar: 0, ev: 3, es: 0 },
    },
    stats: [
      ['explicit.stat_5', '+#% to Stealth (Local)'],
      ['rune.stat_6', '#% more Life'],
      ['explicit.stat_3076483222|1', 'Sacrifice up to 1 Orb'],
    ] satisfies [string, string][],
    descriptions: {},
  });
  const known = {
    ref: '#% more Life',
    better: -1,
    matchers: [{ string: '#% more Life' }],
    trade: { ids: { explicit: ['explicit.stat_6'] } },
  };

  it('a unique takes the size and tags of its base, a trap its category, a stat EE2 knows only the mod type it lacks, and what no source gives is named', () => {
    const kept = keptRows(recorded(), readEe2({ items: ndjson([SHOES]), stats: ndjson([known]) }));
    expect(kept.items.map((i) => [i.refName, i.tags])).toEqual([
      ['Greatbow', ['oriath_basetype']],
      ['Lead Trap', []],
      ['Nightwalker', ['x']],
      ['Windripper', ['oriath_basetype']],
    ]);
    expect(kept.items[1]).toMatchObject({
      craftable: { category: 'TrapTool' },
      armour: { ev: [3, 3] },
    });
    expect(kept.stats).toEqual([
      { ...known, trade: { ids: { rune: ['rune.stat_6'] } } },
      {
        ref: '#% to Stealth',
        better: 1,
        matchers: [{ string: '#% to Stealth' }],
        trade: { ids: { explicit: ['explicit.stat_5'] } },
      },
    ]);
    expect(kept.skipped.map((s) => s.name)).toEqual([
      'Unknown Base',
      'Nowhere / No Such Base',
      'explicit.stat_3076483222|1 Sacrifice up to 1 Orb',
    ]);
  });

  it("a stat that shares its text with one EE2 holds stands with it under both ids, EE2's first", () => {
    const text = '#% chance to inflict Exposure on Hit';
    const fire = {
      ref: text,
      better: 1,
      matchers: [{ string: text }],
      trade: { ids: { explicit: ['explicit.stat_3602667353'] } },
      id: 'base_inflict_fire_exposure_on_hit_%_chance',
    };
    const lightning = {
      ids: ['base_inflict_lightning_exposure_on_hit_%_chance'],
      lines: [],
    };
    const kept = keptRows(
      {
        ...recorded(),
        stats: [['explicit.stat_4265906483', text]],
        descriptions: { 4265906483: lightning },
      },
      readEe2({ items: ndjson([SHOES]), stats: ndjson([fire]) }),
    );
    const both = {
      ...fire,
      trade: { ids: { explicit: ['explicit.stat_3602667353', 'explicit.stat_4265906483'] } },
    };
    expect(kept.stats).toEqual([both]);
    expect(readEe2({ items: '', stats: kept.merged }).flat).toEqual([both]);
  });

  it('a row EE2 caught up on drops out', () => {
    const before = keptRows(
      recorded(),
      readEe2({ items: ndjson([SHOES]), stats: ndjson([known]) }),
    );
    const caughtUp = readEe2({
      items: ndjson([SHOES, ...before.items.filter((i) => i.refName !== 'Windripper')]),
      stats: ndjson([known, ...before.stats.slice(1)]),
    });
    const after = keptRows(recorded(), caughtUp);
    expect(after.items.map((i) => i.refName)).toEqual(['Windripper']);
    expect(after.stats).toEqual(before.stats.slice(0, 1));
  });
});

describe('the stat line port', () => {
  it("a description's stat ids hash to its trade id, as EE2's hash_computer.py", () => {
    // EE2 stats.ndjson: "#% increased Damage with Bow Skills" is explicit.stat_1241625305.
    expect(hashOf(['damage_+%_with_bow_skills'])).toBe(1241625305);
  });

  it('a reduced line turns its roll, a fixed line carries its value, a per-hundred roll shows decimals', () => {
    const { matchers, dp } = matchersOf({
      ids: ['any'],
      lines: [
        { limit: [1, 1], handlers: [], text: 'Gain {0} Charge' },
        { limit: [1, '#'], handlers: ['divide_by_one_hundred'], text: '+{0} Charges' },
        { limit: ['#', -1], handlers: ['negate'], text: '{0}% reduced Charges' },
      ],
    });
    expect([matchers, dp]).toEqual([
      [
        { string: '# Charges' },
        { string: '#% reduced Charges', negate: true },
        { string: 'Gain # Charge', value: 1 },
      ],
      true,
    ]);
  });
});
