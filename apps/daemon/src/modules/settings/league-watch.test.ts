// @layer unit. S16 R36, R37, R39 (amendment of 09.12.2026), AC38, AC42: the league watch over a recorded list, no site.
import { readFixture } from '@exile-workbench/config/testing';
import {
  PoeLeaguesAnswerSchema,
  Trade2LeaguesAnswerSchema,
  parseJson,
  type Game,
  type Result,
} from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { createEpochKeeper, metaEpochStore } from './league-epoch.ts';
import { createLeagueWatch, REREAD_GAP_MS, TRADE_OFF, type ListRead } from './league-watch.ts';

// The recorded PoE2 list (`apps/overlay/src/main/launcher/fixtures/leagues-r1.json`, pricer r1.json, 31.10.2026), ids only.
const R1 = [
  'Forbidden Rites',
  'HC Forbidden Rites',
  'Runes of Aldur',
  'HC Runes of Aldur',
  'Standard',
  'Hardcore',
] as const;
// Release day: GGG lists the new challenge league and its variant first (synthetic, built from R1).
const RELEASE = ['Conquerors of Wraeclast', 'HC Conquerors of Wraeclast', ...R1] as const;
const POE1 = ['Standard', 'Hardcore', 'Mercenaries', 'Hardcore Mercenaries'] as const;
const START_MS = 1_800_000_000_000;

type Reads = Record<Game, Result<ListRead, string>>;

const rig = (initial: { reads: Reads; poe2: string | null; poe1?: string | null }) => {
  const state = { ...initial, now: START_MS, mono: 0, dismissed: new Map<Game, string>() };
  const watch = createLeagueWatch({
    readList: async (game) => Promise.resolve(state.reads[game]),
    configured: (game) => (game === 'poe2' ? state.poe2 : (state.poe1 ?? null)),
    wallMs: () => state.now,
    monoMs: () => state.mono,
    dismissed: {
      get: (game) => state.dismissed.get(game) ?? null,
      put: async (game, league) => {
        state.dismissed.set(game, league);
        return Promise.resolve();
      },
    },
  });
  return { state, watch };
};

const listed = (ids: readonly string[], ageMs = 0): Result<ListRead, string> => ({
  ok: true,
  value: { ids, ageMs, error: null },
});
const failed = (error: string): Result<ListRead, string> => ({ ok: false, error });

/** The site's list on 09.12.2026, after Forbidden Rites ended (fixtures/PROVENANCE.md). */
const ENDED = (() => {
  const parsed = parseJson(
    readFixture('apps/daemon/src/modules/settings/fixtures/trade2-leagues-2026-12-09.json'),
    Trade2LeaguesAnswerSchema,
    'Trade2LeaguesAnswer',
  );
  if (!parsed.ok) {
    throw new Error('the recorded list does not parse');
  }
  return parsed.value.result.map((league) => league.id);
})();

/** PoE1's list on 28.08.2026, during Allflame (fixtures/PROVENANCE.md): SSF forms of Standard listed third and fourth. */
const ALLFLAME = (() => {
  const parsed = parseJson(
    readFixture('apps/daemon/src/modules/settings/fixtures/poe1-leagues-2026-08-28.json'),
    PoeLeaguesAnswerSchema,
    'PoeLeaguesAnswer',
  );
  if (!parsed.ok) {
    throw new Error('the recorded PoE1 list does not parse');
  }
  return parsed.value.map((league) => league.id);
})();

/** PoE2 1.0 (11.12.2026, fixtures/PROVENANCE.md, synthetic): the challenge league's forms, an Early Access league pair. */
const EA_RELEASE = (() => {
  const parsed = parseJson(
    readFixture('apps/daemon/src/modules/settings/fixtures/trade2-leagues-ea-release.json'),
    Trade2LeaguesAnswerSchema,
    'Trade2LeaguesAnswer',
  );
  if (!parsed.ok) {
    throw new Error('the Early Access release list does not parse');
  }
  return parsed.value.result.map((league) => league.id);
})();
const EARLY_ACCESS = EA_RELEASE.filter((id) => id.startsWith('Early Access'));

/** A watch whose PoE2 answer and monotonic clock the test sets, every read logged `<game> <mode>`. */
const switchRig = () => {
  const modes: string[] = [];
  const state = { poe2: listed(ENDED), mono: 0 };
  const watch = createLeagueWatch({
    readList: async (game, mode) => {
      modes.push(`${game} ${mode}`);
      return Promise.resolve(game === 'poe2' ? state.poe2 : listed(POE1));
    },
    configured: () => 'Standard',
    wallMs: () => START_MS,
    monoMs: () => state.mono,
    dismissed: { get: () => null, put: async () => Promise.resolve() },
  });
  return { modes, state, watch };
};

describe('league watch', () => {
  it('PoE2 1.0 with Standard or the Early Access league configured: listed, the challenge league offered, never the Early Access one', async () => {
    const { state, watch } = rig({
      reads: { poe2: listed(EA_RELEASE), poe1: listed(POE1) },
      poe2: 'Standard',
    });
    await watch.refresh();
    expect(watch.view('poe2')).toMatchObject({ listed: true, offered: 'Conquerors of Wraeclast' });
    expect(watch.awaitingChallenge()).toBe(false);
    state.poe2 = 'Early Access Standard';
    expect(watch.view('poe2')).toMatchObject({ listed: true, offered: 'Conquerors of Wraeclast' });
  });

  it('PoE2 1.0 before the challenge league is listed: an Early Access league is neither offered nor ends the 5-minute reads', async () => {
    const { state, watch } = rig({
      reads: { poe2: listed([...EARLY_ACCESS, ...ENDED]), poe1: listed(POE1) },
      poe2: 'Standard',
    });
    await watch.refresh();
    expect(watch.view('poe2')).toMatchObject({ listed: true, offered: null });
    expect(watch.awaitingChallenge()).toBe(true);

    state.reads = { poe2: listed(EA_RELEASE), poe1: listed(POE1) };
    await watch.refresh();
    expect(watch.view('poe2').offered).toBe('Conquerors of Wraeclast');
  });

  it('S16 A16: the league epoch moves to the read that changed the set of listed ids, is stored, and survives a restart', async () => {
    const values = new Map<string, string>();
    const writes = { fail: false };
    const meta = {
      get: (key: string) => ({ ok: true as const, value: values.get(key) ?? null }),
      putDurable: async (key: string, value: string) => {
        if (writes.fail) {
          return Promise.reject(new Error('disk full (test)'));
        }
        values.set(key, value);
        return Promise.resolve();
      },
    };
    const state = { now: START_MS, poe2: listed(ENDED) };
    const watchOf = () =>
      createLeagueWatch({
        readList: async (game) => Promise.resolve(game === 'poe2' ? state.poe2 : listed(POE1)),
        configured: () => 'Standard',
        wallMs: () => state.now,
        monoMs: () => 0,
        dismissed: { get: () => null, put: async () => Promise.resolve() },
        epochs: createEpochKeeper(metaEpochStore(meta), () => undefined, START_MS),
      });
    const watch = watchOf();
    expect([watch.epochMs('poe1'), watch.epochMs('poe2')]).toEqual([0, 0]);
    // Nothing stored and the pre-1.0 PoE2 set: both adopted at 0, the cache kept.
    await watch.refresh();
    expect([watch.epochMs('poe1'), watch.epochMs('poe2')]).toEqual([0, 0]);

    // 21:00: the release list, answered by the memo 60 s old; its write fails: logged, the read still good.
    state.now = START_MS + 600_000;
    state.poe2 = listed(EA_RELEASE, 60_000);
    writes.fail = true;
    expect(await watch.refresh()).toBe(true);
    expect(watch.epochMs('poe2')).toBe(START_MS + 540_000);
    writes.fail = false;
    await watch.refresh();
    expect(watch.epochMs('poe2')).toBe(START_MS + 540_000);

    // A restart whose reads fail answers by the stored epoch; a later read of the same set keeps it.
    state.poe2 = failed('GGG answered 503');
    const restarted = watchOf();
    await restarted.refresh();
    expect(restarted.epochMs('poe2')).toBe(START_MS + 540_000);
    state.poe2 = listed(EA_RELEASE);
    await restarted.refresh();
    expect(restarted.epochMs('poe2')).toBe(START_MS + 540_000);

    // PoE2's trade module off: no list is ever read and no price asked; cached runs answer by the stored epoch.
    state.poe2 = failed(TRADE_OFF);
    const tradeOff = watchOf();
    await tradeOff.refresh();
    expect(tradeOff.epochMs('poe2')).toBe(START_MS + 540_000);
  });

  // Review C1: Solo Self-Found was offered from this list, a league with no listings.
  it('the recorded PoE1 list of 28.08.2026 with Mercenaries configured offers Allflame, never an SSF form', async () => {
    const { watch } = rig({
      reads: { poe2: listed(R1), poe1: listed(ALLFLAME) },
      poe2: 'Forbidden Rites',
      poe1: 'Mercenaries',
    });
    await watch.refresh();
    expect(watch.view('poe1')).toMatchObject({ listed: false, offered: 'Allflame' });
  });
  it('the recorded 09.12.2026 list (Standard, Hardcore) with Forbidden Rites configured: no longer listed, nothing offered; on 11.12 the base league is offered, never Standard or a variant', async () => {
    const { state, watch } = rig({
      reads: { poe2: listed(ENDED), poe1: listed(POE1) },
      poe2: 'Forbidden Rites',
    });
    await watch.refresh();
    expect(watch.view('poe2')).toMatchObject({ list: 'known', listed: false, offered: null });

    state.reads = {
      poe2: listed([
        'HC Conquerors of Wraeclast',
        'SSF Conquerors of Wraeclast',
        'Conquerors of Wraeclast',
        ...ENDED,
      ]),
      poe1: listed(POE1),
    };
    await watch.refresh();
    expect(watch.view('poe2')).toMatchObject({ listed: false, offered: 'Conquerors of Wraeclast' });
  });

  it('with the recorded list and Forbidden Rites configured: listed, nothing offered', async () => {
    const { watch } = rig({
      reads: { poe2: listed(R1), poe1: listed(POE1) },
      poe2: 'Forbidden Rites',
      poe1: 'Mercenaries',
    });
    await watch.refresh();

    expect(watch.view('poe2')).toEqual({
      configured: 'Forbidden Rites',
      list: 'known',
      listed: true,
      offered: null,
      dismissed: false,
      readAtMs: START_MS,
      unknownSinceMs: null,
      error: null,
    });
    expect(watch.view('poe1')).toMatchObject({ listed: true, offered: null });
  });

  it('on release day the new league is offered; its HC variant configured offers nothing; Standard is offered the new one', async () => {
    const { state, watch } = rig({
      reads: { poe2: listed(RELEASE), poe1: listed(POE1) },
      poe2: 'Forbidden Rites',
    });
    await watch.refresh();
    expect(watch.view('poe2')).toMatchObject({ listed: true, offered: 'Conquerors of Wraeclast' });

    state.poe2 = 'HC Conquerors of Wraeclast';
    expect(watch.view('poe2')).toMatchObject({ listed: true, offered: null });
    state.poe2 = 'Standard';
    expect(watch.view('poe2')).toMatchObject({ listed: true, offered: 'Conquerors of Wraeclast' });
  });

  it('a configured league missing from the list reads listed false; no league configured reads listed null', async () => {
    const { state, watch } = rig({
      reads: {
        poe2: listed(RELEASE.filter((id) => !id.includes('Forbidden'))),
        poe1: listed(POE1),
      },
      poe2: 'Forbidden Rites',
    });
    await watch.refresh();
    expect(watch.view('poe2')).toMatchObject({ listed: false, offered: 'Conquerors of Wraeclast' });
    state.poe2 = null;
    expect(watch.view('poe2')).toMatchObject({ configured: '', listed: null });
  });

  it('every read failing: the list is unknown since the start, listed is null (never "no longer listed"), nothing is offered, and listOf is null', async () => {
    const { state, watch } = rig({
      reads: { poe2: failed('refused: budget'), poe1: failed('the trade module is off') },
      poe2: 'Forbidden Rites',
    });
    state.now = START_MS + 5000;
    await watch.refresh();

    expect(watch.view('poe2')).toEqual({
      configured: 'Forbidden Rites',
      list: 'unknown',
      listed: null,
      offered: null,
      dismissed: false,
      readAtMs: null,
      unknownSinceMs: START_MS,
      error: 'refused: budget',
    });
    expect(watch.listOf('poe2')).toBeNull();
  });

  it('a failed refresh after a good read keeps the held list, its age and the failure', async () => {
    const { state, watch } = rig({
      reads: { poe2: listed(R1), poe1: listed(POE1) },
      poe2: 'Forbidden Rites',
    });
    await watch.refresh();
    state.now = START_MS + 3_600_000;
    state.reads = { poe2: failed('transport: network'), poe1: listed(POE1) };
    await watch.refresh();

    expect(watch.view('poe2')).toMatchObject({
      list: 'known',
      listed: true,
      readAtMs: START_MS,
      error: 'transport: network',
    });
    expect(watch.listOf('poe2')).toEqual(R1);
  });

  it('a memo answer served old reads its own age', async () => {
    const { watch } = rig({
      reads: { poe2: listed(R1, 60_000), poe1: listed(POE1) },
      poe2: 'Forbidden Rites',
    });
    await watch.refresh();
    expect(watch.view('poe2').readAtMs).toBe(START_MS - 60_000);
  });

  it('R39: only the offered league is dismissed; a third league offered later reads not dismissed', async () => {
    const { state, watch } = rig({
      reads: { poe2: listed(RELEASE), poe1: listed(POE1) },
      poe2: 'Forbidden Rites',
    });
    await watch.refresh();

    expect(await watch.dismiss('poe2', 'Runes of Aldur')).toBe(false);
    expect(await watch.dismiss('poe2', 'Conquerors of Wraeclast')).toBe(true);
    expect(watch.view('poe2')).toMatchObject({
      offered: 'Conquerors of Wraeclast',
      dismissed: true,
    });

    state.reads = { poe2: listed(['Third League', ...RELEASE]), poe1: listed(POE1) };
    await watch.refresh();
    expect(watch.view('poe2')).toMatchObject({ offered: 'Third League', dismissed: false });
  });
  it('R38 (amendment of 10.12.2026): reread reads one game in switch mode, holds the new list and answers null; a failed one keeps the list and answers its reason', async () => {
    const { modes, state, watch } = switchRig();
    await watch.refresh();
    state.mono = 60_000;
    state.poe2 = listed(RELEASE);
    expect(await watch.reread('poe2')).toBeNull();
    expect(watch.listOf('poe2')).toEqual(RELEASE);

    state.mono += REREAD_GAP_MS;
    state.poe2 = { ok: true, value: { ids: RELEASE, ageMs: 60_000, error: 'GGG answered 503' } };
    expect(await watch.reread('poe2')).toBe('GGG answered 503');
    state.mono += REREAD_GAP_MS;
    state.poe2 = failed('refused: budget');
    expect(await watch.reread('poe2')).toBe('refused: budget');
    expect(watch.listOf('poe2')).toEqual(RELEASE);
    expect(watch.view('poe2').error).toBe('refused: budget');
    expect(modes).toEqual([
      'poe1 watch',
      'poe2 watch',
      'poe2 switch',
      'poe2 switch',
      'poe2 switch',
    ]);
  });
  it('review W2: 10 refused clicks in 10 s make one forced read, a click 31 s after it makes a second; inside the 30 s the held state answers', async () => {
    const { modes, state, watch } = switchRig();
    await watch.refresh();
    state.mono = 60_000;
    const answers: (string | null)[] = [];
    for (let click = 0; click < 10; click += 1) {
      answers.push(await watch.reread('poe2'));
      state.mono += 1_000;
    }
    state.mono = 60_000 + 31_000;
    await watch.reread('poe2');

    expect(answers).toEqual(Array.from({ length: 10 }, () => null));
    expect(modes.filter((m) => m === 'poe2 switch')).toHaveLength(2);
  });

  it('review W2: a watch read under 30 s old serves the click with no forced read; concurrent rereads share one read', async () => {
    const { modes, state, watch } = switchRig();
    await watch.refresh();
    state.mono = 29_999;
    expect(await watch.reread('poe2')).toBeNull();
    expect(modes.filter((m) => m === 'poe2 switch')).toHaveLength(0);

    state.mono = 60_000;
    const all = await Promise.all([
      watch.reread('poe2'),
      watch.reread('poe2'),
      watch.reread('poe2'),
    ]);
    expect(all).toEqual([null, null, null]);
    expect(modes.filter((m) => m === 'poe2 switch')).toHaveLength(1);
  });

  it('review W2: inside the 30 s after a failed forced read the click answers the same failure with no read', async () => {
    const { modes, state, watch } = switchRig();
    await watch.refresh();
    state.mono = 60_000;
    state.poe2 = failed('GGG answered 503');
    expect(await watch.reread('poe2')).toBe('GGG answered 503');
    state.mono = 70_000;
    expect(await watch.reread('poe2')).toBe('GGG answered 503');
    expect(modes.filter((m) => m === 'poe2 switch')).toHaveLength(1);
  });

  it('review W3: awaitingChallenge is true while a game that asks the site holds no challenge league or no list, false once each holds one', async () => {
    const { state, watch } = rig({
      reads: { poe2: listed(ENDED), poe1: listed(ALLFLAME) },
      poe2: 'Standard',
    });
    await watch.refresh();
    expect(watch.awaitingChallenge()).toBe(true);
    state.reads = { poe2: listed(RELEASE), poe1: listed(ALLFLAME) };
    await watch.refresh();
    expect(watch.awaitingChallenge()).toBe(false);
    state.reads = { poe2: listed(RELEASE), poe1: failed(TRADE_OFF) };
    const off = rig({ reads: state.reads, poe2: 'Standard' });
    await off.watch.refresh();
    expect(off.watch.awaitingChallenge()).toBe(false);
    const unknown = rig({
      reads: { poe2: failed('GGG answered 503'), poe1: listed(ALLFLAME) },
      poe2: 'Standard',
    });
    await unknown.watch.refresh();
    expect(unknown.watch.awaitingChallenge()).toBe(true);
  });
  // Review N3: the schedule reads an hour later after a failed read; a module that is off asked nothing.
  it('refresh answers false when a read failed or served a held list beside a failed refresh, true for good reads or the trade module off', async () => {
    const { state, watch } = rig({
      reads: { poe2: listed(R1), poe1: failed(TRADE_OFF) },
      poe2: 'Forbidden Rites',
    });
    expect(await watch.refresh()).toBe(true);
    state.reads = { poe2: failed('GGG answered 503'), poe1: failed(TRADE_OFF) };
    expect(await watch.refresh()).toBe(false);
    state.reads = {
      poe2: { ok: true, value: { ids: R1, ageMs: 4_000_000, error: 'GGG answered 503' } },
      poe1: listed(POE1),
    };
    expect(await watch.refresh()).toBe(false);
  });
});
