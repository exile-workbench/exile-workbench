// One value a module keeps in the daemon's meta store over a restart (S48 R30, R36, R37): read through its schema, what cannot be read told once, a write that fails told and never thrown.
import { parseJson, type Result } from '@exile-workbench/contracts';
import type { z } from 'zod';

/** The daemon's meta store, by shape. */
export type KeptMeta = {
  readonly get: (key: string) => Result<string | null, { readonly detail: string }>;
  readonly putDurable: (key: string, value: string) => Promise<void>;
};

type Kept<T> = {
  /** Null with none stored, or when its text is no such value. An error when the store cannot be read now. */
  readonly read: () => Result<T | null, string>;
  readonly write: (value: T) => void;
};

export const createKept = <T>(o: {
  readonly meta: KeptMeta;
  readonly key: string;
  readonly schema: z.ZodType<T>;
  /** What the value is, with its article: `a loaded build`. */
  readonly what: string;
  /** Told once. */
  readonly unread: (reason: string) => void;
  readonly notKept: (reason: string) => void;
}): Kept<T> => {
  let told = false;
  const tell = (reason: string): void => {
    if (!told) {
      told = true;
      o.unread(reason);
    }
  };
  return {
    read: () => {
      const row = o.meta.get(o.key);
      if (!row.ok) {
        tell(row.error.detail);
        return { ok: false, error: row.error.detail };
      }
      if (row.value === null) {
        return { ok: true, value: null };
      }
      const parsed = parseJson(row.value, o.schema, o.what);
      if (!parsed.ok) {
        tell(`the stored text is not ${o.what}`);
      }
      return { ok: true, value: parsed.ok ? parsed.value : null };
    },
    write: (value) => {
      o.meta.putDurable(o.key, JSON.stringify(value)).catch((error: unknown) => {
        o.notKept(error instanceof Error ? error.message : String(error));
      });
    },
  };
};
