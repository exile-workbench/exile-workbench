// The bank module's settings section: background spend, poe.ninja's prices apart, is off unless the file turns it on.
import { z } from 'zod';

export const BankSettingsSchema = z.strictObject({
  background: z.strictObject({ enabled: z.boolean().default(false) }).default({ enabled: false }),
});
