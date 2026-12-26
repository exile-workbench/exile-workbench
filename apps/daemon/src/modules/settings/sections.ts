// sectionsOf (S16 R3): each settings section's JSON Schema, built once at register by the installed zod, a section with no property left out.
import type { JsonObject, Result } from '@exile-workbench/contracts';
import { z } from 'zod';

/** One section of GET /settings before its value: the JSON Schema, or null when zod cannot convert it. */
export type SectionSchema = { readonly name: string; readonly schema: JsonObject | null };

// zod 4.6.7 `ToJSONSchemaParams` (`v4/core/to-json-schema.d.ts`): `io: 'input'` describes what a PUT may send (a
// transform's input, a default optional), `unrepresentable: 'any'` writes `{}` for a part JSON Schema cannot say.
const JSON_SCHEMA_OPTIONS = { io: 'input', unrepresentable: 'any' } as const;

const hasProperties = (schema: JsonObject): boolean => {
  const properties = schema['properties'];
  return (
    typeof properties === 'object' && properties !== null && Object.keys(properties).length > 0
  );
};

const conversionRefused = (error: unknown): Result<never, string> => ({
  ok: false,
  error: error instanceof Error ? error.message : String(error),
});

const jsonSchemaOf = (schema: z.ZodType): Result<JsonObject, string> => {
  try {
    return { ok: true, value: z.toJSONSchema(schema, JSON_SCHEMA_OPTIONS) };
  } catch (error) {
    return conversionRefused(error);
  }
};

/** R3: the sections in the map's order (daemon first, then the modules), each with at least one property or no schema. */
export const sectionsOf = (schemas: ReadonlyMap<string, z.ZodType>): readonly SectionSchema[] =>
  [...schemas].flatMap(([name, schema]): SectionSchema[] => {
    const json = jsonSchemaOf(schema);
    // R3: a conversion that throws lists the section with `schema: null`, its value still shown.
    if (!json.ok) {
      return [{ name, schema: null }];
    }
    return hasProperties(json.value) ? [{ name, schema: json.value }] : [];
  });
