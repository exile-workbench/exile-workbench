// The scanner module's settings section (S29 R1): off by default (E3, CR22).
import { z } from 'zod';

export const ScannerSettingsSchema = z.strictObject({
  poe1Enabled: z.boolean().default(false),
});
