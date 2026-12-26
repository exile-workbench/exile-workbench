// @layer module. S6 R14, R16, R18, R19, AC12, AC17: buildInput over the old corpus equals the old oracle's parsed item, preset and rung-0 selection, and every exchange copy carries its record.
// eslint-disable-next-line no-restricted-imports -- the test serves the generated data folder beside the bundle and lists the corpus folder, which readFixture cannot
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { readFixture } from '@exile-workbench/config/testing';
import {
  CurrencyIdSchema,
  LeagueIdSchema,
  MAX_ITEM_TEXT_LENGTH,
  parseJson,
  PriceRequestSchema,
} from '@exile-workbench/contracts';
import { beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { ensureEe2CoreBundle } from '../build/ensure-bundle.ts';
import { traceInput, type BuildDeps, type BuildRequest } from './build-input.ts';
import { createGameData, loadBuildDeps, type GameData } from './create-game-data.ts';
import { ee2StatsOf, selectRung0Stats } from './rung0/stat-selection.ts';
import { tradeTagToRefName } from './rung0/trade-tags.ts';

const FOLDER = 'packages/game-data/test/fixtures/poe2';
const ITEMS = fileURLToPath(new URL('../test/fixtures/poe2/items/', import.meta.url));

const readerOf =
  (bundleUrl: URL) =>
  (relPath: string): Uint8Array | null =>
    new Uint8Array(readFileSync(fileURLToPath(new URL(relPath, bundleUrl))));

/** The old harness's options (`gen-poe2-fixtures.mjs` OPTS): Standard, no currency, collapse api. */
const requestOf = (itemText: string): BuildRequest => ({
  itemText,
  unidUnique: null,
  league: LeagueIdSchema.parse('Standard'),
  trade: { collapse: 'api', currency: null, listed: null },
});

const ExpectedSchema = z.looseObject({
  error: z.string().optional(),
  parsed: z.unknown().optional(),
  filters: z.unknown().optional(),
  stats: z.unknown().optional(),
  rung0: z.looseObject({ stats: z.array(z.string()) }).optional(),
});

/** A value as JSON reads it back: undefined members gone, NaN null. */
const asJson = (value: unknown): unknown => {
  const read = parseJson(JSON.stringify(value), z.unknown(), 'asJson');
  if (!read.ok) {
    throw new Error('not JSON');
  }
  return read.value;
};

const R = (value: unknown, key: string): unknown =>
  typeof value === 'object' && value !== null ? Reflect.get(value, key) : undefined;
const list = (value: unknown): unknown[] =>
  Array.isArray(value) ? value.map((v: unknown) => v) : [];

/** The old harness's `itemOf`: the parsed item's fields the C# port recorded. */
const itemOf = (item: unknown) => ({
  rarity: R(item, 'rarity'),
  category: R(item, 'category'),
  name: R(R(item, 'info'), 'name'),
  refName: R(R(item, 'info'), 'refName'),
  itemLevel: R(item, 'itemLevel') ?? null,
  quality: R(item, 'quality') ?? null,
  isUnidentified: R(item, 'isUnidentified'),
  // The oracle records a boolean; EE2 e131141f made the field an object present only on a corrupted item.
  isCorrupted: R(item, 'isCorrupted') !== undefined,
  isMirrored: R(item, 'isMirrored') ?? false,
  isFractured: R(item, 'isFractured') ?? false,
  isSanctified: R(item, 'isSanctified') ?? false,
  requires: R(item, 'requires') ?? null,
  note: R(item, 'note') ?? null,
  unknownModifiers: list(R(item, 'unknownModifiers')).map((m) => ({
    text: R(m, 'text'),
    type: R(m, 'type'),
  })),
  newMods: list(R(item, 'newMods')).map((mod) => ({
    info: R(mod, 'info'),
    stats: list(R(mod, 'stats')).map((s) => ({
      ref: R(R(s, 'stat'), 'ref'),
      trade: R(R(s, 'stat'), 'trade'),
      translation: { string: R(R(s, 'translation'), 'string') },
      roll: R(s, 'roll') ?? null,
    })),
  })),
  statsByType: list(R(item, 'statsByType')).map((calc) => ({
    ref: R(R(calc, 'stat'), 'ref'),
    type: R(calc, 'type'),
    sources: list(R(calc, 'sources')).map((src) => {
      const by = R(src, 'contributes');
      return by === undefined || by === null
        ? {}
        : { value: R(by, 'value'), min: R(by, 'min'), max: R(by, 'max') };
    }),
  })),
});

/** The old harness's `statOf`: a preset stat row as recorded. */
const statOf = (f: unknown) => ({
  tradeId: R(f, 'tradeId') ?? null,
  statRef: R(f, 'statRef'),
  text: R(f, 'text'),
  tag: R(f, 'tag'),
  disabled: R(f, 'disabled'),
  hidden: R(f, 'hidden') ?? null,
  option: R(f, 'option') ?? null,
  oils: R(f, 'oils') ?? null,
  sources: list(R(f, 'sources')).map((s) => R(R(s, 'modifier'), 'info')),
  roll: R(f, 'roll') ?? null,
});

const isD564Base = (parsed: unknown): boolean =>
  R(parsed, 'rarity') === 'Normal' &&
  R(parsed, 'category') !== 'Map' &&
  R(parsed, 'category') !== 'TowerAugment';

const expectedOf = (name: string) => {
  const want = parseJson(
    readFixture(`${FOLDER}/expected/${name.replace(/\.txt$/, '.json')}`),
    ExpectedSchema,
    name,
  );
  if (!want.ok) {
    throw new Error(`${name}: expected file unreadable`);
  }
  return want.value;
};

const sameJson = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** One corpus item against the oracle: the parts that differ, and whether it is a D564 base. */
const differencesOf = (deps: BuildDeps, name: string): { differ: string[]; d564: boolean } => {
  const want = expectedOf(name);
  const trace = traceInput(deps, requestOf(readFixture(`${FOLDER}/items/${name}`)));
  if (want.error !== undefined) {
    const refused = !trace.outcome.ok && trace.outcome.error.reason === 'line-not-read';
    return {
      differ: refused ? [] : [`${name}: the oracle's parse error is not line-not-read`],
      d564: false,
    };
  }
  const preset = trace.preset();
  if (trace.parsed === null || preset === null) {
    return { differ: [`${name}: not parsed`], d564: false };
  }
  const rows = ee2StatsOf(preset.presetStats);
  const d564 = isD564Base(trace.parsed);
  const selection =
    d564 || !rows.ok ? [] : selectRung0Stats(rows.value).map((s) => s.tradeIds.join('+'));
  const parts: readonly [string, unknown, unknown][] = [
    ['parsed', asJson(itemOf(trace.parsed)), want.parsed],
    ['filters', asJson(preset.filters), want.filters],
    ['stats', asJson(preset.presetStats.map(statOf)), want.stats],
    ['rung0.stats', selection, want.rung0?.stats],
  ];
  const differ = parts
    .filter(([, have, expected]) => !sameJson(have, expected))
    .map(([part]) => `${name}: ${part}`);
  const out = trace.outcome;
  const ladder =
    out.ok && out.value.kind === 'input' && out.value.input.mode === 'ladder'
      ? out.value.input
      : null;
  if (
    ladder !== null &&
    !sameJson(
      ladder.stats.map((s) => s.tradeIds.join('+')),
      selection,
    )
  ) {
    differ.push(`${name}: the ladder input's stats are not the rung-0 selection`);
  }
  return { differ, d564 };
};

describe('buildInput corpus', () => {
  let deps: BuildDeps | null = null;
  let gameData: GameData | null = null;
  const logged: string[] = [];

  beforeAll(async () => {
    const bundleUrl = await ensureEe2CoreBundle();
    const io = {
      readBytes: readerOf(bundleUrl),
      bundleUrl,
      read: (relPath: string) => readFixture(`packages/game-data/${relPath}`),
      log: (line: string) => logged.push(line),
    };
    deps = await loadBuildDeps(io);
    gameData = await createGameData(io);
  }, 120_000);

  // S19 R13 / AC13 (branch W): the accented tags are records now. Non-ASCII text is written as \u escapes.
  // EE2 aa52f640 (D-EE2-11) drops every GEM tradeTag and Legacy of Mj\u00f6lner's: the table holds no accented tag any
  // more; accented-exchange.contract.test.ts keeps the accent case on the 42a2b79f record.
  it('the real items table loads with its fourteen unnamed uniques skipped and no trade-tag skip line, and tradeTagToRefName holds neither m\u00f3rrigans-insight nor legacy-of-mj\u00f6lner since aa52f640', () => {
    expect(deps?.tradeTags.some((r) => r.tradeTag === 'alch')).toBe(true);
    expect(deps?.uniques.some((r) => r.refName === 'Headhunter')).toBe(true);
    const byTag = new Map<string, string>(tradeTagToRefName(deps?.tradeTags ?? []));
    expect(byTag.get('m\u00f3rrigans-insight')).toBeUndefined();
    expect(byTag.get('legacy-of-mj\u00f6lner')).toBeUndefined();
    expect([...new Set(logged)]).toEqual([
      expect.stringMatching(
        /^game data: items\.ndjson: 14 known unique record\(s\) skipped: no refName on Plate Belt \(line \d+\), no refName on Ring \(line \d+\), no refName on Ring \(line \d+\), no refName on Ring \(line \d+\), no refName on Burnished Gauntlets \(line \d+\), no refName on Runemastered Burnished Gauntlets \(line \d+\), no refName on Rusted Greathelm \(line \d+\), no refName on Runemastered Rusted Greathelm \(line \d+\), no refName on Shaman Mantle \(line \d+\), no refName on Runemastered Shaman Mantle \(line \d+\), no refName on Full Plate \(line \d+\), no refName on Runemastered Full Plate \(line \d+\), no refName on Wayfarer Jacket \(line \d+\), no refName on Runemastered Wayfarer Jacket \(line \d+\)$/,
      ),
    ]);
  });

  it('all 251 items equal their expected parsed item, filters, stats and rung0.stats as JSON, D564 items included', () => {
    if (deps === null) {
      throw new Error('no deps');
    }
    const names = readdirSync(ITEMS).filter((n) => n.endsWith('.txt'));
    expect(names).toHaveLength(250);
    const loaded = deps;
    const checked = names.map((name) => differencesOf(loaded, name));
    expect(checked.flatMap((c) => c.differ)).toEqual([]);
    expect(checked.filter((c) => c.d564).length).toBeGreaterThan(0);
  });

  it("the 14 exchange copies and uncut-skill-gem carry the record's refName, tradeTag and stackSize and tradeTagToRefName gets alch as Orb of Alchemy", () => {
    if (gameData === null) {
      throw new Error('no game data');
    }
    const tfx = fileURLToPath(new URL('../test/fixtures/poe2/tfx/', import.meta.url));
    // EE2 aa52f640 (D-EE2-11) drops every GEM tradeTag: the lineage gem copy is no exchange record any more; it is
    // searched on trade as a gem (S19 AC14, amended 11.12.2026; build-input.wombgift.test.ts holds its body).
    const lineage = 'exchange-lineage-gem.txt';
    const copies = [
      ...readdirSync(tfx).filter(
        (n) => n.startsWith('exchange-') && n.endsWith('.txt') && n !== lineage,
      ),
      'uncut-skill-gem.txt',
    ];
    expect(copies).toHaveLength(15);
    const lineageBuilt = gameData.buildInput(requestOf(readFixture(`${FOLDER}/tfx/${lineage}`)));
    expect(
      lineageBuilt.ok && lineageBuilt.value.kind === 'input'
        ? [lineageBuilt.value.input.mode, lineageBuilt.value.input.exchange]
        : lineageBuilt,
    ).toEqual(['exact', null]);
    const tags = gameData.tradeTagToRefName();
    for (const name of copies) {
      const text = readFixture(`${FOLDER}/tfx/${name}`);
      const lines = text.split(/\r?\n/);
      const stackLine = lines.find((l) => l.startsWith('Stack Size: '));
      const stack =
        stackLine === undefined
          ? null
          : Number(
              stackLine
                .slice('Stack Size: '.length)
                .replaceAll(/[^0-9/]/g, '')
                .split('/')[0],
            );
      const built = gameData.buildInput(requestOf(text));
      const exchange = built.ok && built.value.kind === 'input' ? built.value.input : null;
      expect(exchange?.mode, name).toBe('exchange');
      expect(exchange?.exchange?.refName, name).toBe(lines[2]);
      const tag = exchange?.exchange?.tradeTag ?? null;
      expect(tag === null ? null : tags.get(tag), name).toBe(lines[2]);
      expect(exchange?.exchange?.stackSize, name).toBe(stack);
    }
    const alchemy = gameData.buildInput(
      requestOf(readFixture(`${FOLDER}/tfx/exchange-currency-alchemy.txt`)),
    );
    expect(
      alchemy.ok && alchemy.value.kind === 'input' && alchemy.value.input.exchange?.stackSize,
    ).toBe(7);
    expect(tags.get(CurrencyIdSchema.parse('alch'))).toBe('Orb of Alchemy');
  });
});

const Rung0Schema = z.looseObject({ cases: z.array(z.looseObject({ text: z.string() })) });
type Copy = readonly [name: string, game: 'poe1' | 'poe2', text: string];

// Every copy of the PoE1 and PoE2 corpus folders and PoE1's rung-0 texts.
const corpusCopies = (): readonly Copy[] => {
  const folders = [
    ['poe1', 'poe1/items'],
    ['poe2', 'poe2/items'],
    ['poe2', 'poe2/refusals'],
    ['poe2', 'poe2/tfx'],
  ] as const;
  const copies = folders.flatMap(([game, dir]) =>
    readdirSync(fileURLToPath(new URL(`../test/fixtures/${dir}/`, import.meta.url)))
      .filter((n) => n.endsWith('.txt'))
      .map((n): Copy => [
        `${dir}/${n}`,
        game,
        readFixture(`packages/game-data/test/fixtures/${dir}/${n}`),
      ]),
  );
  const rung0 = parseJson(
    readFixture('packages/game-data/test/fixtures/poe1/rung0.json'),
    Rung0Schema,
    'Rung0',
  );
  if (!rung0.ok) {
    throw new Error('poe1/rung0.json does not parse');
  }
  return [
    ...copies,
    ...rung0.value.cases.map((c, at): Copy => [`poe1/rung0.json#${String(at)}`, 'poe1', c.text]),
  ];
};

describe('item text bound over the corpora (TS-MOD-26)', () => {
  it('no corpus item text of either game is refused by the POST /price bound, and the longest stays under a tenth of it', () => {
    const items = corpusCopies();
    // A folder read empty would pass vacuously: the corpora hold hundreds of copies.
    expect(items.length).toBeGreaterThan(400);
    const refused = items.filter(
      ([, game, itemText]) =>
        !PriceRequestSchema.safeParse({ game, unit: 'chaos', itemText }).success,
    );
    expect(refused.map(([name]) => name)).toEqual([]);
    expect(Math.max(...items.map(([, , text]) => text.length))).toBeLessThan(
      MAX_ITEM_TEXT_LENGTH / 10,
    );
  });
});
