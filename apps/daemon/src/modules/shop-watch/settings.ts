// The shop-watch module's settings section (S12a R2, the seam table): both games' jobs off by default (S28 R8).
import { z } from 'zod';

export const ShopWatchSettingsSchema = z.strictObject({
  enabled: z.boolean().default(false),
  poe1Enabled: z.boolean().default(false),
});
