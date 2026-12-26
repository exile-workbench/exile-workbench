// @layer module. S40 R29 / AC58-AC60: POST /pob/waystone over a played measurement: the build it picks, every state it answers, one measurement at a time with the newest ask first, and the guards.
import { readFixture } from '@exile-workbench/config/testing';
import { parseJson } from '@exile-workbench/contracts';
import { WaystoneDangerSchema, type WaystoneDanger } from '@exile-workbench/contracts/pob';

import { afterEach, describe, expect, it, vi } from 'vitest';
import { NOW, pobRigs, type PobRig } from './pob.testkit.ts';
import { build, buildsOf, HOUR, IMPORT, type Held, PIN } from './waystone.testkit.ts';
import { createWaystoneAsk, type MeasureWaystone, type WaystoneBench } from './waystone.ts';

const copied = (name: string): string =>
  readFixture(`packages/game-data/test/fixtures/poe2/tfx/${name}.txt`);

const CODE = { kind: 'code' } as const;
type Change = Extract<Held['source'], { kind: 'change' }>['changes'][number];
const BOSS = { kind: 'config', option: 'enemyIsBoss', value: 'Pinnacle' } as const;
const CUSTOM = { kind: 'custom-mods', act: 'set', title: 'x', text: 'y', on: 'on' } as const;
const PART = { kind: 'skill-choices', group: 1, skill: 1, part: 'Comet' } as const;
const changeOf = (parent: string, ...changes: readonly [Change, ...Change[]]): Held['source'] => ({
  kind: 'change',
  parent,
  changes,
});
const MEASURED = {
  modifiers: [
    {
      kind: 'measured',
      line: '27(26-30)% increased Monster Damage',
      ...{ hitsLostPct: 23.4, damageLostPct: 0, recoveryLostPct: 0 },
    },
    { kind: 'not-measured', line: 'Monsters fire 2 additional Projectiles' },
  ],
  whole: { hitsLostPct: 23.4, damageLostPct: 0, unmeasured: 1 },
} as const;

const played = () =>
  vi.fn<MeasureWaystone>(async () => Promise.resolve({ ok: true, value: MEASURED }));

const ask = async (rig: PobRig, itemText: string, headers: object = {}) => {
  const payload = JSON.stringify({ itemText });
  const answer = await rig.call('POST', '/pob/waystone', { payload, headers });
  return { status: answer.statusCode, text: answer.body };
};

const dangerOf = async (rig: PobRig, itemText: string): Promise<WaystoneDanger> => {
  const { text } = await ask(rig, itemText);
  const parsed = parseJson(text, WaystoneDangerSchema, 'WaystoneDanger');
  if (!parsed.ok) {
    throw new Error(`no waystone answer: ${text}`);
  }
  return parsed.value;
};

const untilAborted = async (signal: AbortSignal): Promise<void> =>
  new Promise((resolve) => {
    signal.addEventListener('abort', () => {
      resolve();
    });
  });

describe('POST /pob/waystone', () => {
  const { start, stopAll } = pobRigs();
  afterEach(stopAll);
  const rigOf = async (parts: Partial<WaystoneBench> = {}) => {
    const measure = played();
    const waystone = { builds: buildsOf(build('b1', IMPORT, 1)), measure, pin: PIN, ...parts };
    return { rig: await start({ waystone }), measure };
  };

  it('answers the measured lines, the whole map and the build they are of', async () => {
    const { rig, measure } = await rigOf();

    expect(await dangerOf(rig, copied('waystone-magic'))).toEqual({
      status: 'ok',
      build: {
        ...{ name: 'Oracle, Comet', level: 92 },
        importedAt: new Date(NOW - HOUR).toISOString(),
        penaltyEstimate: -60,
      },
      ...MEASURED,
    });
    expect(measure.mock.calls.map(([asked]) => asked)).toEqual([
      {
        buildId: 'b1',
        lines: ['27(26-30)% increased Monster Damage', 'Monsters fire 2 additional Projectiles'],
      },
    ]);
  });

  it('says that the resistance penalty is an estimate until he set it himself', async () => {
    const own = { kind: 'config', option: 'resistancePenalty', value: -60 } as const;
    const { rig } = await rigOf({
      builds: buildsOf(build('mine', changeOf('new', own), 1), build('new', IMPORT, 2)),
    });
    const danger = await dangerOf(rig, copied('waystone-magic'));
    expect(danger.status === 'ok' ? danger.build : danger).not.toHaveProperty('penaltyEstimate');
  });

  it.each([
    {
      name: 'the newest import over an older one and over a newer build of another source',
      held: [
        build('code', CODE, 1),
        { ...build('poe1', IMPORT, 1), game: 'poe1' as const },
        build('new', IMPORT, 2),
        build('old', IMPORT, 9),
      ],
      expected: { id: 'new', hours: 2 },
    },
    {
      name: 'the newest choice of skill, part or config on the newest import, with the time of the import',
      held: [
        build('of-old', changeOf('old', BOSS), 1),
        {
          ...build('second', changeOf('first', PART, BOSS), 2),
          label: 'level 92 Oracle, Comet, x',
        },
        build('first', changeOf('new', { kind: 'main-skill', group: 1, skill: 1 }), 3),
        build('new', IMPORT, 4),
        build('old', IMPORT, 9),
      ],
      expected: { id: 'second', hours: 4 },
    },
    {
      name: 'the import itself when only what-ifs were made of it, or choices on top of one',
      held: [
        build('on-what-if', changeOf('ring', BOSS), 1),
        build('ring', changeOf('new', { kind: 'empty', slot: 'Ring 1' }), 2),
        build('mixed', changeOf('new', BOSS, { kind: 'flask', slot: 'Flask 1', on: 'on' }), 2),
        build('gem-off', changeOf('new', { ...PART, on: 'off' }), 2),
        build('lines', changeOf('new', CUSTOM), 3),
        build('new', IMPORT, 4),
      ],
      expected: { id: 'new', hours: 4 },
    },
    {
      name: 'the own character under a newer one somebody gave as JSON',
      held: [
        build('of-json', changeOf('json', BOSS), 1),
        build('json', { kind: 'import', given: 'json' }, 2),
        build('own', IMPORT, 30),
      ],
      expected: { id: 'own', hours: 30 },
    },
    {
      name: "the daemon's own import with the state it carried over, over an older one of his",
      held: [
        { ...build('carried', changeOf('auto', BOSS), 1), auto: true as const },
        { ...build('auto', IMPORT, 1), auto: true as const },
        build('his', changeOf('mine', BOSS), 2),
        build('mine', IMPORT, 3),
      ],
      expected: { id: 'carried', hours: 1 },
    },
    {
      name: "the daemon's own import under a what-if modifier, whoever made it",
      held: [
        { ...build('carried', changeOf('auto', BOSS, CUSTOM), 1), auto: true as const },
        { ...build('auto', IMPORT, 1), auto: true as const },
      ],
      expected: { id: 'auto', hours: 1 },
    },
    {
      name: "a newer import of his over the daemon's own",
      held: [build('mine', IMPORT, 1), { ...build('auto', IMPORT, 2), auto: true as const }],
      expected: { id: 'mine', hours: 1 },
    },
    {
      name: "his choice of the main skill on the daemon's own import",
      held: [
        build('his', changeOf('carried', { kind: 'main-skill', group: 1, skill: 1 }), 1),
        { ...build('carried', changeOf('auto', BOSS), 2), auto: true as const },
        { ...build('auto', IMPORT, 2), auto: true as const },
      ],
      expected: { id: 'his', hours: 2 },
    },
  ])('measures on $name', async ({ held, expected }) => {
    const { rig, measure } = await rigOf({ builds: buildsOf(...held) });

    expect(await dangerOf(rig, copied('waystone-magic'))).toMatchObject({
      build: {
        name: 'Oracle, Comet',
        importedAt: new Date(NOW - expected.hours * HOUR).toISOString(),
      },
    });
    expect(measure.mock.calls.map(([{ buildId }]) => buildId)).toEqual([expected.id]);
  });

  it('answers an unidentified one, no imported character and a map with no modifier without a measurement', async () => {
    const { rig, measure } = await rigOf();
    const none = await rigOf({
      builds: buildsOf(build('x', changeOf('gone', BOSS), 1), build('code', CODE, 1)),
    });

    expect(await dangerOf(rig, copied('waystone-rare-unidentified'))).toEqual({
      status: 'unidentified',
    });
    expect(await dangerOf(none.rig, copied('waystone-magic'))).toEqual({ status: 'no-build' });
    expect(await dangerOf(rig, copied('waystone-normal'))).toMatchObject({
      status: 'ok',
      modifiers: [],
      whole: { hitsLostPct: 0, damageLostPct: 0, unmeasured: 0 },
    });
    expect([...measure.mock.calls, ...none.measure.mock.calls]).toEqual([]);
  });

  it.each<{ readonly name: string; readonly parts: Partial<WaystoneBench> }>([
    {
      name: 'refuses',
      parts: { measure: async () => Promise.resolve({ ok: false, error: 'busy: 3 wait' }) },
    },
    { name: 'throws', parts: { measure: async () => Promise.reject(new Error('busy: 3 wait')) } },
    {
      name: 'cannot read the builds',
      parts: {
        builds: { ...buildsOf(), list: async () => Promise.reject(new Error('busy: 3 wait')) },
      },
    },
  ])("a measurement that $name is told in the player's words, its cause in the log", async (o) => {
    const { rig } = await rigOf(o.parts);

    expect(await dangerOf(rig, copied('waystone-magic'))).toEqual({
      status: 'failed',
      reason: 'Path of Building is busy or gave no answer. Copy the waystone again.',
    });
    expect(rig.logged.join('')).toContain('busy: 3 wait');
  });

  it('says that Path of Building is off', async () => {
    const rig = await start({ off: 'no checkout' });

    expect(await dangerOf(rig, copied('waystone-magic'))).toEqual({
      status: 'failed',
      reason: 'Path of Building is off in this Exile Workbench.',
    });
  });

  it('runs one measurement at a time: a newer ask ends the older one, and an ask between them never starts', async () => {
    const seen: string[] = [];
    const live = { now: 0, most: 0, looks: 0 };
    const measure: MeasureWaystone = async ({ lines }, signal) => {
      seen.push(lines[0] ?? '');
      live.now += 1;
      live.most = Math.max(live.most, live.now);
      if (seen.length === 1) {
        await untilAborted(signal);
        // An engine takes a moment to stop: the second look comes a timer later.
        await vi.waitFor(
          () => {
            live.looks += 1;
            expect(live.looks).toBe(2);
          },
          { interval: 1 },
        );
      }
      live.now -= 1;
      return signal.aborted ? { ok: false, error: 'aborted' } : { ok: true, value: MEASURED };
    };
    const warn = vi.fn();
    const askNow = createWaystoneAsk(
      { builds: buildsOf(build('b1', IMPORT, 3)), measure, pin: PIN, refreshOf: () => null },
      { warn },
    );
    const { signal } = new AbortController();

    const first = askNow(copied('waystone-rare'), signal);
    await vi.waitFor(() => {
      expect(seen).toHaveLength(1);
    });
    const answers = await Promise.all([
      first,
      askNow(copied('waystone-rare-insane-expedition'), signal),
      askNow(copied('waystone-magic'), signal),
    ]);

    expect(answers.map(({ status }) => status)).toEqual(['failed', 'failed', 'ok']);
    expect(seen).toEqual([
      'Area has patches of Shocked Ground — Unscalable Value',
      '27(26-30)% increased Monster Damage',
    ]);
    expect(live.most).toBe(1);
    expect(warn).not.toHaveBeenCalled();
  });

  it('ends the measurement of a caller that left', async () => {
    const signals: AbortSignal[] = [];
    const measure: MeasureWaystone = async (_ask, signal) => {
      signals.push(signal);
      await untilAborted(signal);
      return { ok: false, error: 'aborted' };
    };
    const waystone = { builds: buildsOf(build('b1', IMPORT, 3)), measure, pin: PIN };
    const rig = await start({ waystone, listen: true });
    const caller = new AbortController();
    const body = JSON.stringify({ itemText: copied('waystone-magic') });
    const hungUp = expect(rig.overSocket('/pob/waystone', body, caller.signal)).rejects.toThrow(
      'aborted',
    );
    await vi.waitFor(() => {
      expect(signals).toHaveLength(1);
    });
    caller.abort();

    await hungUp;
    await vi.waitFor(() => {
      expect(signals[0]?.aborted).toBe(true);
    });
  });

  it('refuses another item, a text too long, a page and a caller with no token, and measures nothing', async () => {
    const { rig, measure } = await rigOf();
    const waystone = copied('waystone-magic');
    const statuses = await Promise.all([
      ask(rig, copied('ring-rare')),
      ask(rig, `${waystone}${'x'.repeat(16_384)}`),
      ask(rig, `${waystone}${'x'.repeat(1_100_000)}`),
      ask(rig, waystone, { origin: 'http://127.0.0.1:17865' }),
      ask(rig, waystone, { 'x-apt-token': 'no' }),
    ]);

    expect(statuses.map(({ status }) => status)).toEqual([400, 400, 413, 403, 401]);
    expect(measure).not.toHaveBeenCalled();
  });
});
