// The sales-watch module's settings section (S12c R20, E-S12c-6): off by default until the user's live check, the PoE1 job too (S28 R8).
import { z } from 'zod';

export const SalesWatchSettingsSchema = z.strictObject({
  enabled: z.boolean().default(false),
  poe1Enabled: z.boolean().default(false),
});
