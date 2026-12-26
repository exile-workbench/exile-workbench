// Test kit of the PoE1 listing input (S28 R4a): the captured rows of `test/fixtures/poe1/listings/` by name, a row's
// rebuilt text and its plain copy. Test code only: nothing in the package imports it.
import { readFixture } from '@exile-workbench/config/testing';
import { parseJson, parseJsonText } from '@exile-workbench/contracts';
import { z } from 'zod';
import { parsePoe1Row } from './listing-row.ts';
import { advancedTextOf } from './listing-text.ts';
import type { ModTable } from './mod-affixes.ts';

export const DIR = 'packages/game-data/test/fixtures/poe1/listings';

/** What the tests read of a captured row; every other member is kept. */
type CapturedRow = {
  readonly [member: string]: unknown;
  readonly listing: { readonly account: { readonly name: string } };
  readonly item: {
    readonly [member: string]: unknown;
    readonly extended: { readonly text: string };
  };
};
const RowSchema: z.ZodType<CapturedRow> = z.looseObject({
  listing: z.looseObject({ account: z.looseObject({ name: z.string() }) }),
  item: z.looseObject({ extended: z.looseObject({ text: z.string() }) }),
});

export const rawOf = (name: string): string => readFixture(`${DIR}/${name}.fetch.json`);
export const jsonOf = (text: string): unknown => {
  const json = parseJsonText(text);
  if (!json.ok) {
    throw new Error(json.error);
  }
  return json.value;
};
export const rowOf = (name: string): CapturedRow => {
  const row = parseJson(rawOf(name), RowSchema, name);
  if (!row.ok) {
    throw new Error(name);
  }
  return row.value;
};

/** The rebuilt text of a row, or the refusal. */
const rebuiltBy = (table: ModTable, raw: unknown): string => {
  const row = parsePoe1Row(raw);
  if (!row.ok) {
    return row.error.error;
  }
  const text = advancedTextOf(row.value, table);
  return text.ok ? text.value : text.error;
};

export const plainOf = (name: string): string =>
  Buffer.from(rowOf(name).item.extended.text, 'base64')
    .toString('utf8')
    .replaceAll('\r\n', '\n')
    .replace(/--------\nNote: .*\n/, '');

/** The advanced text without its headers, its roll ranges and its Unscalable Value marks. */
export const stripped = (text: string): string =>
  text
    .split('\n')
    .filter((line) => !/^\{ .* \}$/.test(line))
    .map((line) =>
      line.replace(/ — Unscalable Value$/, '').replace(/(\d)\(-?[\d.]+--?[\d.]+\)/g, '$1'),
    )
    .join('\n');

/** Each section's lines in one order, so only a line lost, added or moved to another section differs. */
export const sortedLines = (text: string): readonly (readonly string[])[] =>
  text
    .split('--------\n')
    .map((section) => section.split('\n').toSorted((a, b) => Number(a > b) - Number(a < b)));

/** The rebuilt text of a row, and a named row's headers, over one affix table. */
export const rowTexts = (
  table: ModTable,
): { readonly rebuilt: (raw: unknown) => string; readonly heads: (name: string) => string } => {
  const rebuilt = (raw: unknown): string => rebuiltBy(table, raw);
  const heads = (name: string): string =>
    rebuilt(rowOf(name))
      .split('\n')
      .filter((line) => line.startsWith('{ '))
      .join('\n');
  return { rebuilt, heads };
};
