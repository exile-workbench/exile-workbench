// The screen reader's switch as the overlay reads it (S39 R1, R25): the daemon's settings.json, the file Configure saves: isScreenReaderOn.
import { parseJson, type Result } from '@exile-workbench/contracts';
import { z } from 'zod';

const SwitchSchema = z.looseObject({
  vision: z.looseObject({ enabled: z.boolean().optional() }).optional(),
});

/** Off for a file that is unread or broken: off is the default, and a key that answers nothing is the game's. */
export const isScreenReaderOn = (settings: Result<string, string>): boolean => {
  if (!settings.ok) {
    return false;
  }
  const parsed = parseJson(settings.value, SwitchSchema, 'settings.json');
  return parsed.ok && parsed.value.vision?.enabled === true;
};
