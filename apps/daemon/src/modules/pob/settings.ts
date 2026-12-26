// The pob section of settings.json (S40 R2, S41 R29, S43 R24): the module's switch, the folders PoB keeps its builds in, read at the start, and the most engines, which is read again at every look at the cap.
import type { Game } from '@exile-workbench/contracts';
import { BuildsFolderSchema, MaxEnginesSchema } from '@exile-workbench/pob/settings';
import { z } from 'zod';

export const PobSettingsSchema: z.ZodType<{
  readonly enabled: boolean;
  /** 'auto' = the processors, the memory and the game decide alone. */
  readonly maxEngines: number | 'auto';
  /** Where each game's Path of Building lists its builds. Empty = a save stands in the data folder. */
  readonly buildsFolder: Readonly<Record<Game, string>>;
}> = z.strictObject({
  enabled: z.boolean().default(true),
  maxEngines: MaxEnginesSchema.default('auto'),
  buildsFolder: z
    .strictObject({ poe1: BuildsFolderSchema.default(''), poe2: BuildsFolderSchema.default('') })
    .prefault({}),
});

export type PobSettings = z.infer<typeof PobSettingsSchema>;

const LiveSchema = z.looseObject({ maxEngines: MaxEnginesSchema });

/** The setting as settings.json has it now. `atStart` stands for a section that names none. */
export const maxEnginesNow = (
  section: unknown,
  atStart: PobSettings['maxEngines'],
): PobSettings['maxEngines'] => {
  const live = LiveSchema.safeParse(section);
  return live.success ? live.data.maxEngines : atStart;
};
