// The archive's game guard (S25 R12, fix-round W2): a store's archive takes only the records and answers of its own game.
import type { Game } from '@exile-workbench/contracts';
import type { AppendResult } from './appender.ts';
import type { Archive } from './facade.ts';

const refused = (asked: Game, own: Game): AppendResult => ({
  ok: false,
  error: {
    kind: 'archive',
    cause: 'corrupt',
    detail: `a ${asked} record is not written to the ${own} archive (S25 R12)`,
  },
});

/** Decorator over the archive: an append of another game's record or answer is refused before any byte is written. */
export const ownGameOnly = (archive: Archive, game: Game): Archive => ({
  ...archive,
  append: async (record, signal) =>
    record.game === game ? archive.append(record, signal) : refused(record.game, game),
  appendAnswer: async (stream, answer, signal) =>
    answer.game === game
      ? archive.appendAnswer(stream, answer, signal)
      : refused(answer.game, game),
});
