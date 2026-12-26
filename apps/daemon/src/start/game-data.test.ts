// @layer module. S23 R7, AC29: an APT bundle that throws at load leaves gameDataOf('poe1') Err with one
// game-data.poe1-init-failed line naming the cause, and gameDataOf('poe2') Ok. S7 R9: the line EE2 writes at each start of our own stub is no news.
import type { Result } from '@exile-workbench/contracts';
import type { GameData } from '@exile-workbench/game-data';
import { describe, expect, it } from 'vitest';
import { gameDataLog, gameDataOfFrom, loadPoe1GameData } from './game-data.ts';

/** The PoE2 GameData beside it, Ok. */
const poe2Of = (): Result<GameData, string> => ({
  ok: true,
  value: {
    buildInput: () => ({ ok: false, error: { reason: 'not-ported', error: 'unused' } }),
    buildListingInput: () => ({ ok: false, error: { reason: 'not-ported', error: 'unused' } }),
    tradeTagToRefName: () => new Map(),
    tierTable: () => null,
    pseudoTables: () => null,
  },
});

describe('the lines EE2 writes at start', () => {
  it('its word on the trade data we stub out on purpose is a debug line, any other an info one', () => {
    const lines: string[] = [];
    const log = gameDataLog({
      debug: (_fields, line) => lines.push(`debug ${line}`),
      info: (_fields, line) => lines.push(`info ${line}`),
    });
    // What useTradeData's stub (packages/game-data/build/stubs/trade-data.ts) makes EE2 say.
    log('Failed to load trade data: stubbed: no trade data offline');
    log('Failed to load trade data: HTTP 500');
    expect(lines).toEqual([
      'debug Failed to load trade data: stubbed: no trade data offline',
      'info Failed to load trade data: HTTP 500',
    ]);
  });
});

describe('PoE1 game data at start', () => {
  it('a bundle planted to throw leaves gameDataOf poe1 Err with one game-data.poe1-init-failed line and gameDataOf poe2 Ok', async () => {
    // A module that throws as it loads: the planted bundle, no file needed.
    const planted = new URL('data:text/javascript,throw new Error("planted at init")');
    const errors: { readonly fields: object; readonly line: string }[] = [];
    const poe1 = await loadPoe1GameData(
      { dir: '.', bundleUrl: new URL('file:///unused/ee2-core.mjs'), aptBundleUrl: planted },
      {
        debug: () => undefined,
        info: () => undefined,
        error: (fields, line) => {
          errors.push({ fields, line });
        },
      },
    );
    const of = gameDataOfFrom({ poe1, poe2: poe2Of() });

    expect({ poe1: of('poe1'), poe2: of('poe2').ok, errors }).toEqual({
      poe1: {
        ok: false,
        error: 'apt core: the APT bundle did not load: planted at init',
      },
      poe2: true,
      errors: [
        {
          fields: {
            part: 'game-data',
            error: 'apt core: the APT bundle did not load: planted at init',
          },
          line: 'game-data.poe1-init-failed',
        },
      ],
    });
  });
});
