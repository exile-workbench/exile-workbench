// S13 R39: EE2's pseudo rules and stat lines narrowed into the pricing pseudo reader's plain tables: pseudoTablesOf.
import type { Result } from '@exile-workbench/contracts';
import type { PseudoRuleData, PseudoStatLine, PseudoTables } from '@exile-workbench/pricing';
import { z } from 'zod';
import type { Ee2PseudoSource } from '../ee2/core.ts';

type Element = 'fire' | 'cold' | 'lightning';

/** EE2's `PseudoRule` (`pseudo/index.ts:66-77`): a feeder's multiplier defaults to 1, `required` to false. */
const RuleSchema = z.looseObject({
  pseudo: z.string(),
  group: z.string().optional(),
  stats: z.array(
    z.looseObject({
      ref: z.string(),
      multiplier: z.number().optional(),
      required: z.boolean().optional(),
    }),
  ),
});

/** EE2's `Stat` (`assets/data/interfaces.ts:34-52`), the members the reader reads. */
const StatSchema = z.looseObject({
  ref: z.string(),
  matchers: z.array(z.looseObject({ string: z.string(), negate: z.boolean().optional() })),
  trade: z.looseObject({
    inverted: z.boolean().optional(),
    ids: z.record(z.string(), z.array(z.string())),
  }),
});
/** A stats.ndjson line is a `Stat` or a `{ stats }` group (as `build/ensure-bundle.ts` reads it). */
const GroupSchema = z.looseObject({ stats: z.array(StatSchema) });

/** The three `to_x_ele_res` rules in EE2's order (`pseudo/index.ts:98-118`). */
const ELEMENT_ORDER = ['fire', 'cold', 'lightning'] as const satisfies readonly Element[];
const TO_X_ELE_RES = 'to_x_ele_res';

/** `{div_by_100}explicit.stat_N` is `explicit.stat_N` on the wire (pricing's `strippedTradeId`). */
const stripped = (id: string): string => (id.startsWith('{') ? id.slice(id.indexOf('}') + 1) : id);

const toRule = (rule: z.infer<typeof RuleSchema>): PseudoRuleData => ({
  pseudo: rule.pseudo,
  group: rule.group ?? null,
  stats: rule.stats.map((s) => ({
    ref: s.ref,
    multiplier: s.multiplier ?? 1,
    required: s.required ?? false,
  })),
});

/** The members of a ref's line that carry that ref, their non-pseudo trade ids stripped. */
const linesOf = (source: Ee2PseudoSource, ref: string): readonly PseudoStatLine[] => {
  const line = source.statByRef(ref);
  const group = GroupSchema.safeParse(line);
  const single = StatSchema.safeParse(line);
  const singles = single.success ? [single.data] : [];
  const members = group.success ? group.data.stats : singles;
  return members
    .filter((m) => m.ref === ref)
    .map((m) => ({
      ref,
      tradeIds: Object.entries(m.trade.ids)
        .filter(([type]) => type !== 'pseudo')
        .flatMap(([, ids]) => ids.map(stripped)),
      matchers: m.matchers.map((matcher) => ({
        text: matcher.string,
        negate: matcher.negate === true,
      })),
      inverted: m.trade.inverted === true,
    }));
};

/** Each feeder ref of a `to_x_ele_res` rule gains that rule's element. */
const elementsOf = (rules: readonly PseudoRuleData[]): ReadonlyMap<string, readonly Element[]> => {
  const elements = new Map<string, Element[]>();
  const perElement = rules.filter((rule) => rule.group === TO_X_ELE_RES);
  ELEMENT_ORDER.forEach((element, i) => {
    for (const { ref } of perElement[i]?.stats ?? []) {
      elements.set(ref, [...(elements.get(ref) ?? []), element]);
    }
  });
  return elements;
};

/** EE2's rules read eagerly, its stat lines per ref on demand, memoised. */
export const pseudoTablesOf = (source: Ee2PseudoSource): Result<PseudoTables, string> => {
  const parsed = z.array(RuleSchema).safeParse(source.pseudoRules);
  if (!parsed.success) {
    return { ok: false, error: `ee2 PSEUDO_RULES does not narrow: ${parsed.error.message}` };
  }
  const rules = parsed.data.map(toRule);
  const memo = new Map<string, readonly PseudoStatLine[]>();
  const statByRef = (ref: string): readonly PseudoStatLine[] => {
    const known = memo.get(ref);
    if (known !== undefined) {
      return known;
    }
    const lines = linesOf(source, ref);
    memo.set(ref, lines);
    return lines;
  };
  return { ok: true, value: { rules, statByRef, elements: elementsOf(rules) } };
};
