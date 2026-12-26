// The uniques an unidentified PoE1 unique can be (S23 R12): APT's items table read as S6's unique records, then S6 R17's
// rule (`rung0/unique-candidates.ts` uniqueCandidates, called): poe1UniqueRecords.
import { z } from 'zod';
import type { UniqueRecord } from '../rung0/unique-candidates.ts';

const AptUniqueSchema = z.looseObject({
  refName: z.string(),
  namespace: z.literal('UNIQUE'),
  unique: z.looseObject({ base: z.string() }),
});

/** Every UNIQUE record of APT's items table with a name and a base, in table order; any other record is skipped. */
export const poe1UniqueRecords = (records: readonly unknown[]): readonly UniqueRecord[] =>
  records.flatMap((record) => {
    const unique = AptUniqueSchema.safeParse(record);
    return unique.success ? [{ refName: unique.data.refName, base: unique.data.unique.base }] : [];
  });
