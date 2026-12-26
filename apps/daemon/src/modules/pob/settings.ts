// The pob section of settings.json (S40 R2, S41 R29, S43 R24): the module's switch, the folders PoB keeps its builds in, read at the start, and the most engines, which is read again at every look at the cap.
import type { Game } from '@exile-workbench/contracts';
import { z } from 'zod';

const MAX_ENGINES = 16;

const maxEngines = z.union([z.literal('auto'), z.int().min(1).max(MAX_ENGINES)]);

// Empty, or a path on a drive letter: no share and nothing relative.
const buildsFolder = z
  .string()
  .max(260)
  .regex(/^(?:[A-Za-z]:[\\/].*)?$/u, 'an absolute path on a drive letter, or empty')
  .default('');

export const PobSettingsSchema: z.ZodType<{
  readonly enabled: boolean;
  /** 'auto' = the processors, the memory and the game decide alone. */
  readonly maxEngines: number | 'auto';
  /** Where each game's Path of Building lists its builds. Empty = a save stands in the data folder. */
  readonly buildsFolder: Readonly<Record<Game, string>>;
}> = z.strictObject({
  enabled: z.boolean().default(true),
  maxEngines: maxEngines.default('auto'),
  buildsFolder: z.strictObject({ poe1: buildsFolder, poe2: buildsFolder }).prefault({}),
});

export type PobSettings = z.infer<typeof PobSettingsSchema>;

const LiveSchema = z.looseObject({ maxEngines });

/** The setting as settings.json has it now. `atStart` stands for a section that names none. */
export const maxEnginesNow = (
  section: unknown,
  atStart: PobSettings['maxEngines'],
): PobSettings['maxEngines'] => {
  const live = LiveSchema.safeParse(section);
  return live.success ? live.data.maxEngines : atStart;
};
