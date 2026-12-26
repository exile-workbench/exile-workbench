// R7, R25, R27, R32, R29, R33, R38, R39, R40, R48: the run's warning lines in the old door's order
// (`src/Api/AgentPriceRoutes.cs:1461`, `src/Workers/AgentPricer.cs:621-665, 869-874`): the question's unid line
// first, then the answer's lines. Sentences other files own (R25's unpriced line, R37's, R38's) are copied in.
import {
  REASON_JOIN,
  type InfoBand,
  type LowerRoll,
  type PriceStatus,
} from '@exile-workbench/contracts';
import { lowerRollsText } from '@exile-workbench/contracts/coarse-roll';
import { MIN_COMPARABLES } from '../constants.ts';

/** R7 (`AgentPriceRoutes.cs:250-251`). */
export const UNID_WARNING =
  'compared with unidentified copies only: the identified item trades at a different price';

/** R39's prefixes (`AgentPricer.cs:622, 873`). */
const TIER_PRICED = 'waystone priced by its tier: ';
const TIER_SEARCHED = 'waystone searched by its tier too: ';

/** R40. */
export const fetchFailedWarning = (failures: number): string =>
  failures === 1
    ? '1 page of listings could not be read and is left out'
    : `${String(failures)} pages of listings could not be read and are left out`;

/** R39: the tier fallback's reason, prefixed by whether the answer priced. */
export const tierFallbackWarning = (reason: string, status: PriceStatus): string =>
  (status === 'no-market' ? TIER_SEARCHED : TIER_PRICED) + reason;

/** R27: a page under `MIN_COMPARABLES` kept asks, plural as R32's. */
export const tooFewWarning = (kept: number): string =>
  `too few similar items: ${String(kept)} for sale, a price needs at least ${String(MIN_COMPARABLES)}`;

/** R33: a floor run, its dropped identity labels (`floorLabelOf`). */
export const floorWarning = (labels: readonly string[]): string =>
  `compared without ${labels.join(', ')}: the range is information, not a price`;

/** R48: the main currencies whose hidden asks a failed or capped sweep left unchecked. */
export const hiddenAsksWarning = (currencies: readonly string[]): string =>
  `cheaper listings may be hidden: the trade site sorts by currency, and prices in ${currencies.join(', ')} past the first page were not checked`;

/** A fractured line is never dropped, so it can be all that leaves the market thin or empty. */
export const fracturedWarning = (texts: readonly string[]): string =>
  `only items with the fractured line were compared: ${texts.join(', ')}`;

const LOWER_ROLLS = 'compared with lower rolls too, items with your roll can cost far more: ';

/** R13 (25.12.2026): the small whole rolls the answering search asked for lower than the item has. */
export const lowerRollsWarning = (rolls: readonly LowerRoll[]): string =>
  LOWER_ROLLS + lowerRollsText(rolls);

type WarningParts = {
  readonly unidentified: boolean;
  readonly status: PriceStatus;
  /** R37, R38: the no-market lines `finish` answers. */
  readonly finishWarnings: readonly string[];
  /** R32: the withheld band; each of its reasons is one line (R29's old market line is a page warning). */
  readonly info: InfoBand | null;
  /** R25: the headline page's unpriced-currency line. */
  readonly pageWarnings: readonly string[];
  readonly fetchFailures: number;
  /** R39: the exact path's fallback reason, null when it did not run. */
  readonly tierFallback: string | null;
  /** R27: the headline page's kept asks. */
  readonly comparables: number;
  /** R33: the floor's dropped identity labels, null without a floor. */
  readonly floorLabels: readonly string[] | null;
  /** S13 R23: the kind of the failed liquidity read, null or absent when it was read or not asked. */
  readonly liquidityError?: string | null;
  /** R48: the suspicious currencies no sweep checked, absent or empty when none was left. */
  readonly unchecked?: readonly string[];
  /** The texts of the searched fractured lines, absent or empty with none. */
  readonly fractured?: readonly string[];
  /** R13: absent or empty when the answering search kept every small whole roll. */
  readonly lowerRolls?: readonly LowerRoll[];
};

/** S13 R23 (`Workers/AgentPricer.cs:794-796`). */
export const liquidityUnreadableWarning = (kind: string): string =>
  `saved sales data could not be read (${kind}): which modifiers matter most is a general guess`;

/** S1 R15: an insufficient_data run with no withheld reason names its one cause, the floor before the page. */
const insufficientReason = (parts: WarningParts): string[] => {
  if (parts.floorLabels !== null) {
    return [floorWarning(parts.floorLabels)];
  }
  return parts.comparables < MIN_COMPARABLES ? [tooFewWarning(parts.comparables)] : [];
};

export const runWarnings = (parts: WarningParts): string[] => {
  const fractured = parts.fractured ?? [];
  // A floor compared without its identity lines, the fractured one among them.
  const pinned =
    parts.status === 'ok' || parts.floorLabels !== null || fractured.length === 0
      ? []
      : [fracturedWarning(fractured)];
  const unid = [
    ...(parts.unidentified ? [UNID_WARNING] : []),
    ...(parts.liquidityError === undefined || parts.liquidityError === null
      ? []
      : [liquidityUnreadableWarning(parts.liquidityError)]),
  ];
  const unchecked = parts.unchecked ?? [];
  const fetches = [
    ...(parts.fetchFailures > 0 ? [fetchFailedWarning(parts.fetchFailures)] : []),
    ...(unchecked.length > 0 ? [hiddenAsksWarning(unchecked)] : []),
  ];
  const tier =
    parts.tierFallback === null ? [] : [tierFallbackWarning(parts.tierFallback, parts.status)];
  if (parts.status === 'no-market') {
    return [...unid, ...parts.finishWarnings, ...pinned, ...tier, ...fetches];
  }
  const withheld = parts.info === null ? [] : parts.info.reason.split(REASON_JOIN);
  const reason =
    parts.status === 'insufficient_data' && withheld.length === 0 ? insufficientReason(parts) : [];
  const lowerRolls = parts.lowerRolls ?? [];
  return [
    ...unid,
    ...tier,
    ...withheld,
    ...reason,
    ...(lowerRolls.length === 0 ? [] : [lowerRollsWarning(lowerRolls)]),
    ...pinned,
    ...fetches,
    ...parts.pageWarnings,
  ];
};
