// The backup module's settings section (S10 R23): on by default, the folder `<dataDir>\backups` unless the file names one.
import { z } from 'zod';

export const BackupSettingsSchema = z.strictObject({
  enabled: z.boolean().default(true),
  dir: z.string().exactOptional(),
});
