// spliceNinjaPass: the stored payload, every downloaded body spliced in verbatim in
// NINJA_TYPES order, never re-serialised.
import { NINJA_TYPES, type LeagueId, type NinjaType } from '@exile-workbench/contracts';

type PassText = { readonly type: NinjaType; readonly body: string };

type SpliceInput = {
  readonly league: LeagueId;
  readonly firstDownloadMs: number;
  /** Each body as received, already checked by `checkAnswer`. */
  readonly overviews: readonly PassText[];
  /** The types given up for the pass, omitted from the payload when empty. */
  readonly missing: readonly NinjaType[];
};

const SOURCE = 'poe.ninja/poe2/api/economy';

export const spliceNinjaPass = ({
  league,
  firstDownloadMs,
  overviews,
  missing,
}: SpliceInput): string => {
  const ordered = [...overviews].sort(
    (a, b) => NINJA_TYPES.indexOf(a.type) - NINJA_TYPES.indexOf(b.type),
  );
  const parts = ordered.map(
    ({ type, body }) => `{"type":${JSON.stringify(type)},"overview":${body}}`,
  );
  const missingPart = missing.length === 0 ? '' : `,"missing":${JSON.stringify(missing)}`;
  return `{"v":2,"source":${JSON.stringify(SOURCE)},"league":${JSON.stringify(league)},"firstDownloadMs":${JSON.stringify(firstDownloadMs)},"overviews":[${parts.join(',')}]${missingPart}}`;
};
