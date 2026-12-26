// @layer module. S13 R39: EE2's live pseudo rules and stat lines, read from the generated bundle, as the pseudo reader's tables.
// eslint-disable-next-line no-restricted-imports -- the test serves the generated data folder beside the bundle, which is no fixture
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { PseudoTables } from '@exile-workbench/pricing';
import { beforeAll, describe, expect, it } from 'vitest';
import { ensureEe2CoreBundle } from '../../build/ensure-bundle.ts';
import { createEe2CoreLoader } from '../ee2/core.ts';
import { pseudoTablesOf } from './pseudo-tables.ts';

const readerOf =
  (bundleUrl: URL) =>
  (relPath: string): Uint8Array | null =>
    new Uint8Array(readFileSync(fileURLToPath(new URL(relPath, bundleUrl))));

describe('pseudo tables', () => {
  let tables: PseudoTables | null = null;

  beforeAll(async () => {
    const bundleUrl = await ensureEe2CoreBundle();
    const core = await createEe2CoreLoader({ readBytes: readerOf(bundleUrl), bundleUrl })();
    const read = pseudoTablesOf(core);
    if (!read.ok) {
      throw new Error(read.error);
    }
    tables = read.value;
  }, 120_000);

  it("the bundle's 16 live rules read with their pseudo refs, groups, multipliers and required feeders, every feeder ref has its stat lines with non-pseudo trade ids and matchers, a negate wording is read, no feeder stat is inverted (the live table holds none), elements maps the all-elemental feeder to fire, cold and lightning, a two-element feeder to its two and a chaos-only feeder to none, and a core without the rules answers an error naming PSEUDO_RULES", () => {
    if (tables === null) {
      throw new Error('no tables');
    }
    const { rules, statByRef, elements } = tables;
    expect(rules).toHaveLength(16);
    expect(rules.every((rule) => rule.pseudo.length > 0 && rule.stats.length > 0)).toBe(true);
    expect(rules.map((rule) => rule.group).filter((g) => g !== null)).toContain('to_all_res');
    expect(rules.some((rule) => rule.stats.some((s) => s.multiplier !== 1))).toBe(true);
    expect(rules.some((rule) => rule.stats.some((s) => s.required))).toBe(true);

    const feeders = [...new Set(rules.flatMap((rule) => rule.stats.map((s) => s.ref)))];
    const lines = feeders.flatMap((ref) => statByRef(ref));
    const unlined = feeders.filter((ref) => statByRef(ref).length === 0);
    expect(unlined).toEqual([]);
    expect(lines.every((line) => line.matchers.length > 0)).toBe(true);
    expect(lines.filter((line) => line.tradeIds.length > 0).length).toBeGreaterThan(0);
    expect(lines.flatMap((line) => line.tradeIds).some((id) => id.startsWith('pseudo.'))).toBe(
      false,
    );
    expect(lines.some((line) => line.matchers.some((m) => m.negate))).toBe(true);
    expect(lines.filter((line) => line.inverted)).toEqual([]);
    expect(statByRef('a ref EE2 does not hold')).toEqual([]);

    expect(elements.get('#% to all Elemental Resistances')).toEqual(['fire', 'cold', 'lightning']);
    expect(elements.get('#% to Fire and Cold Resistances')).toEqual(['fire', 'cold']);
    expect(elements.get('#% to Chaos Resistance')).toBeUndefined();

    const none = pseudoTablesOf({ pseudoRules: undefined, statByRef: () => undefined });
    expect(none.ok ? null : none.error).toMatch(/PSEUDO_RULES/);
  });
});
