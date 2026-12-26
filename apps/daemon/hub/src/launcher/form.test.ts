// @layer unit. S16 R17, R21, AC19: formOf maps each JSON Schema property to its field kind, an absent value shows the default, the body holds only schema properties; labelOf answers the mapped label or the key.
import { readFileSync } from 'node:fs'; // eslint-disable-line no-restricted-imports, local/unit-layer-io -- a read only: the hub workspace has no readFixture (packages/config is not its dependency)
import { parseJson } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { bodyOf, formOf, invalidOf, type Field } from './form.ts';
import { labelOf } from './labels.ts';

const fixture = (): Readonly<Record<string, unknown>> => {
  const parsed = parseJson(
    readFileSync(new URL('./fixtures/schemas.json', import.meta.url), 'utf8'),
    z.object({ demo: z.record(z.string(), z.unknown()) }),
    'schemas.json',
  );
  if (!parsed.ok) {
    throw new Error('fixtures/schemas.json does not parse');
  }
  return parsed.value.demo;
};

const byKey = (fields: readonly Field[]): ReadonlyMap<string, Field> =>
  new Map(fields.map((field) => [field.path.join('.'), field]));

describe('formOf', () => {
  it('the fixture schemas give switch, toggle group, select, none switch beside input, number input with bounds, list, group and read-only JSON, an absent value shows the default, and the body holds only schema properties', () => {
    const stored = {
      mode: 'api',
      listed: null,
      accounts: ['Me#1234'],
      background: { enabled: true },
      raw: { kept: 1 },
      legacy: 'a newer build wrote me',
    };
    const fields = formOf(fixture(), stored);
    const keyed = byKey(fields);

    expect(fields.map((field) => [field.path.join('.'), field.kind])).toEqual([
      ['flag', 'switch'],
      ['mode', 'toggle'],
      ['unit', 'select'],
      ['listed', 'nullable'],
      ['currency', 'nullable'],
      ['count', 'number'],
      ['accounts', 'list'],
      ['background', 'group'],
      ['raw', 'readonly'],
    ]);
    expect(keyed.get('mode')).toMatchObject({ options: ['api', 'app'], value: 'api' });
    expect(keyed.get('unit')).toMatchObject({
      options: ['chaos', 'divine', 'exalted', 'regal', 'alch', 'annul'],
    });
    expect(keyed.get('listed')).toMatchObject({ value: null, inner: { kind: 'text' } });
    expect(keyed.get('currency')).toMatchObject({ inner: { kind: 'text', maxLength: 64 } });
    expect(keyed.get('count')).toMatchObject({ integer: true, minimum: 0, maximum: 90, value: 10 });
    expect(keyed.get('flag')).toMatchObject({ value: true, stored: undefined });
    const group = keyed.get('background');
    expect(
      group?.kind === 'group' ? group.fields.map((f) => [f.path.join('.'), f.kind, f.value]) : [],
    ).toEqual([['background.enabled', 'switch', true]]);

    // An edit and the stored values; a shown default is not frozen into the body, an unknown key never sent.
    const body = bodyOf(fields, new Map<string, unknown>([['count', 25]]));
    expect(body).toEqual({
      mode: 'api',
      listed: null,
      count: 25,
      accounts: ['Me#1234'],
      background: { enabled: true },
      raw: { kept: 1 },
    });

    const count = keyed.get('count');
    const listed = keyed.get('listed');
    expect(
      count === undefined
        ? []
        : [invalidOf(count, 25), invalidOf(count, 91), invalidOf(count, 2.5)],
    ).toEqual([null, 'at most 90', 'a whole number']);
    expect(
      listed === undefined
        ? []
        : [invalidOf(listed, null), invalidOf(listed, 'x'), invalidOf(listed, 3)],
    ).toEqual([null, null, 'text']);
  });

  it('an absent group shows its own default, and one edit in it sends the group whole; a stored one sends what it holds', () => {
    const schema = {
      type: 'object',
      properties: {
        trade: {
          type: 'object',
          properties: {
            collapse: { type: 'string', enum: ['api', 'app'] },
            currency: { type: ['string', 'null'] },
            deep: {
              type: 'object',
              properties: { a: { type: 'integer' }, b: { type: 'integer' } },
            },
          },
          default: { collapse: 'app', currency: null, deep: { a: 1, b: 2 } },
        },
      },
    };
    const absent = formOf(schema, {});
    const [group] = absent;
    expect(group?.kind === 'group' ? group.fields.map(({ value }) => value) : []).toEqual([
      ...['app', null],
      { a: 1, b: 2 },
    ]);
    expect(bodyOf(absent, new Map())).toEqual({});
    expect(bodyOf(absent, new Map([['trade.collapse', 'api']]))).toEqual({
      trade: { collapse: 'api', currency: null, deep: { a: 1, b: 2 } },
    });
    expect(bodyOf(absent, new Map([['trade.deep.b', 5]]))).toEqual({
      trade: { collapse: 'app', currency: null, deep: { a: 1, b: 5 } },
    });

    const stored = formOf(schema, { trade: { collapse: 'app', currency: 'chaos' } });
    expect(bodyOf(stored, new Map([['trade.collapse', 'api']]))).toEqual({
      trade: { collapse: 'api', currency: 'chaos' },
    });
  });

  it('a section with no schema is one read-only field over its whole value', () => {
    expect(formOf(null, { a: 1 })).toEqual([
      {
        kind: 'readonly',
        path: [],
        key: '',
        value: { a: 1 },
        stored: { a: 1 },
        default: undefined,
      },
    ]);
  });
});

describe('labelOf', () => {
  it('a mapped path answers its label and hint, an unmapped one its key', () => {
    expect(labelOf('daemon', ['port'])).toEqual({
      label: 'Daemon port',
      hint: 'the port the daemon listens on, 1024 to 65535',
    });
    expect(labelOf('price', ['trade', 'collapse']).label).toBe('Trade query collapse');
    expect(labelOf('future', ['someNewKey'])).toEqual({ label: 'someNewKey' });
  });
});
