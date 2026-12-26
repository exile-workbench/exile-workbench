// @layer unit. S34 R24, AC24 (the door's part): the mods become ONE advanced copy read by the price pipeline's search
// builder (a fake here; the real one and its parity are the route module test's); a stat's mods come back by name or
// by text; lines the pipeline names unmapped are dropped and the rest read again; a PoE2 call never reads PoE1's builder.
import { describe, expect, it, vi } from 'vitest';
import type { AgentItemFiltersRequest } from '@exile-workbench/contracts';
import { toAgentAnswer, type AgentAnswer, type AgentDoorOutcome } from '../refusal.ts';
import { readAgentItemFilters, type AgentItemSearch } from './index.ts';

const SIGNAL = new AbortController().signal;

type Read = ReturnType<AgentItemSearch>;

const and = (id: string, value: object) => ({
  type: 'and',
  filters: [{ id, value, disabled: false }],
});

/** The pipeline's answer for the amulet ask below: a named spirit stat over two ids, an implicit and an enchant by text. */
const amulet = (): Read => ({
  ok: true,
  value: {
    stats: [
      and('enchant.stat_2954116742|56776', {}),
      and('implicit.stat_3917489142', { min: 18 }),
      {
        type: 'count',
        value: { min: 1 },
        disabled: false,
        filters: [
          { id: 'explicit.stat_2704225257', value: { min: 30 }, disabled: false },
          { id: 'explicit.stat_3981240776', value: { min: 30 }, disabled: false },
        ],
      },
    ],
    rows: [
      {
        tag: 'enchant',
        text: 'Allocates #',
        tradeIds: ['enchant.stat_2954116742'],
        sourceNames: [null],
      },
      {
        tag: 'implicit',
        text: '#% increased Rarity of Items found',
        tradeIds: ['implicit.stat_3917489142'],
        sourceNames: [null],
      },
      {
        tag: 'explicit',
        text: '# to Spirit',
        tradeIds: ['explicit.stat_2704225257', 'explicit.stat_3981240776'],
        sourceNames: ['m4'],
      },
    ],
  },
});

const ask = (over: Partial<AgentItemFiltersRequest> = {}): AgentItemFiltersRequest => ({
  rarity: 'rare',
  baseType: 'Gold Amulet',
  mods: {},
  purpose: 'price_build',
  ...over,
});

const refusalOf = <A>(outcome: AgentDoorOutcome<A>): AgentAnswer | null =>
  outcome.ok ? null : toAgentAnswer(outcome.failure);

describe('agent item filters', () => {
  it('PoE2: one advanced copy of every mod, each stat back on its mods by name or text, a mod no stat came from unmapped', async () => {
    const poe2 = vi.fn<AgentItemSearch>(amulet);
    const poe1 = vi.fn<AgentItemSearch>(amulet);
    const outcome = await readAgentItemFilters(
      { poe2, poe1 },
      ask({
        game: 'poe2',
        mods: {
          explicit: [['+30 to Spirit'], ['Grants a Wish']],
          implicit: [['18% increased Rarity of Items found'], ['Allocates Cooked']],
          enchant: [['Allocates Cooked']],
          fractured: [['+37% to Cold Resistance']],
        },
      }),
      SIGNAL,
    );
    expect(poe2.mock.calls).toEqual([
      [
        [
          'Item Class: \nRarity: Rare\nAgent Item\nGold Amulet',
          'Allocates Cooked (enchant)',
          '{ Implicit Modifier }\n18% increased Rarity of Items found\n{ Implicit Modifier }\nAllocates Cooked',
          [
            '{ Fractured Prefix Modifier "m3" (Tier: 1) }',
            '+37% to Cold Resistance',
            '{ Prefix Modifier "m4" (Tier: 1) }',
            '+30 to Spirit',
            '{ Prefix Modifier "m5" (Tier: 1) }',
            'Grants a Wish',
          ].join('\n'),
          'Fractured Item',
        ].join('\n--------\n'),
      ],
    ]);
    expect(outcome).toEqual({
      ok: true,
      answer: {
        ok: true,
        game: 'poe2',
        stats: [
          {
            lines: ['Allocates Cooked'],
            filters: [{ id: 'enchant.stat_2954116742|56776', value: {} }],
            kind: 'enchant',
            tag: 'enchant',
          },
          {
            lines: ['18% increased Rarity of Items found'],
            filters: [{ id: 'implicit.stat_3917489142', value: { min: 18 } }],
            roll: 18,
            kind: 'implicit',
            tag: 'implicit',
          },
          {
            lines: ['+30 to Spirit'],
            filters: [
              { id: 'explicit.stat_2704225257', value: { min: 30 } },
              { id: 'explicit.stat_3981240776', value: { min: 30 } },
            ],
            roll: 30,
            kind: 'explicit',
            tag: 'explicit',
          },
        ],
        unmapped: [
          // An implicit of the enchant stat's text is no source of it: the stat's tag names its kind. The item read,
          // and no stat the answer carries holds these lines: `not-searched`.
          { line: 'Allocates Cooked', kind: 'implicit', reason: 'not-searched' },
          { line: '+37% to Cold Resistance', kind: 'fractured', reason: 'not-searched' },
          { line: 'Grants a Wish', kind: 'explicit', reason: 'not-searched' },
        ],
      },
    });
    expect(poe1).not.toHaveBeenCalled();
  });

  it('PoE1: lines the pipeline names unmapped are dropped and the rest read again; every line unknown answers 200 with empty stats', async () => {
    const poe2 = vi.fn<AgentItemSearch>(amulet);
    const poe1 = vi.fn<AgentItemSearch>((text) =>
      text.includes('nonsense one')
        ? {
            ok: false,
            error: {
              reason: 'unmapped-lines',
              error: 'unmapped lines: explicit line: nonsense one',
            },
          }
        : {
            ok: false,
            error: { reason: 'no-trade-id', error: 'no trade2 id for: # to Odd; nonsense two' },
          },
    );
    const outcome = await readAgentItemFilters(
      { poe1, poe2 },
      ask({ mods: { explicit: [['nonsense one'], ['nonsense two'], ['+3 to Odd']] } }),
      SIGNAL,
    );
    expect(outcome).toEqual({
      ok: true,
      answer: {
        ok: true,
        stats: [],
        // A line the pipeline names in a refusal carries the refusal's own code as its reason.
        unmapped: [
          { line: 'nonsense one', kind: 'explicit', reason: 'unmapped-lines' },
          { line: 'nonsense two', kind: 'explicit', reason: 'no-trade-id' },
          { line: '+3 to Odd', kind: 'explicit', reason: 'no-trade-id' },
        ],
      },
    });
    expect(poe1).toHaveBeenCalledTimes(2);
    expect(poe2).not.toHaveBeenCalled();
  });

  it('PoE1 writes its own copy: an implicit line ends (implicit), a crafted mod has the Master Crafted header and no ending', async () => {
    const poe1 = vi.fn<AgentItemSearch>(() => ({ ok: true, value: { stats: [], rows: [] } }));
    await readAgentItemFilters(
      { poe1 },
      ask({
        baseType: 'Two-Toned Boots',
        mods: {
          implicit: [['+12% to Fire and Cold Resistances']],
          crafted: [['+25 to maximum Life']],
        },
      }),
      SIGNAL,
    );
    expect(poe1).toHaveBeenCalledWith(
      [
        'Item Class: \nRarity: Rare\nAgent Item\nTwo-Toned Boots',
        '{ Implicit Modifier }\n+12% to Fire and Cold Resistances (implicit)',
        '{ Master Crafted Prefix Modifier "m1" (Tier: 1) }\n+25 to maximum Life',
      ].join('\n--------\n'),
    );
  });

  it('PoE2: an unrevealed desecrated mod is unmapped and never written, so the pipeline reads the rest instead of refusing the veiled item', async () => {
    const poe2 = vi.fn<AgentItemSearch>((text) =>
      text.includes('Desecrated Prefix')
        ? { ok: false, error: { reason: 'not-ported', error: 'item kind not ported: Veiled Ring' } }
        : {
            ok: true,
            value: {
              stats: [and('explicit.stat_3299347043', { min: 40 })],
              rows: [
                {
                  tag: 'explicit',
                  text: '# to maximum Life',
                  tradeIds: ['explicit.stat_3299347043'],
                  sourceNames: ['m0'],
                },
              ],
            },
          },
    );
    const outcome = await readAgentItemFilters(
      { poe2 },
      ask({
        game: 'poe2',
        baseType: 'Gold Ring',
        mods: {
          explicit: [['+40 to maximum Life'], ['Desecrated Prefix'], ['Desecrated Suffix']],
        },
      }),
      SIGNAL,
    );
    expect(poe2).toHaveBeenCalledTimes(1);
    expect(poe2).toHaveBeenCalledWith(
      'Item Class: \nRarity: Rare\nAgent Item\nGold Ring\n--------\n{ Prefix Modifier "m0" (Tier: 1) }\n+40 to maximum Life',
    );
    expect(outcome).toEqual({
      ok: true,
      answer: {
        ok: true,
        game: 'poe2',
        stats: [
          {
            lines: ['+40 to maximum Life'],
            filters: [{ id: 'explicit.stat_3299347043', value: { min: 40 } }],
            roll: 40,
            kind: 'explicit',
            tag: 'explicit',
          },
        ],
        unmapped: [
          { line: 'Desecrated Prefix', kind: 'explicit', reason: 'unrevealed' },
          { line: 'Desecrated Suffix', kind: 'explicit', reason: 'unrevealed' },
        ],
      },
    });
  });

  it('AC24: lines still unread when the read bound ends are unmapped as read-limit, never as lines the pipeline holds no stat for', async () => {
    // Each read refuses naming exactly one line, so four reads drop four lines and the fifth is never read.
    const poe1 = vi.fn<AgentItemSearch>((text) => {
      const line = ['l0', 'l1', 'l2', 'l3', 'l4'].find((l) => text.split('\n').includes(l)) ?? '';
      return {
        ok: false,
        error: { reason: 'unmapped-lines', error: `unmapped lines: explicit line: ${line}` },
      };
    });
    const outcome = await readAgentItemFilters(
      { poe1 },
      ask({ mods: { explicit: [['l0'], ['l1'], ['l2'], ['l3'], ['l4']] } }),
      SIGNAL,
    );
    expect(poe1).toHaveBeenCalledTimes(4);
    expect(outcome).toEqual({
      ok: true,
      answer: {
        ok: true,
        stats: [],
        unmapped: [
          { line: 'l0', kind: 'explicit', reason: 'unmapped-lines' },
          { line: 'l1', kind: 'explicit', reason: 'unmapped-lines' },
          { line: 'l2', kind: 'explicit', reason: 'unmapped-lines' },
          { line: 'l3', kind: 'explicit', reason: 'unmapped-lines' },
          { line: 'l4', kind: 'explicit', reason: 'read-limit' },
        ],
      },
    });
  });

  it("a refusal naming no line of the ask answers 400 with the pipeline's text; a unique writes unique modifiers; no builder is not served", async () => {
    const refused = await readAgentItemFilters(
      {
        poe2: () => ({
          ok: false,
          error: { reason: 'line-not-read', error: 'line not read: Golden Amulet' },
        }),
      },
      ask({ game: 'poe2', baseType: 'Golden Amulet', mods: { explicit: [['+30 to Spirit']] } }),
      SIGNAL,
    );
    expect(refusalOf(refused)).toEqual({
      status: 400,
      headers: {},
      body: {
        ok: false,
        error: 'bad agent item: the item does not read: line not read: Golden Amulet',
      },
    });
    const poe2 = vi.fn<AgentItemSearch>(() => ({ ok: true, value: { stats: [], rows: [] } }));
    await readAgentItemFilters(
      { poe2 },
      ask({
        game: 'poe2',
        rarity: 'unique',
        name: 'Ingenuity',
        baseType: 'Utility Belt',
        mods: { explicit: [['+1 to x']] },
      }),
      SIGNAL,
    );
    expect(poe2).toHaveBeenCalledWith(
      'Item Class: \nRarity: Unique\nIngenuity\nUtility Belt\n--------\n{ Unique Modifier }\n+1 to x',
    );
    const off = await readAgentItemFilters({ poe2 }, ask(), SIGNAL);
    expect(refusalOf(off)?.body.error).toBe(
      '/v1/agent/item/filters is not served: game-data is off',
    );
  });
});
