// The store.durableFull setting (S9 R30): putDurable under synchronous FULL, off unless the store section says true.
import { z } from 'zod';
import type { SettingsDoc } from './settings/settings.ts';
import { parseLoose } from './settings/loose.ts';

export const STORE_SETTINGS_SECTION = 'store';

export const DurableSettingSchema: z.ZodObject<{ durableFull: z.ZodDefault<z.ZodBoolean> }> =
  z.object({ durableFull: z.boolean().default(false) });

/** The loader has refused a bad section at open, so a refusal here is a broken invariant and throws. */
export const readDurableFull = (doc: SettingsDoc): boolean => {
  const section = doc[STORE_SETTINGS_SECTION] ?? {};
  const parsed = parseLoose(STORE_SETTINGS_SECTION, DurableSettingSchema, section);
  if (!parsed.ok) {
    throw new Error(`settings ${parsed.error.zodPath}: ${parsed.error.message}`);
  }
  return DurableSettingSchema.parse(parsed.value.value).durableFull;
};
