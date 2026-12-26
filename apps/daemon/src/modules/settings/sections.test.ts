// @layer unit. S16 AC2: a section whose schema holds a transform keeps its JSON Schema, one whose conversion throws is listed with schema null (its value: routes.test.ts).
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { sectionsOf } from './sections.ts';

// The default getter throws: zod 4.6.7's toJSONSchema reads it to write `default`, so the conversion throws.
const throwingDefault = (): string => {
  throw new Error('no default');
};

describe('sectionsOf', () => {
  it('a schema with a transform keeps a schema, one whose conversion throws lists schema null with its value', () => {
    const sections = sectionsOf(
      new Map<string, z.ZodType>([
        ['shaped', z.strictObject({ name: z.string().transform((text) => text.trim()) })],
        ['broken', z.strictObject({ label: z.string().default(throwingDefault) })],
        ['empty', z.strictObject({})],
      ]),
    );
    expect(sections.map((section) => section.name)).toEqual(['shaped', 'broken']);
    expect(sections[0]?.schema?.['properties']).toEqual({ name: { type: 'string' } });
    expect(sections[1]?.schema).toBeNull();
  });
});
