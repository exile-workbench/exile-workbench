// @layer module (it loads the whole module registry, ~2 s of import). S16 R21: every field the Configure page renders for a section GET /settings lists (groups and their members included) has an English label, never its raw key, every section a title that is not its name and is no other's, the port field holds the port that is used, and no label is another's with only "PoE1 " put in front.
import { describe, expect, it } from 'vitest';
import { bodyOf, formOf, rowsOf, type Field } from '../../../hub/src/launcher/form.ts';
import { labelOf, titleOf } from '../../../hub/src/launcher/labels.ts';
import { MODULES } from '../../modules.ts';
import { settingsSchemasOf } from '../../start/store.ts';
import { TradePutSchema } from '../../start/trade.ts';
import { sectionsOf } from './sections.ts';

const POE1 = 'PoE1 ';

// Every rendered row of every section, its `<section>.<key>` and its label.
const rendered = (): readonly {
  readonly id: string;
  readonly key: string;
  readonly leaf: string;
  readonly label: string;
}[] =>
  sectionsOf(settingsSchemasOf(MODULES)).flatMap((section) =>
    rowsOf(formOf(section.schema, {}))
      .map(({ field }) => field)
      .filter((field) => field.path.length > 0)
      .map((field) => ({
        id: `${section.name}.${field.key}`,
        key: field.key,
        leaf: field.path.at(-1) ?? '',
        label: labelOf(section.name, field.path).label,
      })),
  );

describe('the Configure page sections', () => {
  it('every section has a title of its own that is not its name', () => {
    const names = sectionsOf(settingsSchemasOf(MODULES)).map(({ name }) => name);
    const titles = names.map(titleOf);

    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((name) => titleOf(name) === name)).toEqual([]);
    expect(new Set(titles).size).toBe(titles.length);
  });

  it('the port field of a fresh installation holds the default port', () => {
    const daemon = sectionsOf(settingsSchemasOf(MODULES)).find(({ name }) => name === 'daemon');
    const port = formOf(daemon?.schema ?? null, {}).find(({ key }) => key === 'port');

    expect([port?.value, port?.stored]).toEqual([17_860, undefined]);
  });
});

// What a user may give a field, the shown value left out.
const givenTo = (field: Field): readonly unknown[] => {
  switch (field.kind) {
    case 'switch':
      return [field.value !== true];
    case 'toggle':
    case 'select':
      return field.options.filter((option) => option !== field.value);
    case 'text':
      return ['Standard', 'divine', 'me@example.com', 'C:\\folder'];
    case 'number':
      return [field.minimum ?? 1, field.maximum ?? 2].filter((n) => n !== field.value);
    case 'nullable':
      return givenTo(field.inner);
    case 'list':
      return [['Me#1234']];
    case 'group':
    case 'readonly':
      return [];
  }
};

describe('the Configure page over an empty settings file', () => {
  it('one field changed in any section gives a body the daemon takes', () => {
    const schemas = settingsSchemasOf(MODULES);
    const fields = sectionsOf(schemas).flatMap(({ name, schema }) => {
      const form = formOf(schema, {});
      const takes = (body: unknown): boolean =>
        schemas.get(name)?.safeParse(body).success === true &&
        (name !== 'trade' || TradePutSchema.safeParse(body).success);
      return rowsOf(form)
        .map(({ field }) => ({ id: `${name}.${field.key}`, given: givenTo(field), key: field.key }))
        .filter(({ given }) => given.length > 0)
        .map(({ id, given, key }) => ({
          id,
          taken: given.some((value) => takes(bodyOf(form, new Map([[key, value]])))),
        }));
    });

    expect(fields.map(({ id }) => id)).toContain('price.trade.collapse');
    expect(fields.filter(({ taken }) => !taken)).toEqual([]);
  });
});

describe('the Configure page labels', () => {
  it('every rendered field of every settings section has a label that is not its key', () => {
    const rows = rendered();
    const unlabelled = rows
      .filter(({ key, leaf, label }) => label === '' || label === key || label === leaf)
      .map(({ id }) => id);

    expect(rows.length).toBeGreaterThan(0);
    expect(unlabelled).toEqual([]);
  });

  it('no label is another field\'s label with only "PoE1 " in front: the other one names its game too', () => {
    const rows = rendered();
    // Case-blind: "PoE1 shop watch" pairs with "Shop watch".
    const byLabel = new Map(rows.map((row) => [row.label.toLowerCase(), row.id]));
    const unnamedPairs = rows.flatMap(({ id, label }) => {
      const other = label.startsWith(POE1)
        ? byLabel.get(label.slice(POE1.length).toLowerCase())
        : undefined;
      return other === undefined ? [] : [`${id} beside ${other}`];
    });

    expect(rows.length).toBeGreaterThan(0);
    expect(unnamedPairs).toEqual([]);
  });
});
