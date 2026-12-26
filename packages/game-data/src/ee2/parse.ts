// EE2's parseClipboard answer narrowed at the bundle edge: ee2Parse, ee2ParsedOrNull.
import type { Result } from '@exile-workbench/contracts';
import { z } from 'zod';
import type { Ee2Core } from './core.ts';

const Ee2ResultSchema = z.looseObject({
  isOk: z.function(),
  value: z.unknown().optional(),
  error: z.unknown().optional(),
});

const RawItemSchema = z.looseObject({});

/** EE2's answer to a text: its parsed item, or its parse error. */
export const ee2Parse = (
  core: Pick<Ee2Core, 'parseClipboard'>,
  itemText: string,
): Result<object, string> => {
  const answer = Ee2ResultSchema.parse(core.parseClipboard(itemText));
  if (Reflect.apply(answer.isOk, answer, []) !== true) {
    return { ok: false, error: String(answer.error) };
  }
  const raw: unknown = answer.value;
  if (!RawItemSchema.safeParse(raw).success || typeof raw !== 'object' || raw === null) {
    throw new Error('ee2 parse: an ok answer holds no item');
  }
  return { ok: true, value: raw };
};

/** EE2's parsed item of a text, or null on a parse error. */
export const ee2ParsedOrNull = (core: Ee2Core, itemText: string): object | null => {
  const answer = ee2Parse(core, itemText);
  return answer.ok ? answer.value : null;
};
