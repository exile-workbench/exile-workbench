// The Sales route's query and cursor (S12c R18). The answer schema lives in contracts (S15b R1, D-S15b-1).
// The cursor is the text `<soldAt>:<listingId>` (D-S12cP-5), `next` the same text of the page's last row.
import {
  ID_MAX_LENGTH,
  GameSchema,
  LeagueIdSchema,
  ListingIdSchema,
  type ListingId,
} from '@exile-workbench/contracts';
import { z } from 'zod';

const SALES_MAX_LIMIT = 500;
/** The most digits of a cursor's soldAt: the cursor pattern is built from it. */
export const SOLD_AT_MAX_DIGITS = 16;
// TS-MOD-26: the longest cursor cursorOf reads: the soldAt digits, the colon, the longest ListingId.
const SALES_CURSOR_MAX = SOLD_AT_MAX_DIGITS + 1 + ID_MAX_LENGTH.listingId;

export const SalesQuerySchema = z.strictObject({
  league: LeagueIdSchema,
  /** S28 R12: absent = poe2. */
  game: GameSchema.optional(),
  before: z.string().max(SALES_CURSOR_MAX).optional(),
  limit: z.coerce.number().int().min(1).max(SALES_MAX_LIMIT).default(100),
});

// Built per read: a module-level RegExp keeps lastIndex, shared mutable state.
const cursorPattern = (): RegExp =>
  new RegExp(`^(0|[1-9]\\d{0,${String(SOLD_AT_MAX_DIGITS - 1)}}):(.+)$`);

/** The cursor text as its key, or null when it is not `<soldAt>:<listingId>`. */
export const cursorOf = (
  text: string,
): { readonly soldAt: number; readonly listingId: ListingId } | null => {
  const match = cursorPattern().exec(text);
  const listingId = ListingIdSchema.safeParse(match?.[2]);
  return match === null || !listingId.success
    ? null
    : { soldAt: Number(match[1]), listingId: listingId.data };
};

export const cursorText = (soldAt: number, listingId: string): string =>
  `${String(soldAt)}:${listingId}`;
