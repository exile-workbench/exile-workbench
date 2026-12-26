// @layer unit. D1 (10.12.2026, PoE2 1.0 eve): a stat id the trade site's held stats list lacks is dropped from the
// price input before any search, its line named in a warning; no list, a failed read or a short list drops nothing. An
// option-valued line is live in either listed shape (`id|option`, or a bare id carrying `option.options`). The held
// list over the real client: live-stats.module.test.ts.
import { LeagueIdSchema, type Trade2DataAnswer } from '@exile-workbench/contracts';
import { buildQuery, type PricingInput } from '@exile-workbench/pricing';
import { describe, expect, it } from 'vitest';
import { ladderInput } from '../../ladder-ask.testing.ts';
import {
  deadLineWarning,
  heldLiveStatIds,
  liveListOf,
  MIN_LIVE_STAT_IDS,
  withLiveStats,
  type LiveList,
} from './live-stats.ts';

type StatFilter = PricingInput['stats'][number];

const stat = (
  tradeIds: readonly string[],
  text: string,
  over: Partial<StatFilter> = {},
): StatFilter => ({
  tradeIds,
  text,
  statRef: `ref ${text}`,
  tag: 'explicit',
  roll: { min: 10, max: null, dp: false, tradeInvert: false, goodness: 0.5 },
  option: null,
  sourceTiers: [null],
  hidden: false,
  disabled: false,
  ...over,
});

const LIFE = stat(['explicit.stat_3299347043'], '+# to maximum Life');
const FIRE = stat(['explicit.stat_3372524247'], '+#% to Fire Resistance');
const DEAD = stat(['explicit.stat_9999999999'], '#% increased Removed Stat');

const inputOf = (stats: readonly StatFilter[]): PricingInput => ({
  ...ladderInput({
    ...{ game: 'poe2', league: LeagueIdSchema.parse('Standard'), stats },
    worn: { category: 'armour.boots', itemClass: 'Boots', baseType: 'Two-Toned Boots' },
  }),
  aptFilters: {},
});

/** Filler entries up to the floor, so a list made of a few real entries is a usable list. */
const filler = (): { id: string }[] =>
  Array.from({ length: MIN_LIVE_STAT_IDS }, (_, n) => ({
    id: `explicit.stat_filler_${String(n)}`,
  }));

/** A held list of the given entries (GGG's shape: groups of entries) plus filler. */
const listOfEntries = (entries: readonly object[]): LiveList | null =>
  liveListOf([{ id: 'explicit', label: 'Explicit', entries: [...entries, ...filler()] }]);

const listOf = (ids: readonly string[]): LiveList | null =>
  listOfEntries(ids.map((id) => ({ id })));

const LIVE = [...LIFE.tradeIds, ...FIRE.tradeIds] as const;

const bodyText = (input: PricingInput): string => {
  const built = buildQuery(
    input,
    input.stats.filter((s) => !s.disabled),
  );
  return built.ok ? built.value.text : built.error.error;
};

describe('withLiveStats', () => {
  it('drops a dead id among live ones as if its line were unticked, the warning naming that line', () => {
    const input = inputOf([LIFE, DEAD, FIRE]);
    const out = withLiveStats(input, listOf(LIVE));
    expect(out.warnings).toEqual([deadLineWarning('#% increased Removed Stat')]);
    expect(out.warnings[0]).toBe(
      '1 line is not in the search, the trade site no longer lists it: #% increased Removed Stat',
    );
    expect(out.input.stats).toEqual([LIFE, { ...DEAD, disabled: true }, FIRE]);
    expect(bodyText(out.input)).toBe(bodyText(inputOf([LIFE, { ...DEAD, disabled: true }, FIRE])));
    expect(bodyText(out.input)).not.toContain('stat_9999999999');
  });

  it('with every id live answers the same input object, so the body is byte-identical', () => {
    const input = inputOf([LIFE, FIRE]);
    const out = withLiveStats(input, listOf(LIVE));
    expect(out.input).toBe(input);
    expect(out.warnings).toEqual([]);
  });

  it('the floor is a tenth of the 8 237 distinct ids the live trade2 list held on 10.12.2026', () => {
    expect(MIN_LIVE_STAT_IDS).toBe(Math.floor(8237 / 10));
  });

  it('with no list, or a list under the floor, drops nothing', () => {
    const input = inputOf([LIFE, DEAD]);
    expect(withLiveStats(input, null)).toEqual({ input, warnings: [] });
    const short = Array.from({ length: MIN_LIVE_STAT_IDS - 3 }, (_, n) => ({
      id: `x.${String(n)}`,
    }));
    const entries = [...LIVE.map((id) => ({ id })), ...short];
    expect(entries).toHaveLength(MIN_LIVE_STAT_IDS - 1);
    expect(liveListOf([{ entries }])).toBeNull();
    expect(liveListOf([{ entries: [...entries, { id: 'x.last' }] }])).not.toBeNull();
    expect(liveListOf([])).toBeNull();
    expect(liveListOf([{ entries: 'not a list' }])).toBeNull();
  });

  it('a line of several ids (a count group, min 1 of its alternatives) keeps its live ids with no warning; all dead drops the line', () => {
    const twin = stat(
      ['explicit.stat_3299347043', 'fractured.stat_3299347043', 'desecrated.stat_3299347043'],
      '+# to maximum Life',
    );
    const kept = withLiveStats(
      inputOf([twin]),
      listOf(['explicit.stat_3299347043', 'desecrated.stat_3299347043']),
    );
    expect(kept.warnings).toEqual([]);
    expect(kept.input.stats[0]?.tradeIds).toEqual([
      'explicit.stat_3299347043',
      'desecrated.stat_3299347043',
    ]);
    expect(kept.input.stats[0]?.disabled).toBe(false);
    const gone = withLiveStats(inputOf([twin, FIRE]), listOf(FIRE.tradeIds));
    expect(gone.warnings).toEqual([deadLineWarning('+# to maximum Life')]);
    expect(gone.input.stats[0]).toEqual({ ...twin, disabled: true });
  });

  it.each([
    ['pseudo', 'pseudo.pseudo_total_life'],
    ['explicit', 'explicit.stat_1'],
    ['implicit', 'implicit.stat_2'],
    ['rune', 'rune.stat_3'],
    ['desecrated', 'desecrated.stat_4'],
    ['fractured', 'fractured.stat_5'],
  ])('a %s id is checked like any other: dropped when absent, kept when listed', (_kind, id) => {
    const line = stat([id], `line ${id}`);
    const input = inputOf([LIFE, line]);
    expect(withLiveStats(input, listOf([...LIFE.tradeIds, id])).input).toBe(input);
    const dropped = withLiveStats(input, listOf(LIFE.tradeIds));
    expect(dropped.input.stats[1]?.disabled).toBe(true);
    expect(dropped.warnings).toEqual([deadLineWarning(`line ${id}`)]);
  });

  it('never drops an internal item. row (a property or waystone filter, not a stats list id), a hidden or an unticked line', () => {
    const armour = stat(['item.armour'], 'Armour');
    const hidden = stat(['explicit.stat_hidden'], 'hidden line', { hidden: true });
    const unticked = stat(['explicit.stat_off'], 'unticked line', { disabled: true });
    const input = inputOf([LIFE, armour, hidden, unticked]);
    const out = withLiveStats(input, listOf(LIFE.tradeIds));
    expect(out.input).toBe(input);
    expect(out.warnings).toEqual([]);
  });
});

describe('withLiveStats over option-valued stats (C1): the id is sent as id|option', () => {
  // Recorded PoE1 `api/trade/data/stats` (browser-ext `stats-fallback.json`), entries copied verbatim: the split shape,
  // one id per option and no bare entry.
  const RING_SPLIT = [
    {
      id: 'explicit.stat_3642528642|2',
      text: 'Only affects Passives in Medium Ring',
      type: 'explicit',
    },
    {
      id: 'explicit.stat_3642528642|1',
      text: 'Only affects Passives in Small Ring',
      type: 'explicit',
    },
  ];
  const EXECUTIONER = {
    id: 'enchant.stat_2954116742|10016',
    text: 'Allocates Executioner',
    type: 'enchant',
  };
  // The same file's other shape: a bare id whose options ride in `option.options`.
  const SEARING = {
    id: 'pseudo.pseudo_searing_implicit_tier',
    text: 'Searing Exarch Implicit Modifier (#)',
    type: 'pseudo',
    option: {
      options: [
        { id: 1, text: 'Lesser' },
        { id: 2, text: 'Greater' },
      ],
    },
  };

  it('the reviewer probe: a bare id with option 10016 is live when the list holds id|10016 only', () => {
    const line = stat(['enchant.stat_2954116742'], 'Allocates #', { option: 10016 });
    const input = inputOf([LIFE, line]);
    const out = withLiveStats(input, listOfEntries([{ id: LIFE.tradeIds[0] }, EXECUTIONER]));
    expect(out.input).toBe(input);
    expect(out.warnings).toEqual([]);
  });

  it('the split shape: the listed option is live, an unlisted option of a listed stat is dropped', () => {
    const medium = stat(['explicit.stat_3642528642'], 'Only affects Passives in # Ring', {
      option: 2,
    });
    const massive = stat(['explicit.stat_3642528642'], 'Massive Ring line', { option: 6 });
    const out = withLiveStats(inputOf([medium, massive]), listOfEntries(RING_SPLIT));
    expect(out.input.stats).toEqual([medium, { ...massive, disabled: true }]);
    // W6: the stat is listed, only this option is not.
    expect(out.warnings).toEqual([
      '1 line is not in the search, the trade site does not list this choice of it: Massive Ring line',
    ]);
  });

  it('the split shape: a line of that stat carrying no option is live (never a false drop)', () => {
    const bare = stat(['explicit.stat_3642528642'], 'Only affects Passives in # Ring');
    const input = inputOf([bare]);
    expect(withLiveStats(input, listOfEntries(RING_SPLIT)).input).toBe(input);
  });

  it('the bare shape with option.options: a line of that id with an option is live', () => {
    const tier = stat(['pseudo.pseudo_searing_implicit_tier'], 'Searing Exarch (#)', { option: 2 });
    const input = inputOf([tier]);
    expect(withLiveStats(input, listOfEntries([SEARING])).input).toBe(input);
  });

  it("the PoE2 answer as the client's type holds it (Trade2DataAnswer, split ids of the live list of 10.12.2026)", () => {
    const answer = {
      result: [
        {
          id: 'explicit',
          label: 'Explicit',
          entries: [
            {
              id: 'explicit.stat_3891355829|1',
              text: 'Upgrades Radius to Medium',
              type: 'explicit',
            },
            {
              id: 'explicit.stat_3891355829|2',
              text: 'Upgrades Radius to Large',
              type: 'explicit',
            },
            ...filler(),
          ],
        },
      ],
    } satisfies Trade2DataAnswer;
    const radius = stat(['explicit.stat_3891355829'], 'Upgrades Radius to #', { option: 2 });
    const gone = stat(['explicit.stat_3891355829'], 'Radius option 3', { option: 3 });
    const out = withLiveStats(inputOf([radius, gone]), liveListOf(answer.result));
    expect(out.input.stats).toEqual([radius, { ...gone, disabled: true }]);
  });
});

describe('heldLiveStatIds', () => {
  it('no client, or a client whose read throws, holds no list', async () => {
    expect(await heldLiveStatIds(undefined)()).toBeNull();
    const throwing = (): never => {
      throw new Error('not used');
    };
    expect(await heldLiveStatIds(throwing)()).toBeNull();
  });
});
