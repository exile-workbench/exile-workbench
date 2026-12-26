// @layer module. S23 R11 with apt/0014 (09.12.2026): an advanced copy's implicit line keeps the game's " (implicit)" mark
// under its `{ Implicit Modifier }` header, and rung 0 reads its stat: 11-rare's +12% to Fire and Cold Resistances
// counts in the total elemental resistance (45 + 31 + 12 + 12 = 100, not 76). Never silent, never guess: a line APT's
// parser did not read (`unknownModifiers`, vendor/apt Parser.ts) is priced without it, and the build warnings name each
// such line verbatim, once per occurrence, with its modifier type; a copy whose every line reads carries none.
import { readFixture } from '@exile-workbench/config/testing';
import { LeagueIdSchema } from '@exile-workbench/contracts';
import { beforeAll, describe, expect, it } from 'vitest';
import type { GameData } from '../create-game-data.ts';
import { itemText, loadPoe1GameData } from './apt-core.testkit.ts';

const league = LeagueIdSchema.parse('Covens');
const trade = { collapse: 'api', currency: null, listed: null } as const;
const ODD = '+29% to Zebra "Resist" <&> {Power}';
const OTHER = 'Grants the Gift of Nothing';
const EXILE = '{ Suffix Modifier "of Exile" (Tier: 2) — Chaos, Resistance }';
const KNOWN = `${EXILE}\n+29% to Chaos Resistance`;
/** 11-rare with its chaos suffix replaced by three unread suffixes, one line twice. */
const UNREAD = [
  `${EXILE}\n${ODD}`,
  `${EXILE}\n${ODD}`,
  `{ Suffix Modifier "of Nothing" (Tier: 1) }\n${OTHER}`,
].join('\n');
const LINE = 'explicit line: ';

describe('PoE1 implicit lines', () => {
  let gameData: GameData | null = null;
  beforeAll(async () => {
    gameData = await loadPoe1GameData();
  }, 120_000);

  const built = (text: string) =>
    gameData?.buildInput({ itemText: text, unidUnique: null, league, trade });

  it("the rare's implicit counts in its total elemental resistance", () => {
    const out = built(itemText('11-rare'));
    const stats = out?.ok === true && out.value.kind === 'input' ? out.value.input.stats : [];
    expect(itemText('11-rare')).toContain('+12% to Fire and Cold Resistances (implicit)');
    expect(
      stats.find((s) => s.tradeIds.includes('pseudo.pseudo_total_elemental_resistance'))?.roll?.min,
    ).toBe(100);
  });

  it("one warning names every unread line verbatim in the copy's order, the same line twice included; the copy is still priced", () => {
    const warningsOf = (text: string) => {
      const out = built(text);
      return out?.ok === true && out.value.kind === 'input' ? out.value.warnings : out;
    };
    const rare = itemText('11-rare').replaceAll('\r\n', '\n');
    expect(rare).toContain(KNOWN);

    expect(warningsOf(rare.replace(KNOWN, UNREAD))).toEqual([
      `3 lines are not in the search, so the price ignores them: ${LINE}${ODD}; ${LINE}${ODD}; ${LINE}${OTHER}`,
    ]);
    expect(warningsOf(rare)).toEqual([]);
  });

  it('a PoE2 ring and boots cut short, inside a heading or inside a line, are partial for the price check alone, so no price of them is copied (S23 R37)', () => {
    const boots = itemText('11-rare').replaceAll('\r\n', '\n');
    const ring = readFixture('packages/game-data/test/fixtures/poe2/tfx/ring-rare.txt');
    const asked = (text: string, allowPartial?: true) => {
      const out = gameData?.buildInput({
        itemText: text,
        unidUnique: null,
        league,
        trade,
        ...(allowPartial === undefined ? {} : { allowPartial }),
      });
      return out?.ok === true && out.value.kind === 'input' ? out.value : null;
    };
    const told = {
      ring: /Path of Exile 2 item/u,
      cut: /ends early/u,
      line: /^The last line of this copy could not be read/u,
    };
    for (const [text, words] of [
      [ring, told.ring],
      [boots.slice(0, Math.floor(boots.length * 0.6)), told.cut],
      [boots.slice(0, boots.indexOf('+31% to Cold') + 10), told.line],
    ] as const) {
      const price = asked(text, true);
      expect(price?.partial?.warnings[0]).toMatch(words);
      expect(price?.warnings[0]).toBe(price?.partial?.warnings[0]);
      const agent = asked(text);
      expect(agent?.warnings[0]).toMatch(words);
      expect(agent?.partial).toBeUndefined();
      expect(agent?.rung0Hash).not.toBe(price?.rung0Hash);
    }
    const whole = asked(boots, true);
    expect(whole?.partial).toBeUndefined();
    expect(whole?.rung0Hash).toBe(asked(boots)?.rung0Hash);
  });
});
