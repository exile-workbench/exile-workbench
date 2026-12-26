// The market-watch module's settings section (S12b R23): both games' jobs off by default (S28 R8), the next-cut hint's percent and hours of both games.
import { z } from 'zod';

export const MarketWatchSettingsSchema = z.strictObject({
  enabled: z.boolean().default(false),
  poe1Enabled: z.boolean().default(false),
  cutPercent: z.int().min(0).max(90).default(10),
  cutHours: z.int().min(0).max(168).default(12),
});

export type MarketWatchSettings = z.infer<typeof MarketWatchSettingsSchema>;
