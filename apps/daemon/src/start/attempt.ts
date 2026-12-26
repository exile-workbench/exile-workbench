// A step whose caught error is dropped for a fixed rule: its message may quote what the module or the cookie file holds.
import type { Result } from '@exile-workbench/contracts';

/** A rule's name, never a caught message. */
export type Step<T> = Result<T, { readonly rule: string }>;

export const broken = <T>(rule: string): Step<T> => ({ ok: false, error: { rule } });

export const attempt = async <T>(rule: string, run: () => T | Promise<T>): Promise<Step<T>> => {
  try {
    return { ok: true, value: await run() };
  } catch {
    return broken(rule);
  }
};
