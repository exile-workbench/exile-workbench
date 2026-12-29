// @layer unit. The source is the newest priced run a replay can resend, else a cold start.
import { describe, expect, it } from 'vitest';
import { readFixture } from '@exile-workbench/config/testing';
import { parseJson, PriceRunSchema, type PriceRun } from '@exile-workbench/contracts';
import { pickSource, type SourceRow } from './source.ts';

const ringOf = (): PriceRun => {
  const parsed = parseJson(
    readFixture('packages/contracts/fixtures/price/run-ring.json'),
    PriceRunSchema,
    'PriceRun',
  );
  if (!parsed.ok) {
    throw new Error('run-ring.json does not parse');
  }
  return parsed.value;
};

/** The ring run priced off its band, its strict anchor taken but not applied. */
const okRun = (): PriceRun => {
  const ring = ringOf();
  if (ring.strictAnchor === null) {
    throw new Error('run-ring.json lost its strict anchor');
  }
  return { ...ring, basis: 'band', strictAnchor: { ...ring.strictAnchor, applied: false } };
};

const noMarketRun = (): PriceRun => ({
  ...okRun(),
  status: 'no-market',
  price: null,
  divine: null,
  basis: null,
  band: null,
  floor: null,
  queryId: null,
  rung: null,
  comparables: 0,
  strictAnchor: null,
  warnings: ['no stranger listing'],
});

const row = (
  id: number,
  run: PriceRun | string | null,
  over: Partial<SourceRow> = {},
): SourceRow => ({
  id,
  ts: Date.UTC(2026, 11, 20),
  kind: 'run',
  answerV: 1,
  answer: run === null || typeof run === 'string' ? run : JSON.stringify(run),
  itemText: 'Prismatic Ring',
  itemHash: 'hash',
  rung0Hash: 'rung0',
  category: 'ring',
  rulesV: 3,
  ...over,
});

describe('market-watch source', () => {
  it('a newest no-market run over an older ok run picks the ok run, an only run with floor set or an applied strict anchor answers cold-start, and an answer_v other than 1, a null queryBody, a refused kind or an answer that fails PriceRunSchema is no source', () => {
    const ok = okRun();
    const ring = ringOf();
    const band = ok.band;
    if (band === null) {
      throw new Error('the ok run lost its band');
    }
    const floored: PriceRun = {
      ...ok,
      floor: { low: band.low, high: band.high, droppedIdentity: [], asks: [] },
    };
    // Every variant is a valid run, so each answer below is the source rule's, never the schema's.
    for (const run of [ok, noMarketRun(), floored, ring, { ...ok, queryBody: null }]) {
      expect(PriceRunSchema.safeParse(run).error?.issues ?? []).toEqual([]);
    }

    const picked = pickSource([row(9, noMarketRun()), row(4, ok)]);
    expect(picked.kind).toBe('replay');
    expect(picked.kind === 'replay' ? [picked.row.id, picked.run.runId] : []).toEqual([
      4,
      ok.runId,
    ]);
    expect(pickSource([row(2, ok, { kind: 'reprice' })]).kind).toBe('replay');

    expect(pickSource([row(5, floored)])).toEqual({ kind: 'cold-start' });
    expect(pickSource([row(5, ring)])).toEqual({ kind: 'cold-start' });
    expect(pickSource([])).toEqual({ kind: 'cold-start' });

    expect(pickSource([row(6, ok, { answerV: 0 })])).toEqual({ kind: 'cold-start' });
    expect(pickSource([row(6, { ...ok, queryBody: null })])).toEqual({ kind: 'cold-start' });
    expect(pickSource([row(6, ok, { kind: 'refused' })])).toEqual({ kind: 'cold-start' });
    expect(pickSource([row(6, ok, { kind: 'replay' })])).toEqual({ kind: 'cold-start' });
    expect(pickSource([row(6, '{"v":1}')])).toEqual({ kind: 'cold-start' });
    expect(pickSource([row(6, 'not json')])).toEqual({ kind: 'cold-start' });
    expect(pickSource([row(6, null)])).toEqual({ kind: 'cold-start' });
  });

  it('a run of a fractured item from before 24.12.2026 is no source, a later one is, and an ordinary item keeps its old run', () => {
    const itemText = 'Sapphire Ring\n{ Fractured Suffix Modifier }\n+38% to Fire Resistance';
    const after = { itemText, ts: Date.UTC(2026, 11, 24) };

    expect(pickSource([row(7, okRun(), { itemText })])).toEqual({ kind: 'cold-start' });
    expect(pickSource([row(8, okRun(), after)]).kind).toBe('replay');
    expect(pickSource([row(7, okRun())]).kind).toBe('replay');
  });

  it.each([
    ['a copied text', 'Item Class: Jewels\r\nRarity: Rare\r\nDoom Cut\r\nSapphire'],
    ['a listing', '{"rarity":"Rare","typeLine":"Sapphire"}'],
  ])(
    'a PoE2 rare jewel priced before rules version 4 is no source, a later one is: %s',
    (_name, itemText) => {
      const jewel = { itemText, category: 'Jewel' };
      const poe1 = { ...okRun(), game: 'poe1' as const };

      expect(pickSource([row(7, okRun(), jewel)])).toEqual({ kind: 'cold-start' });
      expect(pickSource([row(7, okRun(), { ...jewel, rulesV: null })])).toEqual({
        kind: 'cold-start',
      });
      expect(pickSource([row(8, okRun(), { ...jewel, rulesV: 4 })]).kind).toBe('replay');
      expect(pickSource([row(7, poe1, jewel)]).kind).toBe('replay');
      expect(pickSource([row(7, okRun(), { ...jewel, category: 'Ring' })]).kind).toBe('replay');
      const magic = { ...jewel, itemText: itemText.replace('Rare', 'Magic') };
      expect(pickSource([row(7, okRun(), magic)]).kind).toBe('replay');
    },
  );

  it('a run from before 26.12.2026 that may have asked one step under a small whole roll and does not say so is no source', () => {
    // A stored line prints `#` for its roll, so only the min tells: a 2 was asked as 1.
    const asked = (min: number | null): PriceRun => ({
      ...okRun(),
      modVector: [{ id: 'explicit.stat_level', text: '# to Level of all Comet Skills', min }],
    });
    for (const min of [0, 1, 4, -5]) {
      const run = asked(min);
      const lowerRolls = [{ text: '# to Level of all Comet Skills', min }];
      expect(pickSource([row(9, run)])).toEqual({ kind: 'cold-start' });
      expect(pickSource([row(9, { ...run, lowerRolls })]).kind).toBe('replay');
      expect(pickSource([row(9, run, { ts: Date.UTC(2026, 11, 26) })]).kind).toBe('replay');
    }
    for (const min of [5, 34, 1.5, null]) {
      expect(pickSource([row(9, asked(min))]).kind).toBe('replay');
    }
  });
});
