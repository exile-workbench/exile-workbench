// The scanner module's settings section: off by default.
import { z } from 'zod';

export const ScannerSettingsSchema = z.strictObject({
  poe1Enabled: z.boolean().default(false),
});
