// The job's own pacing of poe.ninja downloads (S8 R4): it never asks the bank for a refusal known in advance.

/** Background downloads: the bank's 60000 ms window plus its pad, so the next ask lands in an empty window. */
export const BACKGROUND_SPACING_MS = 61000;

/** The rolling window every priority is counted in, monotonic time. */
export const PACING_WINDOW_MS = 60000;

/** Downloads in any rolling window: the bank's click capacity 4 less one slot. */
export const DOWNLOADS_PER_WINDOW = 3;

type Priority = 'click' | 'background';

type PacingAnswer = { readonly ok: true } | { readonly ok: false; readonly untilMs: number };

/** When the rolling window allows one more download: the stamp that must leave it first, plus the window. */
const windowFreeAtMs = (stamps: readonly number[], monoMs: number): number => {
  const inWindow = stamps.filter((s) => monoMs - s < PACING_WINDOW_MS).toSorted((a, b) => a - b);
  const leaving = inWindow[inWindow.length - DOWNLOADS_PER_WINDOW];
  return leaving === undefined ? monoMs : leaving + PACING_WINDOW_MS;
};

/** `stamps` are the monotonic times of this job's own downloads, at least those of the last window. */
export const pacingAllows = (
  stamps: readonly number[],
  priority: Priority,
  monoMs: number,
): PacingAnswer => {
  const last = stamps.length === 0 ? null : Math.max(...stamps);
  const spacedAtMs =
    priority === 'background' && last !== null ? last + BACKGROUND_SPACING_MS : monoMs;
  const untilMs = Math.max(spacedAtMs, windowFreeAtMs(stamps, monoMs));
  return untilMs <= monoMs ? { ok: true } : { ok: false, untilMs };
};
