// The stash module's settings section (S29 R6, R8): the watch is off by default (E3, CR22).
import { z } from 'zod';

export const StashSettingsSchema = z.strictObject({
  poe1Enabled: z.boolean().default(false),
  /** A scheduled tick also skips while PoE1 is known not running. */
  onlyWhilePoe1Runs: z.boolean().default(false),
});
