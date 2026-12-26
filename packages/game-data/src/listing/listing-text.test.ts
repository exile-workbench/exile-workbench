// @layer unit. S12b R26, AC44: the members trade2 put on the rows of 21-25.12.2026, each on a recorded row: what the copy names is written, what our own search added is not.
import { readFixture } from '@exile-workbench/config/testing';
import { parseJsonText } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { listingTextOf } from './listing-text.ts';
import { Trade2ItemSchema } from './trade2-item.ts';

const ItemSchema = z.looseObject({
  explicitMods: z.array(z.looseObject({ flags: z.looseObject({}).optional() })).optional(),
  runeMods: z.array(z.looseObject({ description: z.string() })).optional(),
});
const RowSchema = z.looseObject({ name: z.string(), item: ItemSchema });
const ROWS = readFixture('packages/game-data/test/fixtures/poe2/listings/items-1-0.ndjson')
  .trim()
  .split('\n')
  .map((line) => {
    const json = parseJsonText(line);
    return RowSchema.parse(json.ok ? json.value : null);
  });
const itemOf = (name: string) => {
  const row = ROWS.find((r) => r.name === name);
  if (row === undefined) {
    throw new Error(`no row ${name}`);
  }
  return row.item;
};
/** The item text of a row, or what its schema refuses. */
const textOf = (item: unknown): string => {
  const parsed = Trade2ItemSchema.safeParse(item);
  if (!parsed.success) {
    const issues = parsed.error.issues.map(({ path, message }) => `${path.join('.')}: ${message}`);
    return `refused ${issues.join('; ')}`;
  }
  const text = listingTextOf(parsed.data);
  return text.ok ? text.value : text.error;
};

const SUM = { description: 'Sum: 0.7461', domain: 'pseudo', hash: 'statgroup.0' } as const;

describe('the item text of a found listing', () => {
  it("leaves out the sum of our own search, and refuses a line in its list that is not the site's sum", () => {
    const item = itemOf('honour-edge-war-spear');

    expect(textOf({ ...item, pseudoMods: [SUM] })).toBe(textOf(item));
    expect(textOf({ ...item, pseudoMods: [SUM, { ...SUM, domain: 'explicit' }] })).toContain(
      'refused pseudoMods.1.domain: ',
    );
  });

  it.each([
    ['isRelic', 'bramblejack-rusted-cuirass', 'Foil Unique'],
    ['sanctified', 'honour-edge-war-spear', 'Sanctified'],
  ])('names the state %s as the copy does', (member, name, line) => {
    const item = itemOf(name);

    expect(textOf(item)).not.toContain(line);
    expect(textOf({ ...item, [member]: true })).toContain(`\n--------\n${line}\n`);
  });

  it('names the tier of an unidentified item, and no tier where the row has none', () => {
    const unidentified = { ...itemOf('crude-bow'), rarity: 'Rare', name: '', identified: false };

    expect(textOf(unidentified)).toContain('\n--------\nUnidentified\n');
    expect(textOf({ ...unidentified, unidentifiedTier: 3 })).toContain(
      '\n--------\nUnidentified (Tier 3)\n',
    );
  });

  it('reads a rune line sent with its words alone', () => {
    const item = itemOf('cremating-opulent-gloves-of-ruin');
    const runeMods = item.runeMods?.map(({ description }) => ({ description }));

    expect(runeMods).toHaveLength(3);
    expect(textOf({ ...item, runeMods })).toBe(textOf(item));
  });

  it('reads an unrevealed modifier in the words the site has now', () => {
    const item = itemOf('the-unborn-lich-ravenous-staff-708');
    const flags = { veiled: true };
    const prefix = { description: 'Prefix Modifier "Veiled"', image: 'Prefix02', flags };
    const suffix = { description: 'Suffix Modifier "of the Veil"', image: 'Suffix06', flags };

    expect(textOf({ ...item, veiledMods: [prefix, prefix, suffix, suffix] })).toBe(textOf(item));
  });

  it.each(['breach', 'forgemark'])('reads a line flagged %s as the line it is', (flag) => {
    const item = itemOf('victory-skewer-storm-dagger');
    const explicitMods = item.explicitMods?.map((mod) => ({
      ...mod,
      flags: { ...mod.flags, [flag]: true },
    }));

    expect(explicitMods).toHaveLength(6);
    expect(textOf({ ...item, explicitMods })).toBe(textOf(item));
  });

  it('refuses a list of modifiers no row carried, naming it', () => {
    const item = { ...itemOf('honour-edge-war-spear'), scourgeMods: [SUM] };

    expect(textOf(item)).toBe('refused : Unrecognized key: "scourgeMods"');
  });
});
