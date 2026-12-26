// @layer unit. S34 R24: the item filters door maps the preset rows the price search leaves out (each marked
// `hidden`), keeps a sent row with an option id, keeps one kind per stat, reads `#` as a number on an unsent row, and
// writes a PoE2 granted skill in a section of its own. The search builder is a fake; the route module test runs the real one.
import { describe, expect, it, vi } from 'vitest';
import type { AgentItemFiltersRequest } from '@exile-workbench/contracts';
import { readAgentItemFilters, type AgentItemSearch } from './index.ts';

const SIGNAL = new AbortController().signal;

const and = (id: string, value: object) => ({
  type: 'and',
  filters: [{ id, value, disabled: false }],
});

const ask = (over: Partial<AgentItemFiltersRequest> = {}): AgentItemFiltersRequest => ({
  rarity: 'rare',
  baseType: 'Gold Amulet',
  mods: {},
  purpose: 'price_build',
  ...over,
});

describe('agent item filters, preset rows', () => {
  it('preset rows the search left out map their lines, marked hidden; a sent row with an option id keeps its line', async () => {
    const row = (over: object) => ({
      tag: 'explicit',
      text: '# to Intelligence',
      tradeIds: ['explicit.stat_328541901'],
      sourceNames: [null],
      option: null,
      roll: null,
      hidden: 'filters.hide_const_roll',
      value: null,
      ...over,
    });
    const poe1 = vi.fn<AgentItemSearch>(() => ({
      ok: true,
      value: {
        stats: [and('enchant.stat_3948993189|12', {})],
        rows: [
          {
            tag: 'enchant',
            text: 'Added Small Passive Skills grant: 12% increased Physical Damage',
            tradeIds: ['enchant.stat_3948993189|12'],
            sourceNames: [null],
          },
        ],
        preset: [
          // Sent: its id is in the body, so no second stat.
          row({
            tag: 'enchant',
            text: 'Added Small Passive Skills grant: 12% increased Physical Damage',
            tradeIds: ['enchant.stat_3948993189|12'],
            hidden: null,
          }),
          // APT clears a constant roll's bounds and keeps its value (`create-stat-filters.ts:376-381`).
          row({ roll: { min: null, max: null, tradeInvert: false }, value: 94 }),
          // An option rides inside the id; a roll the trade inverts carries no bound.
          row({
            tag: 'enchant',
            text: 'Allocates Cooked',
            tradeIds: ['enchant.stat_2954116742'],
            option: 56776,
            hidden: 'filters.hide_anointment',
          }),
          row({
            text: '#% reduced Duration of Curses on you per 10 Devotion',
            tradeIds: ['explicit.stat_4235333770'],
            roll: { min: null, max: 4, tradeInvert: true },
            hidden: null,
          }),
          // A stat text over two lines reads two consecutive lines of one mod.
          row({
            tag: 'variant',
            text: 'Carved to glorify # new faithful converted by High Templar Maxarius\nPassives in radius are Conquered by the Templars',
            tradeIds: ['explicit.pseudo_timeless_jewel_maxarius'],
            roll: { min: 4310, max: 4310, tradeInvert: false },
            hidden: null,
          }),
          // A pseudo total and a row no line reads map nothing.
          row({ tag: 'pseudo', text: '+# total to Intelligence', tradeIds: ['pseudo.x'] }),
          row({ tag: 'property', text: 'Attacks per Second: #', tradeIds: ['item.aps'] }),
        ],
      },
    }));
    const outcome = await readAgentItemFilters(
      { poe1 },
      ask({
        rarity: 'unique',
        name: 'Agent Unique',
        mods: {
          enchant: [
            ['Added Small Passive Skills grant: 12% increased Physical Damage'],
            ['Allocates Cooked'],
          ],
          explicit: [
            ['+94 to Intelligence'],
            ['4% reduced Duration of Curses on you per 10 Devotion'],
            [
              'Carved to glorify 4310 new faithful converted by High Templar Maxarius',
              'Passives in radius are Conquered by the Templars',
              'Historic',
            ],
            ['Veiled Prefix'],
          ],
        },
      }),
      SIGNAL,
    );
    const seed = [
      'Carved to glorify 4310 new faithful converted by High Templar Maxarius',
      'Passives in radius are Conquered by the Templars',
      'Historic',
    ];
    expect(outcome).toEqual({
      ok: true,
      answer: {
        ok: true,
        stats: [
          {
            lines: ['Added Small Passive Skills grant: 12% increased Physical Damage'],
            filters: [{ id: 'enchant.stat_3948993189|12', value: {} }],
            kind: 'enchant',
            tag: 'enchant',
          },
          {
            lines: ['+94 to Intelligence'],
            filters: [{ id: 'explicit.stat_328541901', value: {} }],
            roll: 94,
            kind: 'explicit',
            tag: 'explicit',
            hidden: 'filters.hide_const_roll',
          },
          {
            lines: ['Allocates Cooked'],
            filters: [{ id: 'enchant.stat_2954116742|56776', value: {} }],
            kind: 'enchant',
            tag: 'enchant',
            hidden: 'filters.hide_anointment',
          },
          {
            lines: ['4% reduced Duration of Curses on you per 10 Devotion'],
            filters: [{ id: 'explicit.stat_4235333770', value: {} }],
            roll: 4,
            kind: 'explicit',
            tag: 'explicit',
            hidden: 'unsearched',
          },
          {
            lines: seed,
            filters: [
              { id: 'explicit.pseudo_timeless_jewel_maxarius', value: { min: 4310, max: 4310 } },
            ],
            roll: 4310,
            kind: 'explicit',
            tag: 'variant',
            hidden: 'unsearched',
          },
        ],
        // A PoE1 veiled line no stat holds: its mod is unknown until revealed (APT's VEILED_PREFIX), the read unchanged.
        unmapped: [{ line: 'Veiled Prefix', kind: 'explicit', reason: 'unrevealed' }],
      },
    });
  });

  it('an unsent row whose tag is a kind of its sources keeps only those: the fractured line stays on its own stat', async () => {
    const poe2 = vi.fn<AgentItemSearch>(() => ({
      ok: true,
      value: {
        stats: [and('fractured.stat_3484657501', { min: 100 })],
        rows: [
          {
            tag: 'fractured',
            text: '# to Armour',
            tradeIds: ['fractured.stat_3484657501'],
            sourceNames: ['m0'],
          },
        ],
        preset: [
          {
            tag: 'explicit',
            text: '# to Armour',
            tradeIds: ['explicit.stat_3484657501'],
            sourceNames: ['m0', 'm1'],
            option: null,
            roll: { min: 170, max: null, tradeInvert: false },
            hidden: null,
            value: null,
          },
        ],
      },
    }));
    const outcome = await readAgentItemFilters(
      { poe2 },
      ask({
        game: 'poe2',
        baseType: 'Soldier Cuirass',
        mods: { fractured: [['+100 to Armour']], explicit: [['+70 to Armour']] },
      }),
      SIGNAL,
    );
    expect(outcome).toEqual({
      ok: true,
      answer: {
        ok: true,
        game: 'poe2',
        stats: [
          {
            lines: ['+100 to Armour'],
            filters: [{ id: 'fractured.stat_3484657501', value: { min: 100 } }],
            roll: 100,
            kind: 'fractured',
            tag: 'fractured',
          },
          {
            lines: ['+70 to Armour'],
            filters: [{ id: 'explicit.stat_3484657501', value: { min: 170 } }],
            roll: 170,
            kind: 'explicit',
            tag: 'explicit',
            hidden: 'unsearched',
          },
        ],
        unmapped: [],
      },
    });
  });

  it("an unsent row's # reads a number only: `#% to Cold Resistance` never claims a minion line it only ends like", async () => {
    const poe1 = vi.fn<AgentItemSearch>(() => ({
      ok: true,
      value: {
        stats: [],
        rows: [],
        preset: [
          {
            tag: 'explicit',
            text: '#% to Cold Resistance',
            tradeIds: ['explicit.stat_4220027924'],
            sourceNames: [null],
            option: null,
            roll: null,
            hidden: 'filters.hide_const_roll',
            value: 37,
          },
        ],
      },
    }));
    const outcome = await readAgentItemFilters(
      { poe1 },
      ask({
        rarity: 'unique',
        name: 'Agent Unique',
        mods: {
          explicit: [['+37% to Cold Resistance'], ['Minions have +20% to Cold Resistance']],
        },
      }),
      SIGNAL,
    );
    expect(outcome).toEqual({
      ok: true,
      answer: {
        ok: true,
        stats: [
          {
            lines: ['+37% to Cold Resistance'],
            filters: [{ id: 'explicit.stat_4220027924', value: {} }],
            roll: 37,
            kind: 'explicit',
            tag: 'explicit',
            hidden: 'filters.hide_const_roll',
          },
        ],
        unmapped: [
          {
            line: 'Minions have +20% to Cold Resistance',
            kind: 'explicit',
            reason: 'not-searched',
          },
        ],
      },
    });
  });

  it('a PoE2 granted skill is written in a section of its own with no header, as the game copies it; PoE1 keeps its kind', async () => {
    const poe2 = vi.fn<AgentItemSearch>(() => ({ ok: true, value: { stats: [], rows: [] } }));
    const mods = {
      implicit: [['Loads an additional bolt'], ['Grants Skill: Level 18 Cackling Companions']],
      explicit: [['18% increased Attack Speed']],
    };
    await readAgentItemFilters(
      { poe2, poe1: poe2 },
      ask({ game: 'poe2', baseType: 'Gemini Crossbow', mods }),
      SIGNAL,
    );
    expect(poe2).toHaveBeenLastCalledWith(
      [
        'Item Class: \nRarity: Rare\nAgent Item\nGemini Crossbow',
        '{ Implicit Modifier }\nLoads an additional bolt',
        'Grants Skill: Level 18 Cackling Companions',
        '{ Prefix Modifier "m2" (Tier: 1) }\n18% increased Attack Speed',
      ].join('\n--------\n'),
    );
    await readAgentItemFilters({ poe1: poe2 }, ask({ baseType: 'Gemini Crossbow', mods }), SIGNAL);
    expect(poe2).toHaveBeenLastCalledWith(
      [
        'Item Class: \nRarity: Rare\nAgent Item\nGemini Crossbow',
        '{ Implicit Modifier }\nLoads an additional bolt (implicit)\n{ Implicit Modifier }\nGrants Skill: Level 18 Cackling Companions (implicit)',
        '{ Prefix Modifier "m2" (Tier: 1) }\n18% increased Attack Speed',
      ].join('\n--------\n'),
    );
  });
});
