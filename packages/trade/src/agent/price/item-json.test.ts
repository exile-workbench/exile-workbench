// @layer unit. S34 R18, AC21 (the reader's share): a PoE1 GGG item read as the old door read it, refused by the texts of
// agent-price-item.json `errors`, never rendered to text.
import { readFixture } from '@exile-workbench/config/testing';
import { parseJson } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { readPoe1ItemJson } from './item-json.ts';

const ItemSchema = z.record(z.string(), z.unknown());
const RequestSchema = z.looseObject({ item: ItemSchema.optional() });
const FixtureSchema = z.looseObject({
  cases: z.record(z.string(), z.looseObject({ requests: z.array(RequestSchema) })),
  errors: z.record(
    z.string(),
    z.looseObject({
      request: RequestSchema.optional(),
      body: z.looseObject({ error: z.string() }),
    }),
  ),
});
const PREFIX = 'bad agent price: ';

const fixture = () => {
  const parsed = parseJson(
    readFixture('packages/contracts/fixtures/agent/agent-price-item.json'),
    FixtureSchema,
    'agent-price-item.json',
  );
  if (!parsed.ok) {
    throw new Error('agent-price-item.json does not parse');
  }
  return parsed.value;
};

const errorCase = (name: string) => {
  const entry = fixture().errors[name];
  const item = entry?.request?.item;
  if (entry === undefined || item === undefined) {
    throw new Error(`no item in errors.${name}`);
  }
  return { item, text: entry.body.error.slice(PREFIX.length) };
};

const influencesOf = (item: Readonly<Record<string, unknown>>) => {
  const read = readPoe1ItemJson(item);
  return read.ok ? read.value.influences : read;
};

const modsOf = (item: Readonly<Record<string, unknown>>) => {
  const read = readPoe1ItemJson(item);
  return read.ok ? read.value.mods : read;
};

describe('readPoe1ItemJson', () => {
  it('each refusal the JSON alone decides answers its fixture text', () => {
    for (const name of ['notRare', 'veiled', 'unidentified', 'synthesised', 'badItemJson']) {
      const { item, text } = errorCase(name);
      expect(readPoe1ItemJson(item), name).toEqual({ ok: false, error: text });
    }
  });

  it("the priced cases' items read with their rarity, influences and mod lines by kind", () => {
    const items = Object.values(fixture().cases).flatMap((c) =>
      c.requests.flatMap((r) => (r.item === undefined ? [] : [r.item])),
    );
    expect(items.length).toBeGreaterThan(0);
    for (const item of items) {
      expect(readPoe1ItemJson(item).ok).toBe(true);
    }
    const ring = items[0] ?? {};
    const read = readPoe1ItemJson(ring);
    expect(
      read.ok ? [read.value.rarity, read.value.influences, read.value.mods.length] : read,
    ).toEqual(['rare', [], 6]);
  });

  it('a magic item, an unknown influence, three influences, an unknown mod array and a flag the door cannot read', () => {
    const base = {
      frameType: 2,
      identified: true,
      explicitMods: [{ description: '+54 to Dexterity' }],
    };
    const magic = readPoe1ItemJson({ ...base, frameType: 1 });
    expect(magic.ok && magic.value.rarity).toBe('magic');
    expect(readPoe1ItemJson({ ...base, influences: { tidal: true } })).toEqual({
      ok: false,
      error: 'influence "tidal" not supported (item JSON)',
    });
    expect(influencesOf({ ...base, influences: { elder: true }, shaper: true })).toEqual([
      'elder',
      'shaper',
    ]);
    expect(
      readPoe1ItemJson({ ...base, influences: { shaper: true, elder: true, hunter: true } }),
    ).toEqual({
      ok: false,
      error: '3 influences not supported (item JSON)',
    });
    expect(readPoe1ItemJson({ ...base, scourgeMods: ['x'] })).toEqual({
      ok: false,
      error: 'scourgeMods not supported (item JSON)',
    });
    expect(
      modsOf({ ...base, explicitMods: [{ description: 'x', flags: { crafted: true } }] }),
    ).toEqual([{ kind: 'crafted', lines: ['x'] }]);
    expect(
      readPoe1ItemJson({ ...base, implicitMods: [{ description: 'x', flags: { crafted: true } }] }),
    ).toEqual({ ok: false, error: 'implicitMods flag "crafted" not supported (item JSON)' });
    expect(readPoe1ItemJson({ ...base, explicitMods: [{ flags: {} }] })).toEqual({
      ok: false,
      error: 'a explicitMods entry carries no text',
    });
  });
});
