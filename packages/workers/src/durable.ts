// Durable stand-down (S10 R15) and the job state key rule (S10 R16, mk row 3): the stored value, its restore and the key check.
import { parseJsonText } from '@exile-workbench/contracts';

/** The `job_state` key a job's stand-down lives under (R15). */
export const STAND_DOWN_KEY = 'stand-down';

const KEY_PATTERN = /^[a-z][a-z0-9-]{0,63}$/;
const WARN_RAW_MAX = 200;

/** A state key outside R16's rule: a caller's bug, thrown before any read or write. */
export class JobStateKeyRefused extends Error {
  override name = 'JobStateKeyRefused';
}

/** Throws JobStateKeyRefused for a key outside `^[a-z][a-z0-9-]{0,63}$` or holding `cursor` or `position` (R16). */
export const checkStateKey = (key: string): void => {
  if (!KEY_PATTERN.test(key) || key.includes('cursor') || key.includes('position')) {
    throw new JobStateKeyRefused(`job state key refused: "${key}"`);
  }
};

type StandDown = { readonly untilWallMs: number; readonly failures: number };

/** The stored text, key order fixed: `{"untilWallMs":<ms>,"failures":<n>}`. */
export const formatStandDown = (value: StandDown): string =>
  `{"untilWallMs":${String(value.untilWallMs)},"failures":${String(value.failures)}}`;

export type StandDownWarn = (fields: { readonly raw: string }) => void;

type RestoreStandDownInput = {
  readonly raw: string | null;
  readonly nowWallMs: number;
  readonly standDownMs: number;
  readonly warn: StandDownWarn;
};

type RestoredStandDown = { readonly remainingMs: number; readonly failures: number };

const isStandDown = (value: unknown): value is StandDown => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const keys = Object.keys(value);
  if (keys.length !== 2 || !('untilWallMs' in value) || !('failures' in value)) {
    return false;
  }
  return (
    Number.isSafeInteger(value.untilWallMs) &&
    Number.isSafeInteger(value.failures) &&
    Number(value.failures) >= 0
  );
};

/** Reads the stored stand-down: absent, the JSON `null`, a past value and an unreadable one (warned once) read as none; the rest is clamped to standDownMs (R15). */
export const restoreStandDown = (input: RestoreStandDownInput): RestoredStandDown | null => {
  if (input.raw === null) {
    return null;
  }
  const parsed = parseJsonText(input.raw);
  // job_state values are text, so the `null` R15 writes when a stand-down ends arrives as the JSON text `null`.
  if (parsed.ok && parsed.value === null) {
    return null;
  }
  if (!parsed.ok || !isStandDown(parsed.value)) {
    input.warn({ raw: input.raw.slice(0, WARN_RAW_MAX) });
    return null;
  }
  const value = parsed.value;
  if (value.untilWallMs <= input.nowWallMs) {
    return null;
  }
  return {
    remainingMs: Math.min(value.untilWallMs - input.nowWallMs, input.standDownMs),
    failures: value.failures,
  };
};
