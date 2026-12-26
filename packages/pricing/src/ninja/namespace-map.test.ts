// @layer unit. S17 R18, AC19: EE2's namespace map names the 23 types of the blob in NINJA_TYPES order.
import { NINJA_TYPES, NINJA_UNIQUE_TYPES, parseJson } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { ee2NamespaceMap } from './namespace-map.ts';

const MapSchema = z.strictObject({
  schemaVersion: z.literal(1),
  map: z.array(
    z.strictObject({
      ns: z.enum(['ITEM', 'GEM', 'UNIQUE']),
      cx: z.boolean(),
      url: z.string().min(1),
      type: z.string(),
    }),
  ),
});

describe('ee2NamespaceMap', () => {
  it('23 entries in NINJA_TYPES order, LineageSupportGems GEM, the unique types UNIQUE with cx false, the rest ITEM with cx true', () => {
    const text = ee2NamespaceMap();
    const parsed = parseJson(text, MapSchema, 'namespaceMap');
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) {
      return;
    }
    const { map } = parsed.value;
    expect(map.map((e) => e.type)).toEqual([...NINJA_TYPES]);
    const unique = new Set<string>(NINJA_UNIQUE_TYPES);
    for (const entry of map) {
      if (unique.has(entry.type)) {
        expect([entry.ns, entry.cx]).toEqual(['UNIQUE', false]);
      } else if (entry.type === 'LineageSupportGems') {
        expect([entry.ns, entry.cx]).toEqual(['GEM', true]);
      } else {
        expect([entry.ns, entry.cx]).toEqual(['ITEM', true]);
      }
    }
    expect(map.map((e) => e.url)).toEqual([
      'currency',
      'fragments',
      'abyssal-bones',
      'uncut-gems',
      'lineage-support-gems',
      'essences',
      'soul-cores',
      'idols',
      'runes',
      'omens',
      'expedition',
      'liquid-emotions',
      'breach-catalyst',
      'verisium',
      'forgemarks',
      'unique-weapons',
      'unique-armours',
      'unique-accessories',
      'unique-flasks',
      'unique-charms',
      'unique-jewels',
      'unique-relics',
      'unique-tablets',
    ]);
    expect(
      text.startsWith(
        '{"schemaVersion":1,"map":[{"ns":"ITEM","cx":true,"url":"currency","type":"Currency"}',
      ),
    ).toBe(true);
    expect(ee2NamespaceMap()).toBe(text);
  });
});
