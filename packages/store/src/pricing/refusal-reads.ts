// The refusal reads (S19 R15): the refused checks newest first and one check's text, compiled by Kysely, run on the handed connection.
import { z } from 'zod';
import type { HeavyRead } from '../read-worker/types.ts';
import { priceDb } from './queries.ts';

// Spelled out, not z.infer: isolatedDeclarations needs each exported schema's type written down.
/** One price_checks row as the refusal tool reads it: `refusal` is the reason only. */
export type RefusedCheck = {
  id: number;
  ts: number;
  refusal: string | null;
  itemText: string;
};

export const RefusedCheckSchema: z.ZodType<RefusedCheck> = z.strictObject({
  id: z.number().int(),
  ts: z.number().int(),
  refusal: z.string().nullable(),
  itemText: z.string(),
});

/** The answer of `price.refused-checks`. */
export const RefusedChecksAnswerSchema: z.ZodType<RefusedCheck[]> = z.array(RefusedCheckSchema);

/** One price_checks row of any kind: `kind` lets `--add` refuse a check that was never a refusal. */
export type CheckText = RefusedCheck & { kind: string };

const CheckTextSchema: z.ZodType<CheckText> = z.strictObject({
  id: z.number().int(),
  ts: z.number().int(),
  kind: z.string(),
  refusal: z.string().nullable(),
  itemText: z.string(),
});

/** The answer of `price.check-text`: null for no row. */
export const CheckTextAnswerSchema: z.ZodType<CheckText | null> = z.nullable(CheckTextSchema);

const COLUMNS = ['id', 'ts', 'refusal', 'item_text as itemText'] as const;

/** The newest refused checks, ties on ts broken by the newer id, at most `limit` rows. */
export const REFUSED_CHECKS: HeavyRead<{ limit: number }, RefusedCheck[]> = {
  name: 'price.refused-checks',
  sample: { limit: 10 },
  params: z.strictObject({ limit: z.number().int().min(1).max(10_000) }),
  run: (db, { limit }) => {
    const compiled = priceDb()
      .selectFrom('price_checks')
      .select(COLUMNS)
      .where('kind', '=', 'refused')
      .orderBy('ts', 'desc')
      .orderBy('id', 'desc')
      .limit(limit)
      .compile();
    return RefusedChecksAnswerSchema.parse(db.prepare(compiled.sql).all(...compiled.parameters));
  },
} as const;

/** One check of any kind by id. */
export const CHECK_TEXT: HeavyRead<{ id: number }, CheckText | null> = {
  name: 'price.check-text',
  sample: { id: 1 },
  params: z.strictObject({ id: z.number().int().min(1) }),
  run: (db, { id }) => {
    const compiled = priceDb()
      .selectFrom('price_checks')
      .select([...COLUMNS, 'kind'])
      .where('id', '=', id)
      .compile();
    const found: unknown = db.prepare(compiled.sql).get(...compiled.parameters);
    return found === undefined ? null : CheckTextSchema.parse(found);
  },
} as const;
