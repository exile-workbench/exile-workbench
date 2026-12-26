// About rows (S15a R25, amended 20.12.2026): the product, the daemon's own facts and the page's origin, every value the missing mark before the first answer.
// The league and the data file are the selected game's (hub live check 10.12.2026; R25 predates PoE1 and names PoE2's).
import type { HubGame, Status } from '@exile-workbench/contracts';
import { GAME_LABEL, leagueOfGame } from '../../header-league.ts';
import { MISSING, shortRevision } from '../shared/text.ts';

export type AboutRow = {
  readonly label: string;
  readonly value: string;
  /** The whole value a short one stands for: its hover and its copy. */
  readonly whole?: string;
};

// A fact as [label, value, whole]: an empty string is no value.
type Fact = readonly [string, string | undefined, string?];

const dataFileOf = (s: Status, game: HubGame): Fact => {
  const path = (game === 'poe1' ? s.storePoe1 : s.store)?.path;
  return path === undefined
    ? ['Data file', undefined]
    : ['Data file', path.split(/[\\/]/u).at(-1), path];
};

/** The seven About rows in R25's order; `s` null = no answer yet, every value the missing mark. */
export const aboutRows = (s: Status | null, origin: string, game: HubGame): readonly AboutRow[] => {
  const facts: readonly Fact[] = [
    ['Product', 'Exile Workbench'],
    ['Daemon version', s?.version],
    s === null ? ['Revision', undefined] : ['Revision', shortRevision(s.revision), s.revision],
    [`${GAME_LABEL[game]} league`, s === null ? undefined : leagueOfGame(game, s.config)],
    ['Daemon port', s === null ? undefined : String(s.config.port)],
    ['Hub address', origin],
    s === null ? ['Data file', undefined] : dataFileOf(s, game),
  ];
  return facts.map(([label, value, whole]) =>
    s === null || value === undefined || value === ''
      ? { label, value: MISSING }
      : { label, value, ...(whole === undefined ? {} : { whole }) },
  );
};
