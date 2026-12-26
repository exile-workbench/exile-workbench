// The shop-watch module's settings section: both games' jobs off by default.
import { z } from 'zod';

export const ShopWatchSettingsSchema = z.strictObject({
  enabled: z.boolean().default(false),
  poe1Enabled: z.boolean().default(false),
});
