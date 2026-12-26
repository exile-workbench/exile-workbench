// The PoE1 first refusals (S23 R9): S6 R15's size and copy-mode refusals (`rung0/refusals.ts`, called), a captured beast
// let through as a copy no modifier decides, and APT's parse error as line-not-read: refusePoe1Text, poe1ParseRefusal.
import { lineNotRead, refuseText, type ItemRefusal } from '../rung0/refusals.ts';

// A captured beast's copy (`Rarity: Rare`, no modifier header in either mode) names its genus (APT `CAPTURED_BEAST` record).
const BEAST_LINE = /^Genus: /m;
const QUEST_RARITY = 'Rarity: Quest';
const ITEM_CLASS = /^Item Class: (.+)$/m;

/** R9: empty or over 1048576 bytes bad-request, a plain copy not-advanced; a beast copy reads the same in both modes. */
export const refusePoe1Text = (itemText: string): ItemRefusal | null => {
  const refusal = refuseText(itemText);
  return refusal?.reason === 'not-advanced' && BEAST_LINE.test(itemText) ? null : refusal;
};

/**
 * APT's parse error as S6's line-not-read with the line APT found no record for; a quest item (APT has no record of one)
 * is R10 (10)'s not-ported naming its kind.
 */
export const poe1ParseRefusal = (itemText: string, parseError: string): ItemRefusal =>
  itemText.split(/\r?\n/).includes(QUEST_RARITY)
    ? {
        reason: 'not-ported',
        error: `item kind not ported: Quest ${ITEM_CLASS.exec(itemText)?.[1] ?? 'item'}`,
      }
    : lineNotRead(itemText, parseError);
