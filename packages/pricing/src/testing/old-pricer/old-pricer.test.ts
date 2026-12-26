// @layer unit. S4 "Fixture tests": every old-pricer copy matches its PROVENANCE.md sha256 and its zod schema, and no seller name or token survived the scrub.
import { parseJson } from '@exile-workbench/contracts';
import { readFixture } from '@exile-workbench/config/testing';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { D35DoorSchema, D35RingPageSchema, loadD35 } from './d35.ts';
import { FullLadderInputsFileSchema, loadFullLadderInputs } from './full-ladder-inputs.ts';
import { FullLadderFileSchema, loadFullLadder } from './full-ladder.ts';
import { LadderPureFileSchema, loadLadderPure } from './ladder-pure.ts';
import { loadPagePrice, PagePriceFileSchema } from './page-price.ts';
import { OLD_PRICER_FOLDER, provenanceRows, sha256 } from './read.ts';
import { loadRecordBody, RecordBodyFileSchema } from './record-body.ts';
import { loadSummariseInputs, SummariseInputsFileSchema } from './summarise-inputs.ts';
import { loadSummarise, SummariseFileSchema } from './summarise.ts';

type Copy = {
  readonly file: string;
  readonly schema: z.ZodType;
  readonly scrubbed: 'yes' | 'no';
};

// Each copied file, its schema and the scrub state PROVENANCE.md must state.
const COPIES: readonly Copy[] = [
  { file: 'summarise.json', schema: SummariseFileSchema, scrubbed: 'no' },
  { file: 'summarise-inputs.json', schema: SummariseInputsFileSchema, scrubbed: 'no' },
  { file: 'ladder-pure.json', schema: LadderPureFileSchema, scrubbed: 'yes' },
  { file: 'full-ladder.json', schema: FullLadderFileSchema, scrubbed: 'yes' },
  { file: 'full-ladder-inputs.json', schema: FullLadderInputsFileSchema, scrubbed: 'yes' },
  { file: 'record-body.json', schema: RecordBodyFileSchema, scrubbed: 'no' },
  { file: 'd35/r0.json', schema: D35RingPageSchema, scrubbed: 'yes' },
  { file: 'd35/door.json', schema: D35DoorSchema, scrubbed: 'no' },
  { file: 'd35/r0-true.json', schema: D35RingPageSchema, scrubbed: 'yes' },
] as const;

const SELLER = /^Seller\d+#\d{4}$/;

// Every string that names an account: `account.name`, `accountName` and a bare `account` string.
const accountNames = (value: unknown, key: string, parent: string): string[] => {
  if (Array.isArray(value)) {
    return value.flatMap((item) => accountNames(item, key, parent));
  }
  if (typeof value === 'object' && value !== null) {
    return Object.entries(value).flatMap(([k, v]) => accountNames(v, k, key));
  }
  const named =
    (key === 'name' && parent === 'account') || key === 'accountName' || key === 'account';
  return named && typeof value === 'string' ? [value] : [];
};

describe('old-pricer fixtures', () => {
  it('PROVENANCE.md lists every copy once with its old source path, commit and scrub state, and each listed sha256 equals the committed bytes', () => {
    const provenance = readFixture(`${OLD_PRICER_FOLDER}/PROVENANCE.md`);
    expect(provenance).toContain('`6348fa10`');
    expect(provenance).toContain('28.10.2026');
    const rows = provenanceRows();
    expect(rows.map((r) => r.fixture)).toEqual(COPIES.map((c) => c.file));
    for (const [i, row] of rows.entries()) {
      expect(row.source, row.fixture).toMatch(
        /^(contract-fixtures|recordings\/35-poe2-tracer-live-check)\/[^/]+\.json$/,
      );
      expect(row.scrubbed, row.fixture).toBe(COPIES[i]?.scrubbed);
      expect(sha256(readFixture(`${OLD_PRICER_FOLDER}/${row.fixture}`)), row.fixture).toBe(
        row.sha256,
      );
    }
  });

  it('each copy parses against its schema, and no account name outside Seller<N>#<NNNN> nor any eyJ token remains', () => {
    for (const { file, schema } of COPIES) {
      const text = readFixture(`${OLD_PRICER_FOLDER}/${file}`);
      const parsed = parseJson(text, schema, file);
      expect(parsed.ok ? [] : parsed.error.issues.slice(0, 5), file).toEqual([]);
      expect(text.includes('eyJ'), file).toBe(false);
      const raw = parseJson(text, z.unknown(), file);
      const names = raw.ok ? accountNames(raw.value, '$', '') : ['<unparsed>'];
      expect(
        names.filter((name) => !SELLER.test(name)),
        file,
      ).toEqual([]);
    }
  });

  it('the typed loaders answer the case counts the spec names, and S1 page-price-item-poe2.json passes its schema', () => {
    const summarise = loadSummarise();
    expect([summarise.archived.length, summarise.synthetic.length]).toEqual([40, 16]);
    const inputs = loadSummariseInputs();
    expect([inputs.archived.length, inputs.synthetic.length]).toEqual([40, 16]);
    const sections = loadLadderPure().sections;
    const count = (name: string): number => {
      const found = sections.find((s) => s.section === name);
      return found !== undefined && 'cases' in found ? (found.cases?.length ?? -1) : -1;
    };
    expect(
      ['softenMin', 'listingAge', 'ownListings', 'modVector', 'exactSuggest', 'dropOrder'].map(
        count,
      ),
    ).toEqual([40, 9, 8, 6, 11, 13]);
    const ladder = loadFullLadder();
    expect(ladder.cases).toHaveLength(125);
    expect(ladder.cases.filter((c) => c.kind === 'synthetic')).toHaveLength(95);
    expect(Object.keys(loadFullLadderInputs().listings).length).toBeGreaterThan(0);
    expect(loadRecordBody().cases).toHaveLength(13);
    expect(Object.keys(loadPagePrice().cases)).toHaveLength(13);
    const page = parseJson(
      readFixture('packages/contracts/fixtures/price/page-price-item-poe2.json'),
      PagePriceFileSchema,
      'PagePriceFile',
    );
    expect(page.ok).toBe(true);
    const d35 = loadD35();
    expect([d35.r0.fetch.body.result.length, d35.r0True.fetch.body.result.length]).toEqual([
      10, 10,
    ]);
    expect([d35.r0.ts, d35.door.body.rates.divine, d35.door.body.rates.exalted]).toEqual([
      1791822967601, 10.51, 0.014013333333333333,
    ]);
  });
});
