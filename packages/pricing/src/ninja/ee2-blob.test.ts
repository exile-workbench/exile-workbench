// @layer unit. S17 R19, R25, R29 (AC20, AC21, AC28): the EE2 blob, read back by the page's own cut rules, over tables
// derived from the recorded fixtures.
import { readFixture } from '@exile-workbench/config/testing';
import {
  LeagueIdSchema,
  NinjaExchangeOverviewSchema,
  NinjaStashOverviewSchema,
  parseJson,
  parseJsonText,
  type NinjaPriceTable,
  type NinjaType,
} from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { derivePriceTable } from './derive.ts';
import { ee2Blob } from './ee2-blob.ts';
import { ee2NamespaceMap } from './namespace-map.ts';
import { spliceNinjaPass } from './payload.ts';
import { uniqueQuote } from './unique-quote.ts';

const FIXTURES = 'packages/pricing/src/ninja/fixtures/';
const fixture = (file: string): string => readFixture(`${FIXTURES}${file}`);
const LEAGUE = LeagueIdSchema.parse('Forbidden Rites');

// ---- The page's cut rules, written from vendor/ee2/renderer/src/web/background/Prices.ts (submodule d95f53e):
// findPriceByQuery's key and `}}` end (EP:264-282), parseXchg and splitJsonBlob (EP:471-522). ----

type Query = { readonly ns: string; readonly name: string; readonly variant?: string };
type Block = {
  readonly ns: string;
  readonly cx: boolean;
  readonly url: string;
  readonly lines: string;
};

const json = (text: string): unknown => {
  const parsed = parseJsonText(text);
  if (!parsed.ok) {
    throw new Error(`not JSON: ${text.slice(0, 80)}`);
  }
  return parsed.value;
};

/** EP:471-477: the rates object, from the first `{"rates":` to the first `"}` after it. */
const parseXchg = (blob: string): unknown => {
  const start = blob.indexOf('{"rates":');
  const end = blob.indexOf('"}', start) + '"}'.length;
  return json(blob.slice(start, end));
};

type MapEntry = {
  readonly ns: string;
  readonly cx: boolean;
  readonly url: string;
  readonly type: string;
};

const mapEntries = (): readonly MapEntry[] => {
  const map = json(ee2NamespaceMap());
  if (typeof map !== 'object' || map === null || !('map' in map) || !Array.isArray(map.map)) {
    throw new Error('no map');
  }
  const entries: readonly MapEntry[] = map.map;
  return entries;
};

/** EP:479-522: the blob split at each `{"type":"`, a block kept when the map lists its type. */
const splitJsonBlob = (blob: string): Block[] => {
  const marker = '{"type":"';
  const map = mapEntries();
  const blocks: Block[] = [];
  let start = blob.indexOf(marker);
  while (start !== -1) {
    const end = blob.indexOf(marker, start + 1);
    const type = blob.slice(start + marker.length, blob.indexOf('"', start + marker.length));
    const entry = map.find((e) => e.type === type);
    if (entry !== undefined) {
      blocks.push({
        ns: entry.ns,
        cx: entry.cx,
        url: entry.url,
        lines: blob.slice(start, end === -1 ? blob.length : end),
      });
    }
    start = end;
  }
  return blocks;
};

/** EP:264-282: the key `{"name":<n>,"variant":<v>,"primaryValue":` (variant dropped when undefined), the line to `}}`. */
const findPriceByQuery = (blocks: readonly Block[], query: Query): unknown => {
  const key = JSON.stringify({ name: query.name, variant: query.variant, primaryValue: 0 }).replace(
    ':0}',
    ':',
  );
  for (const { ns, lines } of blocks) {
    if (ns !== query.ns) {
      continue;
    }
    const at = lines.indexOf(key);
    if (at !== -1) {
      return json(lines.slice(at, lines.indexOf('}}', at) + 2));
    }
  }
  return null;
};

// ---- The pass ----

const exchange = (file: string) => {
  const parsed = parseJson(fixture(file), NinjaExchangeOverviewSchema, file);
  if (!parsed.ok) {
    throw new Error(`${file} does not parse`);
  }
  return parsed.value;
};

const stash = (file: string) => {
  const parsed = parseJson(fixture(file), NinjaStashOverviewSchema, file);
  if (!parsed.ok) {
    throw new Error(`${file} does not parse`);
  }
  return parsed.value;
};

const CURRENCY = 'poe2-exchange-currency.json';
const UNCUT = 'poe2-exchange-uncut-gems.json';
const FLASKS = 'poe2-stash-unique-flasks.json';
const WEAPONS = 'poe2-stash-unique-weapons.json';

type Texts = readonly { readonly type: NinjaType; readonly body: string }[];

const recordedTexts: Texts = [
  { type: 'Currency', body: fixture(CURRENCY) },
  { type: 'UncutGems', body: fixture(UNCUT) },
  { type: 'UniqueWeapons', body: fixture(WEAPONS) },
  { type: 'UniqueFlasks', body: fixture(FLASKS) },
] as const;

const tableOf = (
  texts: Texts,
  history: readonly (NinjaPriceTable | null)[] = [],
): NinjaPriceTable =>
  derivePriceTable({
    bodies: texts.map(({ type, body }) => {
      if (type === 'UniqueWeapons' || type === 'UniqueFlasks') {
        const parsed = parseJson(body, NinjaStashOverviewSchema, type);
        if (!parsed.ok) {
          throw new Error(`${type} does not parse`);
        }
        return { type, overview: parsed.value };
      }
      if (type === 'Currency' || type === 'UncutGems' || type === 'Breach') {
        const parsed = parseJson(body, NinjaExchangeOverviewSchema, type);
        if (!parsed.ok) {
          throw new Error(`${type} does not parse`);
        }
        return { type, overview: parsed.value };
      }
      throw new Error(`no test body for ${type}`);
    }),
    currencySha256: 'e'.repeat(64),
    tradeTagToRefName: new Map(),
    history,
  });

const blobOf = (texts: Texts, table: NinjaPriceTable = tableOf(texts)): string => {
  const payload = spliceNinjaPass({
    league: LEAGUE,
    firstDownloadMs: 1,
    overviews: texts,
    missing: [],
  });
  const blob = ee2Blob({ payload, table });
  if (!blob.ok) {
    throw new Error(`no blob: ${blob.error.reason}`);
  }
  return blob.value;
};

/** Every line of every block, each cut as the page cuts it: from `{"name":` to its first `}}`. */
const everyLine = (blob: string): string[] => {
  const lines: string[] = [];
  for (let at = blob.indexOf('{"name":'); at !== -1; at = blob.indexOf('{"name":', at + 1)) {
    lines.push(blob.slice(at, blob.indexOf('}}', at) + 2));
  }
  return lines;
};

describe('ee2Blob', () => {
  it("the page's cuts find the rates, Uncut Skill Gem (Level 7) at 1, Olroth's Resolve at 5, a weapons unique by name and base, and every line parses alone with sparkline last", () => {
    const blob = blobOf(recordedTexts);
    const blocks = splitJsonBlob(blob);

    expect(parseXchg(blob)).toEqual({
      rates: { exalted: 761.1, chaos: 10.67 },
      primary: 'divine',
      secondary: 'chaos',
    });
    expect(blocks.map((b) => [b.ns, b.cx, b.url])).toEqual([
      ['ITEM', true, 'currency'],
      ['ITEM', true, 'uncut-gems'],
      ['UNIQUE', false, 'unique-weapons'],
      ['UNIQUE', false, 'unique-flasks'],
    ]);
    expect(
      findPriceByQuery(blocks, { ns: 'ITEM', name: 'Uncut Skill Gem (Level 7)' }),
    ).toMatchObject({
      name: 'Uncut Skill Gem (Level 7)',
      primaryValue: 1,
    });
    expect(findPriceByQuery(blocks, { ns: 'UNIQUE', name: "Olroth's Resolve" })).toEqual({
      name: "Olroth's Resolve",
      primaryValue: 5,
      detailsId: 'olroths-resolve-ultimate-life-flask',
      listingCount: 472,
      sparkline: { totalChange: 0, data: [0, -20, -20, null, -20, 0, 0] },
    });
    expect(
      findPriceByQuery(blocks, {
        ns: 'UNIQUE',
        name: 'Rampart Raptor',
        variant: 'Runeforged Tense Crossbow',
      }),
    ).toMatchObject({
      name: 'Rampart Raptor',
      variant: 'Runeforged Tense Crossbow',
      primaryValue: 0.1832,
    });
    expect(
      findPriceByQuery(blocks, { ns: 'UNIQUE', name: 'Rampart Raptor', variant: 'Tense Crossbow' }),
    ).toMatchObject({ primaryValue: 0.00424 });
    // Mjölner keeps its letter: the page's JSON.stringify key leaves it as it is.
    expect(
      findPriceByQuery(blocks, { ns: 'UNIQUE', name: 'Mjölner', variant: 'Torment Club' }),
    ).toMatchObject({ primaryValue: 0.0964 });

    const lines = everyLine(blob);
    expect(lines.length).toBeGreaterThan(10);
    for (const text of lines) {
      const line = json(text);
      expect(typeof line === 'object' && line !== null ? Object.keys(line).at(-1) : null).toBe(
        'sparkline',
      );
    }
  });

  it('thin lines carry thin directly before sparkline, no trend writes totalChange null and data [], a guarded chaos rate writes 10.67', () => {
    const thinExchange = JSON.stringify({
      core: { primary: 'divine' },
      lines: [
        { id: 'thin-one', primaryValue: 2, volumePrimaryValue: 1, maxVolumeCurrency: 'divine' },
      ],
      items: [{ id: 'thin-one', name: 'Thin One', detailsId: 'thin-one' }],
    });
    const thinUnique = JSON.stringify({
      core: { primary: 'divine' },
      lines: [
        { id: 7, name: 'Rare Find', baseType: 'Crude Bow', primaryValue: 3, listingCount: 2 },
        { id: 8, name: 'Zero Find', baseType: 'Crude Bow', primaryValue: 0 },
      ],
    });
    const texts: Texts = [
      { type: 'Currency', body: fixture(CURRENCY) },
      { type: 'Breach', body: thinExchange },
      { type: 'UniqueWeapons', body: thinUnique },
    ];
    const blob = blobOf(texts);
    expect(blob).toContain(
      '{"name":"Thin One","primaryValue":2,"detailsId":"thin-one","id":"thin-one","volumePrimaryValue":1,"maxVolumeCurrency":"divine","thin":true,"sparkline":{"totalChange":null,"data":[]}}',
    );
    expect(blob).toContain(
      '{"name":"Rare Find","variant":"Crude Bow","primaryValue":3,"detailsId":"","listingCount":2,"thin":true,"sparkline":{"totalChange":null,"data":[]}}',
    );

    // A unique line at value 0 is in the blob (the page shows it), never in the table's uniques (R7).
    expect(blob).toContain('{"name":"Zero Find","variant":"Crude Bow","primaryValue":0,');
    expect(tableOf(texts).uniques['Zero Find']).toBeUndefined();

    const currencyAt = (chaos: number): string => {
      const body = exchange(CURRENCY);
      return JSON.stringify({
        ...body,
        core: { ...body.core, rates: { ...body.core?.rates, chaos } },
      });
    };
    const history = [10.67, 10.5, 10.6].map((chaos) =>
      tableOf([{ type: 'Currency', body: currencyAt(chaos) }]),
    );
    const at107: Texts = [{ type: 'Currency', body: currencyAt(107) }];
    const guarded = tableOf(at107, history);
    expect(guarded.core).toEqual({ chaos: { raw: 107, bound: 10.67 } });
    expect(blobOf(at107, guarded)).toContain('{"rates":{"exalted":761.1,"chaos":10.67},');
  });

  it("an unidentified Olroth's Resolve asked as EE2 asks a flask and uniqueQuote with base Ultimate Life Flask both answer the identified line at 5 divines", () => {
    const table = tableOf(recordedTexts);
    const blocks = splitJsonBlob(blobOf(recordedTexts, table));
    // GD:134-149: a flask's unique query carries no variant, an unidentified copy is asked by name and base alone.
    expect(findPriceByQuery(blocks, { ns: 'UNIQUE', name: "Olroth's Resolve" })).toMatchObject({
      primaryValue: 5,
    });
    const quote = uniqueQuote(table, { name: "Olroth's Resolve", base: 'Ultimate Life Flask' });
    expect(quote.match === 'none' ? null : [quote.match, quote.line.divines]).toEqual(['exact', 5]);
  });

  it('a v1 payload answers its blob and a payload with no Currency overview or not a pass answers Err', () => {
    const currency = fixture(CURRENCY);
    const v1 = `{"v":1,"source":"poe.ninja/poe2/api/economy/exchange/current/overview","league":"Forbidden Rites","firstDownloadMs":1,"overviews":[{"type":"Currency","overview":${currency}}]}`;
    const table = tableOf([{ type: 'Currency', body: currency }]);
    const old = ee2Blob({ payload: v1, table });
    expect(old.ok).toBe(true);
    expect(old.ok ? parseXchg(old.value) : null).toMatchObject({
      rates: { exalted: 761.1, chaos: 10.67 },
    });

    const noCurrency = spliceNinjaPass({
      league: LEAGUE,
      firstDownloadMs: 1,
      overviews: [{ type: 'UniqueFlasks', body: fixture(FLASKS) }],
      missing: [],
    });
    expect(ee2Blob({ payload: noCurrency, table })).toEqual({
      ok: false,
      error: { reason: 'no-currency' },
    });
    for (const payload of ['', '{}', '{"v":3}', 'not json']) {
      expect(ee2Blob({ payload, table })).toEqual({ ok: false, error: { reason: 'not-a-pass' } });
    }
    expect(stash(FLASKS).lines).toHaveLength(2);
  });
});
