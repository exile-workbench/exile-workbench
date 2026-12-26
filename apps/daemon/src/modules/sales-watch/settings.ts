// The sales-watch module's settings section: off by default, the PoE1 job too.
import { z } from 'zod';

export const SalesWatchSettingsSchema = z.strictObject({
  enabled: z.boolean().default(false),
  poe1Enabled: z.boolean().default(false),
});
