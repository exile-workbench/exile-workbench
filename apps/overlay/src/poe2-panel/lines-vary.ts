// The title of EE2's own poe.ninja row (ee2/0014, S6 R54): exports linesVaryTip.
import { doLinesVary, LINES_VARY_TIP } from '@exile-workbench/contracts/lines-vary';

/** Why the row's price reads `about`; undefined for an item whose copies have the same lines. */
export const linesVaryTip = (info: Parameters<typeof doLinesVary>[0]): string | undefined =>
  doLinesVary(info) ? LINES_VARY_TIP : undefined;
