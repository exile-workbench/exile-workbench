// createTierTable: the pricing run's Poe2TierTable from the generated data/poe2/mod-tiers.json and bases.json, read once through an injected reader; an unreadable table is null and one log line, never a throw.
import { parseJson } from '@exile-workbench/contracts';
import type { Poe2TierTable } from '@exile-workbench/pricing';
import { z } from 'zod';

const MOD_TIERS = 'data/poe2/mod-tiers.json';
const BASES = 'data/poe2/bases.json';

/** The tables whose rows are tiers of an ordinary roll: ModVeiled and ModCorrupted are outcomes, not a ladder. */
const ROLLED_TABLES = ['ModItem', 'ModJewel', 'ModCharm', 'ModFlask'] as const;

// A row: [id, kind, affix, group, level, weightKey, weightVal, modTags, lines, trade, ...] (gen-poe2-tiers.mjs).
const ModRowSchema = z.tuple(
  [
    z.string(),
    z.string(),
    z.string(),
    z.string(),
    z.number(),
    z.array(z.string()),
    z.array(z.number()),
    z.array(z.string()),
    z.array(z.string()),
    z.array(z.tuple([z.string(), z.array(z.string())])),
  ],
  z.unknown(),
);
const ModTiersSchema = z.object({
  // The other tables are not read, so not checked: an object schema drops their keys.
  mods: z.object({
    ModItem: z.array(ModRowSchema).optional(),
    ModJewel: z.array(ModRowSchema).optional(),
    ModCharm: z.array(ModRowSchema).optional(),
    ModFlask: z.array(ModRowSchema).optional(),
  }),
});
const BasesSchema = z.object({
  bases: z.array(z.object({ name: z.string(), tags: z.array(z.string()), shadowed: z.boolean() })),
});

type Entry = { readonly keys: readonly string[]; readonly weights: readonly number[] };
type Answer = { readonly table: Poe2TierTable } | { readonly error: string };

const entriesOf = (mods: z.infer<typeof ModTiersSchema>['mods']): Answer => {
  const entries = new Map<string, Entry[]>();
  for (const table of ROLLED_TABLES) {
    for (const row of mods[table] ?? []) {
      const [id, , , , , keys, weights, , , trade] = row;
      // Keys and weights pair up, or the table is refused whole.
      if (keys.length !== weights.length) {
        return {
          error: `${MOD_TIERS}: ${table} row ${id} has ${String(keys.length)} weight keys and ${String(weights.length)} values`,
        };
      }
      for (const [hash] of trade) {
        entries.set(hash, [...(entries.get(hash) ?? []), { keys, weights }]);
      }
    }
  }
  return { table: { entries, baseTags: new Map() } };
};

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

const load = (read: (relPath: string) => string | null): Answer => {
  const mods = parsed(read, MOD_TIERS, ModTiersSchema);
  if ('error' in mods) {
    return mods;
  }
  const bases = parsed(read, BASES, BasesSchema);
  if ('error' in bases) {
    return bases;
  }
  const answer = entriesOf(mods.value.mods);
  if ('error' in answer) {
    return answer;
  }
  // A base's tags are those of the row PoB2 keeps (shadowed false).
  const baseTags = new Map(
    bases.value.bases.filter((b) => !b.shadowed).map((b) => [b.name, b.tags] as const),
  );
  return { table: { entries: answer.table.entries, baseTags } };
};

/** The tier table, read on the first call and kept; null (logged once) when a file is unreadable or not the generated shape. */
export const createTierTable = (
  read: (relPath: string) => string | null,
  log: (line: string) => void,
): (() => Poe2TierTable | null) => {
  let answer: Answer | undefined;
  return () => {
    if (answer === undefined) {
      answer = load(read);
      if ('error' in answer) {
        log(`tier table: ${answer.error}; pricing ranks without tier depth`);
      }
    }
    return 'table' in answer ? answer.table : null;
  };
};
