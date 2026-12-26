// Where the grading worker and its rule folder are (S18 R2, S30 R9): beside daemon.mjs in the bundle, the source files in a source run, whose binDir holds neither.
import { win32 } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Game } from '@exile-workbench/contracts';

export const gradingWorkerPaths = (o: {
  readonly built: boolean;
  readonly binDir: string;
}): { readonly entry: string; readonly rules: string } =>
  o.built
    ? { entry: win32.join(o.binDir, 'grading-worker.mjs'), rules: win32.join(o.binDir, 'grading') }
    : {
        entry: fileURLToPath(new URL('./worker/main.ts', import.meta.url)),
        rules: fileURLToPath(new URL('../../../../../docs/grading/', import.meta.url)),
      };

/** A game's rule folder: PoE2's is the rules path itself, PoE1's is poe1 under it (S30 R9). */
export const rulesOf = (paths: { readonly rules: string }, game: Game): string =>
  game === 'poe2' ? paths.rules : win32.join(paths.rules, game);
