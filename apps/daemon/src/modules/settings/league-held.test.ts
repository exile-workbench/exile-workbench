// @layer unit. S48 R27, D-S48-14 / AC22: the held list with each league's dates as GGG sent them, over the recorded PoE1 list; no site.
import { readFixture } from '@exile-workbench/config/testing';
import {
  PoeLeaguesAnswerSchema,
  parseJson,
  type Game,
  type Result,
} from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { createLeagueWatch, datedOf, type ListRead } from './league-watch.ts';

const START_MS = 1_800_000_000_000;

/** PoE1's list on 28.08.2026, during Allflame (fixtures/PROVENANCE.md). */
const ALLFLAME = (() => {
  const parsed = parseJson(
    readFixture('apps/daemon/src/modules/settings/fixtures/poe1-leagues-2026-08-28.json'),
    PoeLeaguesAnswerSchema,
    'PoeLeaguesAnswer',
  );
  if (!parsed.ok) {
    throw new Error('the recorded PoE1 list does not parse');
  }
  return parsed.value;
})();
const POE2 = ['Standard', 'Hardcore'] as const;

const watchOver = (reads: Record<Game, Result<ListRead, string>>) =>
  createLeagueWatch({
    readList: async (game) => Promise.resolve(reads[game]),
    configured: (game) => (game === 'poe1' ? 'Allflame' : null),
    wallMs: () => START_MS,
    monoMs: () => 0,
    dismissed: { get: () => null, put: async () => Promise.resolve() },
  });

describe('S48 R27: the held league list with dates', () => {
  it('answers each PoE1 league with the dates GGG sent and null where it sent none; PoE2 has no dates; no list held reads null', async () => {
    const watch = watchOver({
      poe1: {
        ok: true,
        value: {
          ids: ALLFLAME.map((l) => l.id),
          leagues: datedOf(ALLFLAME),
          ageMs: 0,
          error: null,
        },
      },
      poe2: { ok: true, value: { ids: POE2, ageMs: 0, error: null } },
    });
    expect(watch.heldOf('poe1')).toEqual({
      configured: 'Allflame',
      listed: null,
      readAtMs: null,
      leagues: null,
    });

    await watch.refresh();
    const poe1 = watch.heldOf('poe1');
    const byName = new Map(poe1.leagues?.map((league) => [league.name, league]));

    expect([poe1.configured, poe1.listed, poe1.readAtMs]).toEqual(['Allflame', true, START_MS]);
    expect(poe1.leagues?.map((league) => league.name)).toEqual(ALLFLAME.map((l) => l.id));
    expect(byName.get('Standard')).toEqual({
      name: 'Standard',
      startAt: '2013-01-23T21:00:00Z',
      endAt: null,
    });
    expect(byName.get('Ruthless')).toEqual({ name: 'Ruthless', startAt: null, endAt: null });
    expect(byName.get('Exilecon 2026 PoE1 Qualifier #1')).toEqual({
      name: 'Exilecon 2026 PoE1 Qualifier #1',
      startAt: '2026-09-03T21:00:00Z',
      endAt: '2026-09-04T01:00:00Z',
    });
    expect(watch.heldOf('poe2')).toEqual({
      configured: '',
      listed: null,
      readAtMs: START_MS,
      leagues: POE2.map((name) => ({ name, startAt: null, endAt: null })),
    });
  });
});
