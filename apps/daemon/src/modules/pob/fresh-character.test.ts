// @layer module. S40 R31, AC64, AC65: which character is imported, when and how often, what an ended login leaves, and no name in the log.
import { fakeClock, flush } from '@exile-workbench/config/testing';
import { LeagueIdSchema } from '@exile-workbench/contracts';
import type { GameCharacter } from '@exile-workbench/contracts/pob';
import type { DoorsPort } from '@exile-workbench/pob';
import { describe, expect, it, vi } from 'vitest';
import { createFreshCharacter } from './fresh-character.ts';
import { NOW } from './pob.testkit.ts';
import type { WaystoneBuild } from './waystone-build.ts';

const HOUR = 3_600_000;
const LEAGUE = LeagueIdSchema.parse('Fate of the Vaal');
const STANDARD = LeagueIdSchema.parse('Standard');
const ENDED = "PoB2's GGG login ended: open Path of Building 2, Import tab, log in once";

type Answer = Awaited<ReturnType<DoorsPort['characters']>>;
type Row = Extract<Answer, { readonly ok: true }>['characters'][number];

type Refresh = Parameters<typeof createFreshCharacter>[0]['refresh'];

const row = (name: string, more: Partial<Row> = {}): Row => ({
  ...{ name, league: LEAGUE, class: 'Chronomancer', level: 71 },
  ...more,
});
const seen = (name: string, level: number, more: Partial<GameCharacter> = {}): GameCharacter => ({
  ...{ name, class: 'Chronomancer', level, lastSeenAtMs: NOW, build: null },
  ...more,
});
const heldBuild = (minutesAgo: number, more: Partial<WaystoneBuild['shown']> = {}) =>
  ({
    ...{ id: 'b1', character: 'l1', isAuto: false, isOfOlderPob: false },
    shown: {
      ...{ name: 'Chronomancer, Comet', level: 71 },
      importedAt: new Date(NOW - minutesAgo * 60_000).toISOString(),
      ...more,
    },
  }) as const satisfies WaystoneBuild;

const rig = (rows: readonly Row[] = [row('Mine')], log: readonly GameCharacter[] = []) => {
  const time = fakeClock();
  const state: { log: readonly GameCharacter[]; answer: Answer | null } = { log, answer: null };
  const listed: Answer = {
    ...{ ok: true, account: 'a', cached: false, ageMinutes: 0 },
    ...{ fetchedAt: new Date(NOW).toISOString(), characters: rows },
  };
  const characters = vi.fn<DoorsPort['characters']>(async () =>
    Promise.resolve(state.answer ?? listed),
  );
  const refresh = vi.fn<Refresh>(async () => Promise.resolve({ ok: true, value: null }));
  const info = vi.fn();
  const warn = vi.fn();
  const stop = new AbortController();
  const refreshOf = createFreshCharacter({
    ...{ characters, refresh, stopping: stop.signal, logger: { info, warn } },
    seen: () => state.log,
    league: () => LEAGUE,
    clock: {
      nowMs: () => NOW + time.clock.now(),
      monoMs: time.clock.now,
      setTimer: time.clock.setTimer,
    },
  });
  const names = (): readonly string[] => refresh.mock.calls.map(([name]) => name);
  return { refreshOf, characters, refresh, names, info, warn, stop, state, advance: time.advance };
};

describe('when the character is imported', () => {
  it('is at an ask once the held import is over an hour old, the ask answered at once', async () => {
    const t = rig();
    expect(t.refreshOf(heldBuild(60))).toBeNull();
    expect(t.characters).not.toHaveBeenCalled();

    expect(t.refreshOf(heldBuild(61))).toBe('running');
    expect(t.refreshOf(heldBuild(61))).toBe('running');
    await flush();
    expect(t.names()).toEqual(['Mine']);
    expect(t.refreshOf(heldBuild(0))).toBeNull();
    expect(t.info.mock.calls).toEqual([[{ outcome: 'imported' }, 'pob.character-refresh']]);
  });

  it('is with no character held too, and at most once an hour whatever comes of it', async () => {
    const t = rig([]);
    t.refreshOf(null);
    await flush();
    await t.advance(HOUR - 1);
    expect(t.refreshOf(null)).toBeNull();
    await t.advance(1);
    expect(t.refreshOf(null)).toBe('running');
    await flush();
    expect(t.characters).toHaveBeenCalledTimes(2);
    expect(t.names()).toEqual([]);
  });

  it('is within the hour when the log shows him at another level or class, never for a party member', async () => {
    const his = { code: 'x', mainSkill: null, loadedAtMs: NOW } as const;
    const party = rig([row('Mine')], [seen('Friend', 90)]);
    expect(party.refreshOf(heldBuild(5))).toBeNull();

    const level = rig([row('Mine')], [seen('Friend', 90), seen('Mine', 72, { build: his })]);
    expect(level.refreshOf(heldBuild(5))).toBe('running');
    const same = rig([row('Mine')], [seen('Mine', 71, { build: his })]);
    expect(same.refreshOf(heldBuild(5))).toBeNull();
    // Another class: what is held is not the character he plays, and is told so.
    expect(same.refreshOf(heldBuild(5, { name: 'Stormweaver, Spark' }))).toBe('another');
    await flush();
  });

  it("knows a name GGG listed for the user, and leaves the daemon's own import its hour, over a restart too", async () => {
    const t = rig([row('Mine')], [seen('Mine', 71)]);
    t.refreshOf(heldBuild(61));
    await flush();
    t.state.log = [seen('Mine', 72)];
    const auto = { ...heldBuild(0), isAuto: true } as const;
    expect(t.refreshOf(auto)).toBeNull();
    await t.advance(HOUR + 1);
    expect(t.refreshOf(auto)).toBe('running');

    const restarted = rig(
      [row('Mine')],
      [seen('Mine', 72, { build: { code: 'x', mainSkill: null, loadedAtMs: 1 } })],
    );
    expect(restarted.refreshOf({ ...heldBuild(30), isAuto: true })).toBeNull();
    expect(restarted.refreshOf(heldBuild(30))).toBe('running');
    await flush();
  });
});

describe('an import an older Path of Building made', () => {
  it("is made anew at once, the daemon's own within its hour too, and says so while no fresh one can be had", async () => {
    const t = rig();
    const older = { ...heldBuild(5), isAuto: true, isOfOlderPob: true } as const;
    expect(t.refreshOf(older)).toBe('running');
    await flush();
    expect(t.names()).toEqual(['Mine']);
    // The import came and this build is still the one that is measured on.
    expect(t.refreshOf(older)).toBe('older-pob');
    expect(t.refreshOf({ ...older, isOfOlderPob: false })).toBeNull();

    const ended = rig();
    ended.state.answer = { ok: false, code: 'daemon-refused', message: ENDED };
    ended.refreshOf(older);
    await flush();
    expect(ended.refreshOf(older)).toBe('login-ended');
  });
});

describe('which character is imported', () => {
  it.each([
    {
      name: 'the one GGG marks as played last',
      rows: [row('Alt'), row('Mine', { current: true })],
      log: [seen('Alt', 71)],
      expected: ['Mine'],
    },
    {
      name: 'the last one of the league the log shows, when the marked one is of another league',
      rows: [row('Old', { league: STANDARD, current: true }), row('Alt'), row('Mine')],
      log: [seen('Old', 95), seen('Friend', 90), seen('Mine', 71), seen('Alt', 40)],
      expected: ['Mine'],
    },
    {
      name: 'the only one of the league',
      rows: [row('Old', { league: STANDARD }), row('Mine')],
      log: [],
      expected: ['Mine'],
    },
    {
      name: 'none when nothing says which one',
      rows: [row('Alt'), row('Mine')],
      log: [seen('Friend', 90)],
      expected: [],
    },
  ])('is $name', async ({ rows, log, expected }) => {
    const t = rig(rows, log);
    t.refreshOf(null);
    await flush();
    expect(t.names()).toEqual(expected);
  });
});

describe('an import that fails', () => {
  it('keeps the held build and says that the login ended, looks again after five minutes, and forgets it once he logged in', async () => {
    const t = rig();
    t.state.answer = { ok: false, code: 'daemon-refused', message: ENDED };
    t.refreshOf(heldBuild(61));
    await flush();
    expect(t.refreshOf(heldBuild(61))).toBe('login-ended');
    expect(t.refreshOf(heldBuild(5))).toBeNull();
    await t.advance(299_000);
    expect(t.refreshOf(heldBuild(61))).toBe('login-ended');
    expect(t.characters).toHaveBeenCalledTimes(1);

    t.state.answer = null;
    await t.advance(1000);
    expect(t.refreshOf(heldBuild(61))).toBe('running');
    await flush();
    expect(t.names()).toEqual(['Mine']);
    expect(t.refreshOf(heldBuild(61))).toBeNull();
    expect(t.info.mock.calls.map(([fields]: unknown[]) => fields)).toEqual([
      { outcome: 'login-ended' },
      { outcome: 'imported' },
    ]);
  });

  it.each([
    [
      "PoB2's GGG login could not be read: open Path of Building 2, Import tab, log in once",
      'login-unread',
    ],
    ['PoB2 is open: press Import in it once, it renews the pass itself', 'press-import'],
  ])('says what he has to do in PoB2 while the build is old: %s', async (message, told) => {
    const t = rig();
    t.state.answer = { ok: false, code: 'daemon-refused', message };
    t.refreshOf(heldBuild(61));
    await flush();
    expect(t.refreshOf(heldBuild(61))).toBe(told);
    expect(t.refreshOf(heldBuild(5))).toBeNull();
    await t.advance(300_000);
    expect(t.refreshOf(heldBuild(61))).toBe('running');
    await flush();
  });

  it('tries again after a quarter of an hour when Path of Building gave no answer', async () => {
    const t = rig();
    t.refresh.mockResolvedValueOnce({ ok: false, error: { code: 'engine-timeout', message: 'x' } });
    t.refreshOf(heldBuild(61));
    await flush();
    await t.advance(899_999);
    expect(t.refreshOf(heldBuild(61))).toBeNull();
    await t.advance(1);
    expect(t.refreshOf(heldBuild(61))).toBe('running');
    await flush();
  });

  it('is no ended login for another refusal or a fault, waits its hour, and tells the log no name', async () => {
    const t = rig();
    t.refresh.mockResolvedValueOnce({
      ok: false,
      error: { code: 'daemon-refused', message: 'budget for Mine' },
    });
    t.refreshOf(heldBuild(61));
    await flush();
    expect(t.refreshOf(heldBuild(61))).toBeNull();
    await t.advance(HOUR);
    t.refresh.mockRejectedValueOnce(new TypeError('no answer for Mine\nnor for Mine'));
    expect(t.refreshOf(heldBuild(61))).toBe('running');
    await flush();
    expect(t.refreshOf(heldBuild(61))).toBeNull();

    expect(t.info.mock.calls).toEqual([[{ outcome: 'daemon-refused' }, 'pob.character-refresh']]);
    const warned = JSON.stringify(t.warn.mock.calls);
    expect(warned).toMatch(
      /^\[\[\{"reason":"TypeError","at":\[" {4}at .*\]\},"pob\.character-refresh-failed"\]\]$/u,
    );
    expect(warned).not.toContain('Mine');
  });

  it('ends after five minutes, so no ask is told for ever that one is on its way', async () => {
    const t = rig();
    t.characters.mockImplementationOnce(
      async (_ask, signal) =>
        new Promise((_, reject) => {
          signal.addEventListener('abort', () => {
            reject(new Error('gone'));
          });
        }),
    );
    t.refreshOf(heldBuild(61));
    await t.advance(299_999);
    await flush();
    expect(t.refreshOf(heldBuild(61))).toBe('running');
    await t.advance(1);
    await flush();
    expect(t.refreshOf(heldBuild(61))).toBeNull();
    expect(t.warn).toHaveBeenCalledTimes(1);
  });

  it('ends with the daemon, silently', async () => {
    const t = rig();
    t.refresh.mockImplementationOnce(
      async (_name, signal) =>
        new Promise((_, reject) => {
          signal.addEventListener('abort', () => {
            reject(new Error('stopped'));
          });
        }),
    );
    t.refreshOf(heldBuild(61));
    await flush();
    t.stop.abort();
    await flush();
    expect(t.warn).not.toHaveBeenCalled();
  });
});
