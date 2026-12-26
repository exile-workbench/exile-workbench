// @layer unit. S25 R8: the trade section's league per game, read once at start; a bad poe1League parses in the section and reads null with one warn line (D12).
import { parseLoose } from '@exile-workbench/store';
import { describe, expect, it } from 'vitest';
import { liveTradeReadsOf, TradeSettingsSchema, tradeReadsOf } from './trade.ts';

describe('trade reads per game', () => {
  it('poe1League Mercenaries and poe2League Rise of the Abyssal answer through leagueOf and poe2League, an absent member answers null, and a poe1League that fails LeagueIdSchema passes the section and reads null with one warn line', () => {
    const warned: string[] = [];
    const log = { warn: (_obj: object, msg: string) => warned.push(msg) };
    const both = tradeReadsOf(
      { poe1League: 'Mercenaries', poe2League: 'Rise of the Abyssal' },
      log,
    );
    const none = tradeReadsOf({}, log);
    const bad = { poe1League: 'a/b', poe2League: 'Rise of the Abyssal' };

    expect([both.leagueOf('poe1'), both.leagueOf('poe2'), both.poe2League()]).toEqual([
      'Mercenaries',
      'Rise of the Abyssal',
      'Rise of the Abyssal',
    ]);
    expect([none.leagueOf('poe1'), none.leagueOf('poe2'), none.poe2League()]).toEqual([
      null,
      null,
      null,
    ]);
    expect(warned).toEqual([]);
    expect(parseLoose('trade', TradeSettingsSchema, bad).ok).toBe(true);
    const degraded = tradeReadsOf(bad, log);
    expect([degraded.leagueOf('poe1'), degraded.leagueOf('poe2')]).toEqual([
      null,
      'Rise of the Abyssal',
    ]);
    expect(warned).toEqual(['trade.poe1-league-invalid']);
  });

  it('S25 R8a: liveTradeReadsOf reads the published section at each call, so a written league answers the next call, and the bad-poe1League line is logged once per published document', () => {
    const warned: string[] = [];
    const log = { warn: (_obj: object, msg: string) => warned.push(msg) };
    const doc: { trade: unknown } = { trade: { poe2League: 'Forbidden Rites', poe1League: 'a/b' } };
    const reads = liveTradeReadsOf(() => doc.trade, log);

    expect([reads.poe2League(), reads.leagueOf('poe1'), reads.leagueOf('poe1')]).toEqual([
      'Forbidden Rites',
      null,
      null,
    ]);
    expect(warned).toEqual(['trade.poe1-league-invalid']);
    doc.trade = { poe2League: 'Conquerors of Wraeclast', poe1League: 'Mercenaries' };
    expect([reads.poe2League(), reads.leagueOf('poe2'), reads.leagueOf('poe1')]).toEqual([
      'Conquerors of Wraeclast',
      'Conquerors of Wraeclast',
      'Mercenaries',
    ]);
    expect(warned).toEqual(['trade.poe1-league-invalid']);
  });
});
