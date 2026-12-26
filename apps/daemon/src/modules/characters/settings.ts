// The characters section of settings.json (S48 R38, D-S48-22): whether the game's client log is read, and where it stands when Windows does not know.
import { z } from 'zod';

// Empty, or a path on a drive letter: no share and nothing relative.
const logFile = z
  .string()
  .max(260)
  .regex(/^(?:[A-Za-z]:[\\/].*)?$/u, 'an absolute path on a drive letter, or empty')
  .default('');

export const CharactersSettingsSchema = z.strictObject({
  enabled: z.boolean().default(true),
  clientLog: z.strictObject({ poe1: logFile, poe2: logFile }).prefault({}),
});
