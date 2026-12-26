// The grading module's settings section (S18 R1): on by default.
import { z } from 'zod';

export const GradingSettingsSchema = z.strictObject({
  enabled: z.boolean().default(true),
});
