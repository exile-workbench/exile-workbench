// The grading worker's arguments (S18 R3, S30 R7): each flag once, `--game` poe1 or poe2, `--league` S3's LeagueId, all four required, and the paths a run reads and writes.
import { join } from 'node:path';
import {
  GameSchema,
  LeagueIdSchema,
  type Game,
  type LeagueId,
  type Result,
} from '@exile-workbench/contracts';

export type GradingArgs = {
  readonly dataDir: string;
  readonly game: Game;
  readonly league: LeagueId;
  readonly rules: string;
};

/**
 * S30 R7, R8: the one state file, archive, scratch folder and report folder of a game's run. PoE1's scratch folder is
 * its own, so two runs at once never sweep each other's; every PoE2 path is S18's.
 */
export const pathsOf = ({ dataDir, game }: Pick<GradingArgs, 'dataDir' | 'game'>) => {
  const reports = join(dataDir, 'grading', game);
  return {
    state: join(dataDir, `state-${game}.db`),
    archive: join(dataDir, 'archive', game),
    tmp: game === 'poe2' ? join(dataDir, 'grading', 'tmp') : join(reports, 'tmp'),
    reports,
  };
};

const FLAGS = ['--data-dir', '--game', '--league', '--rules'] as const;
type Flag = (typeof FLAGS)[number];

const isFlag = (value: string): value is Flag => FLAGS.some((f) => f === value);

const refused = (detail: string): Result<never, string> => ({ ok: false, error: detail });

/** The refusal of one flag and its value, null when the pair is well formed and new. */
const pairError = (
  seen: ReadonlyMap<Flag, string>,
  flag: string,
  value: string | undefined,
): string | null => {
  if (!isFlag(flag)) {
    return `unknown argument ${flag}`;
  }
  if (seen.has(flag)) {
    return `${flag} given twice`;
  }
  return value === undefined || value === '' || value.startsWith('--')
    ? `${flag} has no value`
    : null;
};

const pairsOf = (argv: readonly string[]): Result<ReadonlyMap<Flag, string>, string> => {
  const seen = new Map<Flag, string>();
  for (let i = 0; i < argv.length; i += 2) {
    const flag = argv[i] ?? '';
    const value = argv[i + 1] ?? '';
    const error = pairError(seen, flag, argv[i + 1]);
    if (error !== null || !isFlag(flag)) {
      return refused(error ?? flag);
    }
    seen.set(flag, value);
  }
  return { ok: true, value: seen };
};

/** The worker's argv after its entry path, or the refusal `grading.args` prints. */
export const parseArgs = (argv: readonly string[]): Result<GradingArgs, string> => {
  const pairs = pairsOf(argv);
  if (!pairs.ok) {
    return pairs;
  }
  const missing = FLAGS.filter((f) => !pairs.value.has(f));
  if (missing.length > 0) {
    return refused(`missing ${missing.join(', ')}`);
  }
  const game = GameSchema.safeParse(pairs.value.get('--game'));
  if (!game.success) {
    return refused(`--game ${String(pairs.value.get('--game'))}: only poe1 and poe2 are graded`);
  }
  const league = LeagueIdSchema.safeParse(pairs.value.get('--league'));
  if (!league.success) {
    return refused('--league is not a league id');
  }
  return {
    ok: true,
    value: {
      dataDir: pairs.value.get('--data-dir') ?? '',
      game: game.data,
      league: league.data,
      rules: pairs.value.get('--rules') ?? '',
    },
  };
};
