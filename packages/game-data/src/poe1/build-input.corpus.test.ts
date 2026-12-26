// @layer module. S23 R8, R11, AC6: buildInput over the copied old PoE1 rung-0 corpus answers each case's mode, item
// filters and kept stats as the old rung 0 did, except the cases of deviations.json, each with its reason.
import { readFixture } from '@exile-workbench/config/testing';
import { LeagueIdSchema, parseJson } from '@exile-workbench/contracts';
import { beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { PricingInput } from '@exile-workbench/pricing';
import type { GameData } from '../create-game-data.ts';
import { itemText, loadPoe1GameData } from './apt-core.testkit.ts';

const FOLDER = 'packages/game-data/test/fixtures/poe1';

const OldStatSchema = z.looseObject({
  ref: z.string(),
  ids: z.array(z.string()),
  tag: z.string().nullable(),
  group: z.string().nullable(),
  disabled: z.boolean(),
  hidden: z.string().nullable(),
});
type OldStat = z.infer<typeof OldStatSchema>;

const CorpusSchema = z.looseObject({
  options: z.looseObject({ league: z.string() }),
  cases: z.array(
    z.looseObject({
      name: z.string(),
      text: z.string(),
      mode: z.string(),
      stats: z.array(OldStatSchema).optional(),
      body: z.string().optional(),
    }),
  ),
});
type Corpus = z.infer<typeof CorpusSchema>;

const DeviationsSchema = z.looseObject({
  deviations: z.array(
    z.looseObject({
      case: z.string(),
      aspect: z.enum(['mode', 'filters', 'stats']),
      detail: z.string(),
      reason: z.string().min(1),
    }),
  ),
});

const read = <T>(file: string, schema: z.ZodType<T>): T => {
  const parsed = parseJson(readFixture(`${FOLDER}/${file}`), schema, file);
  if (!parsed.ok) {
    throw new Error(`${file}: ${JSON.stringify(parsed.error.issues.slice(0, 3))}`);
  }
  return parsed.value;
};

const OLD_MODE: Readonly<Record<string, string>> = { ninja: 'exchange', none: 'refused' } as const;
const FRACTURED = 'fractured';

/** The old ladder's kept list (`cloneStats`): hidden and disabled property rows out; a fractured row always in. */
const oldKept = (stats: readonly OldStat[]): string[] => {
  const rows = stats.filter((s) => s.group === null && s.ids.length > 0);
  const pinned = new Set(
    rows.filter((s) => s.hidden !== null && s.tag === FRACTURED).map((s) => s.ref),
  );
  return rows
    .filter(
      (s) =>
        s.tag === FRACTURED ||
        (s.hidden === null && !(s.tag === 'property' && s.disabled) && !pinned.has(s.ref)),
    )
    .map((s) => `${s.ref} ${s.ids.join('|')}`);
};
/**
 * The filter groups `createTradeRequest` writes from `item.*` stat rows (`apt: pathofexile-trade.ts:431-586`): they are
 * the stats aspect, and their bounds follow `searchStatRange`, 10 here (R11) against the corpus's 0.
 */
const STAT_GROUPS: readonly string[] = [
  'armour_filters',
  'weapon_filters',
  'heist_filters',
] as const;
const STAT_KEYS: readonly string[] = [
  'map_iiq',
  'map_bonus',
  'map_iir',
  'map_packsize',
  'chart_sulphur',
  'memory_level',
  'stored_experience',
] as const;

const BodySchema = z.looseObject({
  query: z.looseObject({
    name: z.unknown().optional(),
    type: z.unknown().optional(),
    filters: z.record(z.string(), z.looseObject({ filters: z.record(z.string(), z.unknown()) })),
  }),
});

/** A body's item filters, name and type as leaf paths, the stat-written ones left out. */
const itemLeaves = (text: string): Map<string, string> => {
  const body = parseJson(text, BodySchema, 'body');
  const leaves = new Map<string, string>();
  if (!body.ok) {
    leaves.set('unreadable', text);
    return leaves;
  }
  const { name, type, filters } = body.value.query;
  leaves.set('name', JSON.stringify(name));
  leaves.set('type', JSON.stringify(type));
  for (const [group, { filters: keys }] of Object.entries(filters)) {
    if (STAT_GROUPS.includes(group)) {
      continue;
    }
    for (const [key, value] of Object.entries(keys)) {
      if (!STAT_KEYS.includes(key)) {
        leaves.set(`${group}.${key}`, JSON.stringify(value));
      }
    }
  }
  return leaves;
};

/** `+` only the new body writes the path, `-` only the old, `~` both, differently. */
const sign = (a: string | undefined, b: string | undefined): string => {
  if (a === undefined) {
    return '+';
  }
  return b === undefined ? '-' : '~';
};

/** The leaf paths two bodies differ at. */
const leafDiff = (old: Map<string, string>, now: Map<string, string>): string[] =>
  [...new Set([...old.keys(), ...now.keys()])].flatMap((key) => {
    const [a, b] = [old.get(key), now.get(key)];
    return a === b ? [] : [`${sign(a, b)}${key}`];
  });

/** The stat rows two kept lists differ by, their ids' kind (`explicit.stat_N`). */
const statDiff = (old: readonly string[], now: readonly string[]): string[] => {
  const kind = (s: string) => (s.split(' ').at(-1) ?? '').replace(/stat_\d+/u, 'stat_N');
  const gone = old.filter((s) => !now.includes(s)).map((s) => `-${kind(s)}`);
  const added = now.filter((s) => !old.includes(s)).map((s) => `+${kind(s)}`);
  return gone.length + added.length === 0 ? ['order'] : [...new Set([...gone, ...added])];
};

type Aspect = 'mode' | 'filters' | 'stats';
type Found = { readonly case: string; readonly aspect: Aspect; readonly detail: string };
type Case = Corpus['cases'][number];
type Out = ReturnType<GameData['buildInput']>;

const modeOf = (out: Out): string => {
  if (!out.ok) {
    return 'refused';
  }
  return out.value.kind === 'input' ? out.value.input.mode : 'unique-candidates';
};

/** A ladder case's item filters and kept stats against the old rung 0's. */
const ladderMismatches = (
  gameData: GameData,
  kase: Case & { readonly stats: readonly OldStat[] },
  input: PricingInput,
): Found[] => {
  const found: Found[] = [];
  const built = gameData.poe1?.request(input, input.stats);
  if (kase.body !== undefined) {
    const diff =
      built?.ok === true
        ? leafDiff(itemLeaves(kase.body), itemLeaves(built.value.text))
        : [`not built: ${built?.ok === false ? built.error.error : 'no builder'}`];
    if (diff.length > 0) {
      found.push({ case: kase.name, aspect: 'filters', detail: diff.join(' ') });
    }
  }
  const kept = input.stats.map((s) => `${s.statRef} ${s.tradeIds.join('|')}`);
  const old = oldKept(kase.stats);
  if (JSON.stringify(kept) !== JSON.stringify(old)) {
    found.push({ case: kase.name, aspect: 'stats', detail: statDiff(old, kept).join(' ') });
  }
  return found;
};

/** Each case's differing aspects against the old rung 0, with what differs. */
const mismatchesOf = (gameData: GameData, corpus: Corpus): Found[] => {
  const league = LeagueIdSchema.parse(corpus.options.league);
  return corpus.cases.flatMap((kase): Found[] => {
    const out = gameData.buildInput({
      itemText: kase.text,
      unidUnique: null,
      league,
      trade: { collapse: 'api', currency: null, listed: null },
    });
    const mode = modeOf(out);
    const oldMode = OLD_MODE[kase.mode] ?? kase.mode;
    if (mode !== oldMode) {
      const why = out.ok ? mode : `${out.error.reason}: ${out.error.error}`;
      return [{ case: kase.name, aspect: 'mode', detail: `${oldMode} -> ${why}` }];
    }
    const { stats } = kase;
    return out.ok && out.value.kind === 'input' && mode === 'ladder' && stats !== undefined
      ? ladderMismatches(gameData, { ...kase, stats }, out.value.input)
      : [];
  });
};
describe('PoE1 rung 0 corpus', () => {
  let gameData: GameData | null = null;
  beforeAll(async () => {
    gameData = await loadPoe1GameData();
  }, 120_000);

  it("every case's mode, filters and stats equal the old rung 0 except the cases of deviations.json, each with its detail and reason", () => {
    if (gameData === null) {
      throw new Error('no PoE1 game data');
    }
    const corpus = read('rung0.json', CorpusSchema);
    const { deviations } = read('deviations.json', DeviationsSchema);
    const found = mismatchesOf(gameData, corpus);
    expect({
      cases: corpus.cases.length,
      found: found.map((f) => `${f.case} ${f.aspect}: ${f.detail}`),
    }).toEqual({
      cases: 405,
      found: deviations.map((d) => `${d.case} ${d.aspect}: ${d.detail}`),
    });
  });

  it('the exact routes send the old exact search filters: an unidentified rare its identified false and item level, a gem its level, a normal base its own rarity', () => {
    if (gameData === null) {
      throw new Error('no PoE1 game data');
    }
    const loaded = gameData;
    const misc = (name: string): unknown => {
      const out = loaded.buildInput({
        itemText: itemText(name),
        unidUnique: null,
        league: LeagueIdSchema.parse('Mercenaries'),
        trade: { collapse: 'api', currency: null, listed: null },
      });
      if (!out.ok || out.value.kind !== 'input') {
        throw new Error(`${name}: no input`);
      }
      const built = loaded.poe1?.request(out.value.input, out.value.input.stats);
      if (built?.ok !== true) {
        throw new Error(`${name}: no body`);
      }
      return { mode: out.value.input.mode, filters: built.value.body.query.filters };
    };
    expect([misc('05-unid-rare'), misc('08-gem'), misc('13-normal-base')]).toMatchObject([
      {
        mode: 'exact',
        filters: {
          type_filters: { filters: { rarity: { option: 'rare' } } },
          misc_filters: { filters: { identified: { option: 'false' }, ilvl: { min: 75 } } },
        },
      },
      { mode: 'exact', filters: { misc_filters: { filters: { gem_level: { min: 20 } } } } },
      { mode: 'exact', filters: { type_filters: { filters: { rarity: { option: 'normal' } } } } },
    ]);
  });
});
