// @layer module. S23 R11: an advanced copy's fractured line keeps a " (fractured)" mark (vendor/ee2 advanced-mod-desc.ts
// FRACTURED_LINE; APT cuts only scourge, enchant and implicit), and APT's parser read the line as no stat. The mark is cut
// before the parse: the corpus copy searches the line in its life total (vendor/apt en/stats.ndjson) and warns of nothing.
import { readFixture } from '@exile-workbench/config/testing';
import { LeagueIdSchema, parseJson } from '@exile-workbench/contracts';
import { beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { GameData } from '../create-game-data.ts';
import { loadPoe1GameData } from './apt-core.testkit.ts';

const league = LeagueIdSchema.parse('Mercenaries');
const trade = { collapse: 'api', currency: null, listed: null } as const;
const CASE = 'boots-fractured.txt';
const TOTAL_LIFE = 'pseudo.pseudo_total_life';

const CorpusSchema = z.looseObject({
  cases: z.array(z.looseObject({ name: z.string(), text: z.string() })),
});

/** A case's copy of `test/fixtures/poe1/rung0.json` (PROVENANCE.md names its source). */
const corpusText = (name: string): string => {
  const corpus = parseJson(
    readFixture('packages/game-data/test/fixtures/poe1/rung0.json'),
    CorpusSchema,
    'rung0.json',
  );
  const text = corpus.ok ? corpus.value.cases.find((c) => c.name === name)?.text : undefined;
  if (text === undefined) {
    throw new Error(`no corpus case ${name}`);
  }
  return text;
};

describe('PoE1 fractured line mark', () => {
  let gameData: GameData | null = null;
  beforeAll(async () => {
    gameData = await loadPoe1GameData();
  }, 120_000);

  it('boots-fractured searches its fractured +93 to maximum Life as the life total 93 and warns of nothing', () => {
    const text = corpusText(CASE);
    expect(text).toContain('+93 to maximum Life (fractured)');
    const out = gameData?.buildInput({ itemText: text, unidUnique: null, league, trade });
    if (out?.ok !== true || out.value.kind !== 'input') {
      throw new Error(`${CASE}: no input`);
    }
    const built = gameData?.poe1?.request(out.value.input, out.value.input.stats);
    const sent = built?.ok === true ? JSON.stringify(built.value.body.query.stats) : '';
    expect({
      warnings: out.value.warnings,
      life: out.value.input.stats
        .filter((s) => s.tradeIds.includes(TOTAL_LIFE))
        .map((s) => `${TOTAL_LIFE} ${String(s.roll?.min)}`),
      sent: sent.includes(`{"id":"${TOTAL_LIFE}","value":{"min":93},"disabled":false}`),
    }).toEqual({ warnings: [], life: [`${TOTAL_LIFE} 93`], sent: true });
  });
});
