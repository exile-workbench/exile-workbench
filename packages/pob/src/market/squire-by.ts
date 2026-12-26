// What a search is weighed by when the caller named nothing and the Squire is what the build lives by.
import { damageRows, isMainSquire, squireDamageRows } from '../answers/damage.ts';
import { HIS_OUTPUT, isHisSlot } from '../answers/squire.ts';
import type { AnswerRow } from '../answers/value.ts';
import type { Measurement } from '../engine/protocol.ts';
import { HIS_BY, type By } from '../measure/score.ts';
import type { SquireReason } from './upgrade-types.ts';

/** His damage and the character's own pool: what the character wears keeps the character alive. */
const FOR_THE_CHARACTER = [
  { stat: `${HIS_OUTPUT}CombinedDPS`, weight: 1 },
  { stat: 'TotalEHP', weight: 0.5 },
] as const satisfies By;

const sizeOf = (row: AnswerRow | undefined): number =>
  row?.value.kind === 'computed' && typeof row.value.value === 'number' ? row.value.value : 0;

/** The words behind the name of the skill: a rate and the damage of one use are no numbers to compare. */
const kindOf = (row: AnswerRow | undefined): string => row?.label.split(', ').at(-1) ?? '';

const dealsMore = ({ outputs, facts }: Measurement): boolean => {
  if (facts.squire === undefined) {
    return false;
  }
  const [his] = squireDamageRows(outputs, facts.squire);
  const [main] = damageRows(outputs, facts);
  const isAlike = sizeOf(main) === 0 || kindOf(main) === kindOf(his);
  return sizeOf(his) > 0 && (isMainSquire(facts) || (isAlike && sizeOf(his) > sizeOf(main)));
};

/** `slots` = those asked for by name. Null = the ruler of every other command. */
export const squireBy = (
  base: Measurement,
  slots: readonly string[],
): { readonly by: By; readonly reason: SquireReason } | null => {
  if (base.facts.squire !== undefined && slots.length > 0 && slots.every(isHisSlot)) {
    return { by: HIS_BY, reason: 'his-slot' };
  }
  return dealsMore(base) ? { by: FOR_THE_CHARACTER, reason: 'his-damage' } : null;
};
