// @layer module. S19 R5, R6, AC5, AC7: an unidentified rare or magic copy takes the exact `unidentified` path, an unidentified magic waystone the waystone path, an unknown base refuses.
// eslint-disable-next-line no-restricted-imports -- the test serves the generated data folder beside the bundle, which is no fixture (S19 R5)
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { readFixture } from '@exile-workbench/config/testing';
import { LeagueIdSchema } from '@exile-workbench/contracts';
import { beforeAll, describe, expect, it } from 'vitest';
import { ensureEe2CoreBundle } from '../build/ensure-bundle.ts';
import { traceInput, type BuildDeps, type BuildRequest, type InputTrace } from './build-input.ts';
import { loadBuildDeps } from './create-game-data.ts';

const REFUSALS = 'packages/game-data/test/fixtures/poe2/refusals';

const readerOf =
  (bundleUrl: URL) =>
  (relPath: string): Uint8Array | null =>
    new Uint8Array(readFileSync(fileURLToPath(new URL(relPath, bundleUrl))));

const requestOf = (itemText: string): BuildRequest => ({
  itemText,
  unidUnique: null,
  league: LeagueIdSchema.parse('Standard'),
  trade: { collapse: 'api', currency: null, listed: null },
});

const inputOf = (trace: InputTrace, label: string) => {
  const { outcome } = trace;
  if (!outcome.ok || outcome.value.kind !== 'input') {
    throw new Error(`${label}: no input: ${JSON.stringify(outcome)}`);
  }
  return outcome.value.input;
};

describe('unidentified path', () => {
  let deps: BuildDeps | null = null;
  const traceOf = (text: string): InputTrace => {
    if (deps === null) {
      throw new Error('no build deps');
    }
    return traceInput(deps, requestOf(text));
  };
  const rowTrace = (row: number): InputTrace =>
    traceOf(readFixture(`${REFUSALS}/${String(row)}.txt`));

  beforeAll(async () => {
    const bundleUrl = await ensureEe2CoreBundle();
    deps = await loadBuildDeps({ readBytes: readerOf(bundleUrl), bundleUrl, log: () => undefined });
  }, 120_000);

  it('rows 1402 and 1404 are exact with empty stats, unidentified true and rarity rare, the mace 1402 keeps itemLevel 68 enabled, and row 1399 is the same with rarity magic', () => {
    for (const [row, rarity] of [
      [1402, 'rare'],
      [1404, 'rare'],
      [1399, 'magic'],
    ] as const) {
      const trace = rowTrace(row);
      const input = inputOf(trace, String(row));
      expect(
        [trace.path, input.mode, input.fallbackWithoutStats, input.stats],
        String(row),
      ).toEqual(['unidentified', 'exact', false, []]);
      expect(input.filters.unidentified.value, String(row)).toBe(true);
      expect(input.filters.rarity, String(row)).toBe(rarity);
    }
    const mace = inputOf(rowTrace(1402), '1402');
    expect(mace.filters.itemLevel).toEqual({ value: 68, max: null, disabled: false });
  });

  it('row 1417 is the waystone exact path with unidentified true and mapTier 3', () => {
    const trace = rowTrace(1417);
    const input = inputOf(trace, '1417');
    expect([trace.path, input.mode]).toEqual(['waystone', 'exact']);
    expect(input.filters.unidentified.value).toBe(true);
    expect(input.filters.mapTier?.min).toBe(3);
    expect(input.filters.rarity).toBe('magic');
  });

  it('an unidentified rare waystone with no Revives Available section takes its record tier 3 and is the waystone exact path with unidentified true and rarity rare', () => {
    // EE2 reads a tier only from a `Revives Available:` section (Parser.ts:391-395): withRecordTier gives this copy its record's.
    const trace = traceOf(
      'Item Class: Waystones\nRarity: Rare\nWaystone (Tier 3)\n--------\nItem Level: 68\n--------\nUnidentified\n--------\nCan be used in a Map Device, allowing you to enter a Map. Waystones can only be used once.\n',
    );
    const input = inputOf(trace, 'rare waystone');
    expect([trace.path, input.mode]).toEqual(['waystone', 'exact']);
    expect(input.filters.unidentified.value).toBe(true);
    expect(input.filters.mapTier?.min).toBe(3);
    expect(input.filters.rarity).toBe('rare');
  });

  it('an unidentified magic copy on a base EE2 does not know answers line-not-read naming its base line, never a throw', () => {
    // No word of the name is a base, so EE2's parse answers item.unknown before the mode (which throws on no type).
    const magic =
      'Item Class: Rings\nRarity: Magic\nQzxv Vrrpl\n--------\nItem Level: 60\n--------\nUnidentified\n';
    const rare = magic.replace('Rarity: Magic', 'Rarity: Rare\nDoom Knot');
    for (const text of [magic, rare]) {
      const trace = traceOf(text);
      expect(trace.outcome).toEqual({
        ok: false,
        error: { reason: 'line-not-read', error: 'line not read: Qzxv Vrrpl' },
      });
      expect(trace.path).toBeNull();
    }
  });
});
