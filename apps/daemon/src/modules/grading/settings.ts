// The grading module's settings section: on by default.
import { z } from 'zod';

export const GradingSettingsSchema = z.strictObject({
  enabled: z.boolean().default(true),
});
