// The warning lines the card draws (S20 R25): the daemon's `warnings` without the lines the card already says elsewhere, the causes of its reason, a stack's size and the uniques its buttons name, each known by the one spelling both sides share, never by its words (S1 R17). Pure: no Vue.
import {
  candidatesTail,
  REASON_JOIN,
  stackWarning,
  type PriceAnswer,
} from '@exile-workbench/contracts';

export const warningsOf = ({
  warnings,
  shown,
  uniqueCandidates,
}: Pick<PriceAnswer, 'warnings' | 'shown' | 'uniqueCandidates'>): readonly string[] => {
  const drawn = new Set([
    ...(shown.info?.reason.split(REASON_JOIN) ?? []),
    ...(shown.stack === undefined ? [] : [stackWarning(shown.stack.size)]),
  ]);
  const onButtons = uniqueCandidates === undefined ? null : candidatesTail(uniqueCandidates);
  return warnings.filter(
    (warning) => !drawn.has(warning) && (onButtons === null || !warning.endsWith(onButtons)),
  );
};
