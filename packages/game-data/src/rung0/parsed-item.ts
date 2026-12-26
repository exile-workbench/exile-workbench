// What the rung-0 route reads of EE2's parsed item and of the copy's plate lines (moved out of build-input.ts to keep it under its line budget): ItemSchema, lineAfter.
import { z } from 'zod';
import type { UnknownModifier } from './refusals.ts';

export type Item = {
  readonly rarity?: string | undefined;
  readonly category?: string | undefined;
  readonly isUnidentified: boolean;
  readonly isCorrupted: boolean;
  readonly isSanctified?: boolean | undefined;
  readonly isVeiled?: boolean | undefined;
  readonly isFractured?: boolean | undefined;
  readonly unidentifiedTier?: number | undefined;
  readonly mapTier?: number | undefined;
  readonly stackSize?: { readonly value: number } | undefined;
  readonly unknownModifiers: readonly UnknownModifier[];
  readonly info: {
    readonly refName: string;
    readonly name: string;
    readonly unique?: { readonly base: string } | undefined;
    readonly map?: { readonly tier: number } | undefined;
    readonly craftable?: { readonly category: string } | undefined;
  };
};

export const ItemSchema: z.ZodType<Item> = z.looseObject({
  rarity: z.string().optional(),
  category: z.string().optional(),
  isUnidentified: z.boolean(),
  isCorrupted: z.looseObject({}).optional().transform(Boolean), // EE2 e131141f: an object
  isSanctified: z.boolean().optional(),
  isVeiled: z.boolean().optional(),
  isFractured: z.boolean().optional(),
  unidentifiedTier: z.number().optional(),
  mapTier: z.number().optional(),
  stackSize: z.looseObject({ value: z.number() }).optional(),
  unknownModifiers: z.array(z.looseObject({ text: z.string(), type: z.string() })),
  info: z.looseObject({
    refName: z.string(),
    name: z.string(),
    unique: z.looseObject({ base: z.string() }).optional(),
    map: z.looseObject({ tier: z.number() }).optional(),
    craftable: z.looseObject({ category: z.string() }).optional(),
  }),
});

export const GEARED_RARITIES: readonly string[] = ['Normal', 'Magic', 'Rare', 'Unique'] as const;
export const ITEM_CLASS = 'Item Class: ';
export const RARITY = 'Rarity: ';
export const MAP = 'Map';

/** The rest of the copy's first line that starts with the prefix, null with none. */
export const lineAfter = (text: string, prefix: string): string | null => {
  const line = text.split(/\r?\n/).find((l) => l.startsWith(prefix));
  return line === undefined ? null : line.slice(prefix.length);
};
