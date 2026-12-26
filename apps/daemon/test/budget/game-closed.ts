// The budgets are measured with the game closed (S7 R16): a running PathOfExile* process skips the measurement, named.
import { spawnTracked } from '@exile-workbench/config/testing';
import {
  type GameProbe,
  type Listing,
  gameRunningNote,
  probeGame,
  refuseWhileGameRuns,
} from '@exile-workbench/config/testing/game-processes';
import type { TestContext } from 'vitest';

/** One tasklist run through the tracked spawn (S7 R22): a spawn error comes back as the listing's error. */
const listProcesses = async (cmd: string, args: readonly string[]): Promise<Listing> => {
  const child = spawnTracked(cmd, args, { stdio: ['ignore', 'pipe', 'ignore'] });
  const out: string[] = [];
  child.stdout?.on('data', (chunk: Buffer) => out.push(chunk.toString('utf8')));
  return new Promise<Listing>((resolve) => {
    child.once('error', (e) => {
      resolve({ code: null, error: `spawn failed: ${e.message}`, stdout: '' });
    });
    child.once('close', (code) => {
      resolve({ code, error: undefined, stdout: out.join('') });
    });
  });
};

/** The guard's reading of a probe: the running images (none = measure). A failed probe throws, never reads as closed. */
export const runningGames = (game: GameProbe): readonly string[] => {
  if (!game.ok) {
    throw new Error(`budget not measured: game probe failed: ${game.why}`);
  }
  return game.names;
};

/**
 * Skips the calling test while the game runs, the reason "game running: <images>". The refusal line goes to stderr:
 * the gate's budget leg reads it when the game started after its own probe (R18).
 */
export const skipWhileGameRuns = async (skip: TestContext['skip']): Promise<void> => {
  const names = runningGames(await probeGame(listProcesses));
  if (names.length > 0) {
    process.stderr.write(`${refuseWhileGameRuns(names)}\n`);
    skip(gameRunningNote(names));
  }
};
