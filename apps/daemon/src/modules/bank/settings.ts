// The bank module's settings section (S2 R31): background spend, poe.ninja's prices apart, is off unless the file turns it on.
import { z } from 'zod';

export const BankSettingsSchema = z.strictObject({
  background: z.strictObject({ enabled: z.boolean().default(false) }).default({ enabled: false }),
});
