// createPoe1TierTable: the pricing run's Poe1TierTable from the generated data/poe1/mod-weights.json and bases.json, read
// once through an injected reader; a row whose keys and weights differ in length refuses the table whole, and an
// unreadable or misshapen table is null and one log line, never a throw. The PoE1 twin of `tiers/tier-table.ts`.
import { parseJson } from '@exile-workbench/contracts';
import type { Poe1TierTable } from '@exile-workbench/pricing';
import { z } from 'zod';

const MOD_WEIGHTS = 'data/poe1/mod-weights.json';
const BASES = 'data/poe1/bases.json';

// A row: [level, weightKeys, weightValues] (scripts/gen-poe1-tiers.mjs).
const RowSchema = z.tuple([z.number(), z.array(z.string()), z.array(z.number())]);
const ModWeightsSchema = z.looseObject({ stats: z.record(z.string(), z.array(RowSchema)) });
const BasesSchema = z.looseObject({
  bases: z.record(
    z.string(),
    z.looseObject({
      tags: z.array(z.string()),
      armour: z.boolean(),
      evasion: z.boolean(),
      energyShield: z.boolean(),
    }),
  ),
});

type Answer = { readonly table: Poe1TierTable } | { readonly error: string };
type Entry = { readonly keys: readonly string[]; readonly weights: readonly number[] };

const parsed = <T>(
  read: (relPath: string) => string | null,
  relPath: string,
  schema: z.ZodType<T>,
): { readonly value: T } | { readonly error: string } => {
  const text = read(relPath);
  if (text === null) {
    return { error: `${relPath}: unreadable` };
  }
  const result = parseJson(text, schema, relPath);
  if (result.ok) {
    return { value: result.value };
  }
  const issue = result.error.issues[0];
  return {
    error: `${relPath}: ${issue?.path.join('.') ?? ''} ${issue?.message ?? 'not the generated shape'}`,
  };
};

const entriesOf = (
  stats: z.infer<typeof ModWeightsSchema>['stats'],
): { readonly entries: Map<string, Entry[]> } | { readonly error: string } => {
  const entries = new Map<string, Entry[]>();
  for (const [key, rows] of Object.entries(stats)) {
    for (const [, keys, weights] of rows) {
      if (keys.length !== weights.length) {
        return {
          error: `${MOD_WEIGHTS}: stat ${key} has a row of ${String(keys.length)} weight keys and ${String(weights.length)} values`,
        };
      }
    }
    entries.set(
      key,
      rows.map(([, keys, weights]) => ({ keys, weights })),
    );
  }
  return { entries };
};

const load = (read: (relPath: string) => string | null): Answer => {
  const mods = parsed(read, MOD_WEIGHTS, ModWeightsSchema);
  if ('error' in mods) {
    return mods;
  }
  const bases = parsed(read, BASES, BasesSchema);
  if ('error' in bases) {
    return bases;
  }
  const rows = entriesOf(mods.value.stats);
  if ('error' in rows) {
    return rows;
  }
  return { table: { entries: rows.entries, bases: new Map(Object.entries(bases.value.bases)) } };
};

/** The PoE1 tier table, read on the first call and kept; null (logged once) when it is unreadable or refused. */
export const createPoe1TierTable = (
  read: (relPath: string) => string | null,
  log: (line: string) => void,
): (() => Poe1TierTable | null) => {
  let answer: Answer | undefined;
  return () => {
    if (answer === undefined) {
      answer = load(read);
      if ('error' in answer) {
        log(`poe1 tier table: ${answer.error}; pricing ranks without tier depth`);
      }
    }
    return 'table' in answer ? answer.table : null;
  };
};
