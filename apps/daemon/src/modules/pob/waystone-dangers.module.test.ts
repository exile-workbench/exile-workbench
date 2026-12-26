// @layer module. S40 R30 / AC62, AC63: GET /pob/waystone/dangers over a played measurement: nothing before the first ask, one modifier at a time, none while a price or a copied waystone is asked for, another build from the start, a break told once and gone on with, a modifier refused twice counted as not measured.
import { readFixture } from '@exile-workbench/config/testing';
import { DANGERS_WITHOUT_NUMBER, WORST_ROLLS } from '@exile-workbench/pob';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NOW, pobRigs } from './pob.testkit.ts';
import { createDangersAsk, createMeasuredOn, type DangersParts } from './waystone-dangers.ts';
import {
  build,
  buildsOf,
  dangersOf,
  HOUR,
  IMPORT,
  lossOf,
  settled,
  PIN,
} from './waystone.testkit.ts';
import type { MeasureWaystone } from './waystone.ts';

const ALL = WORST_ROLLS.length;
const CHAOS = 'Monsters deal 24% of Damage as Extra Chaos';
const COLD = 'Monsters deal 24% of Damage as Extra Cold';

const CURSED = {
  ok: true,
  value: {
    modifiers: [],
    whole: { hitsLostPct: 20.5, damageLostPct: 0, unmeasured: 0, atLeast: true },
  },
} as const;

/** Chaos costs 32.1 %, cold has no figure, a line of the critical hits none beside a loss, the rest costs nothing. */
const played = () =>
  vi.fn<MeasureWaystone>(async ({ lines }) => {
    const known: Record<string, Awaited<ReturnType<MeasureWaystone>>> = {
      [CHAOS]: lossOf(32.1),
      'Players are periodically Cursed with Elemental Weakness': CURSED,
      [COLD]: lossOf(0, 1),
      'Monsters have 300% increased Critical Hit Chance': lossOf(6.4, 1),
    };
    return Promise.resolve(known[lines[0] ?? ''] ?? lossOf(0));
  });

const askOver = (parts: Partial<DangersParts> = {}) => {
  const warn = vi.fn();
  const measure = played();
  const ask = createDangersAsk(
    {
      builds: buildsOf(build('b1', IMPORT, 3)),
      ...{ measure, pin: PIN },
      isBusy: () => false,
      refreshOf: () => null,
      measuredOn: createMeasuredOn(),
      sleep: async () => Promise.resolve(),
      stopping: new AbortController().signal,
      ...parts,
    },
    { warn },
  );
  return { ask, measure, warn };
};

describe('the dangers of a waystone for the build', () => {
  it('are measured once somebody asks, each modifier once, and answered from memory then', async () => {
    const { ask, measure } = askOver();
    expect(measure).not.toHaveBeenCalled();

    expect(await ask()).toEqual({ status: 'measuring', done: 0, all: ALL });
    const answer = await settled(ask);

    expect(answer).toMatchObject({
      status: 'ok',
      build: {
        ...{ name: 'Oracle, Comet', level: 92 },
        importedAt: new Date(NOW - 3 * HOUR).toISOString(),
      },
      // Cold is a danger with no figure, so it is counted and not listed as harmless.
      unmeasured: DANGERS_WITHOUT_NUMBER + 1,
    });
    const modifiers = answer.status === 'ok' ? answer.modifiers : [];
    expect(modifiers).toHaveLength(ALL - 1);
    expect(modifiers.filter(({ hitsLostPct }) => hitsLostPct !== 0)).toEqual([
      { line: CHAOS, search: 'Damage as Extra Chaos', hitsLostPct: 32.1 },
      {
        line: 'Monsters have 300% increased Critical Hit Chance\n+30% to Monster Critical Damage Bonus',
        search: 'increased Critical Hit',
        hitsLostPct: 6.4,
      },
      {
        line: 'Players are periodically Cursed with Elemental Weakness',
        search: 'with Elemental Weakness',
        ...{ hitsLostPct: 20.5, atLeast: true },
      },
    ]);
    await ask();
    expect(measure.mock.calls.map(([asked]) => asked)).toEqual(
      WORST_ROLLS.map(({ lines }) => ({ buildId: 'b1', lines })),
    );
  });

  it('wait while a price is asked for, before the first modifier and between two', async () => {
    const busy = { now: true };
    const seen = { count: 0 };
    const sleeps: (() => void)[] = [];
    const measure = vi.fn<MeasureWaystone>(async () => {
      seen.count += 1;
      busy.now = seen.count === 2;
      return Promise.resolve(lossOf(1));
    });
    const { ask } = askOver({
      measure,
      isBusy: () => busy.now,
      sleep: async () =>
        new Promise((resolve) => {
          sleeps.push(resolve);
        }),
    });

    await ask();
    await vi.waitFor(() => {
      expect(sleeps).toHaveLength(1);
    });
    expect(measure).not.toHaveBeenCalled();
    busy.now = false;
    sleeps[0]?.();
    await vi.waitFor(() => {
      expect(sleeps).toHaveLength(2);
    });
    expect(await ask()).toEqual({ status: 'measuring', done: 2, all: ALL });

    busy.now = false;
    sleeps[1]?.();
    expect((await settled(ask)).status).toBe('ok');
  });

  it('start anew for another build, the older measurement ended', async () => {
    const held = { builds: buildsOf(build('b1', IMPORT, 3)) };
    const signals: AbortSignal[] = [];
    const measure = vi.fn<MeasureWaystone>(async ({ buildId }, signal) => {
      if (buildId === 'b2') {
        return lossOf(2);
      }
      signals.push(signal);
      return new Promise((resolve) => {
        signal.addEventListener('abort', () => {
          resolve(lossOf(1));
        });
      });
    });
    const { ask, warn } = askOver({
      measure,
      builds: {
        list: async () => held.builds.list(),
        get: async (id) => held.builds.get(id),
      },
    });
    await ask();
    await vi.waitFor(() => {
      expect(signals).toHaveLength(1);
    });

    held.builds = buildsOf(build('b2', IMPORT, 1), build('b1', IMPORT, 3));
    expect(await ask()).toEqual({ status: 'measuring', done: 0, all: ALL });
    const answer = await settled(ask);

    expect(signals.map(({ aborted }) => aborted)).toEqual([true]);
    expect(answer.status === 'ok' && answer.modifiers.every((one) => one.hitsLostPct === 2)).toBe(
      true,
    );
    expect(warn).not.toHaveBeenCalled();
  });

  it.each([
    { name: 'the same character, to be followed', next: 'b2', refresh: 'running' },
    { name: 'another one, said to be so', next: 'c1', refresh: 'another' },
  ])(
    'stand as measured under their own build until those of the new import are whole: $name',
    async (o) => {
      const held = { builds: buildsOf(build('b1', IMPORT, 3)) };
      const going = Promise.withResolvers<undefined>();
      const broken = { isLeft: true };
      const measure = vi.fn<MeasureWaystone>(async ({ buildId }) => {
        if (buildId === 'b1') {
          return lossOf(1);
        }
        await going.promise;
        // The first look at the new build breaks: it says nothing of the figures that stand.
        const { isLeft } = broken;
        broken.isLeft = false;
        return isLeft ? { ok: false, error: 'busy: 3 wait' } : lossOf(2);
      });
      const { ask } = askOver({
        measure,
        builds: { list: async () => held.builds.list(), get: async (id) => held.builds.get(id) },
      });
      const before = await settled(ask);

      const levelled = { ...build(o.next, IMPORT, 1), label: 'level 93 Oracle, Spark' };
      held.builds = buildsOf(levelled, build('b1', IMPORT, 3));
      const meanwhile = await ask();
      expect(meanwhile).toEqual({
        ...before,
        build: { ...(before.status === 'ok' ? before.build : {}), refresh: o.refresh },
      });
      expect(await ask()).toEqual(meanwhile);

      going.resolve(undefined);
      await vi.waitFor(
        async () => {
          expect(await ask()).toMatchObject({ build: { name: 'Oracle, Spark' } });
        },
        { interval: 1 },
      );
      const after = await ask();
      expect(after.status === 'ok' && after.build).not.toHaveProperty('refresh');
      expect(after.status === 'ok' && after.modifiers.every((one) => one.hitsLostPct === 2)).toBe(
        true,
      );
    },
  );

  it('tell a break once, its cause in the log, and go on from where they broke off', async () => {
    const good = played();
    const seen = { count: 0 };
    const measure = vi.fn<MeasureWaystone>(async (asked, signal) => {
      seen.count += 1;
      return seen.count === 3 ? { ok: false, error: 'busy: 3 wait' } : good(asked, signal);
    });
    const { ask, warn } = askOver({ measure });

    expect(await settled(ask)).toEqual({ status: 'failed' });
    expect(warn.mock.calls.map(([fields]: unknown[]) => fields)).toEqual([
      { err: new Error('busy: 3 wait') },
    ]);
    expect((await settled(ask)).status).toBe('ok');
    // The third one twice, no other one again.
    expect(measure).toHaveBeenCalledTimes(ALL + 1);
  });

  it.each([
    ['refuses', { ok: false, error: 'PoB did not take it' } as const],
    ['breaks on', new Error('another shape')],
  ])('end though Path of Building always %s one modifier', async (_, answer) => {
    const good = played();
    const measure = vi.fn<MeasureWaystone>(async (asked, signal) => {
      if (asked.lines[0] !== CHAOS) {
        return good(asked, signal);
      }
      if (answer instanceof Error) {
        throw answer;
      }
      return Promise.resolve(answer);
    });
    const { ask } = askOver({ measure });

    expect(await settled(ask)).toEqual({ status: 'failed' });
    const answered = await settled(ask);
    // Chaos beside cold.
    expect(answered).toMatchObject({ status: 'ok', unmeasured: DANGERS_WITHOUT_NUMBER + 2 });
    expect(answered.status === 'ok' && answered.modifiers.map(({ line }) => line)).not.toContain(
      CHAOS,
    );
    expect(measure).toHaveBeenCalledTimes(ALL + 1);
  });

  it('never end on a build of which nothing was measured, and begin anew', async () => {
    const good = played();
    const engine = { isDown: true };
    const measure = vi.fn<MeasureWaystone>(async (asked, signal) =>
      engine.isDown ? { ok: false, error: 'the engine died' } : good(asked, signal),
    );
    const { ask } = askOver({ measure });
    // Each modifier is refused at the end of one ask and again at the start of the next.
    for (let at = 0; at <= ALL; at += 1) {
      expect(await settled(ask)).toEqual({ status: 'failed' });
    }

    engine.isDown = false;
    await vi.waitFor(
      async () => {
        expect(await ask()).toMatchObject({
          status: 'ok',
          unmeasured: DANGERS_WITHOUT_NUMBER + 1,
        });
      },
      { interval: 1 },
    );
  });

  it('end with the daemon, silently', async () => {
    const stop = new AbortController();
    const measure = vi.fn<MeasureWaystone>(async () => {
      stop.abort();
      return Promise.resolve(lossOf(1));
    });
    const { ask, warn } = askOver({ measure, stopping: stop.signal });

    await ask();
    expect(await settled(ask)).toEqual({ status: 'failed' });
    expect(measure).toHaveBeenCalledTimes(1);
    expect(warn).not.toHaveBeenCalled();
  });
});

describe('GET /pob/waystone/dangers', () => {
  const { start, stopAll } = pobRigs();
  afterEach(stopAll);

  it('waits for the price that is asked for and for the copied waystone', async () => {
    const price = { asked: true };
    const copied = Promise.withResolvers<Awaited<ReturnType<MeasureWaystone>>>();
    const measure = vi.fn<MeasureWaystone>(async ({ lines }) =>
      lines.length > 1 && lines[0]?.startsWith('27') === true ? copied.promise : lossOf(1),
    );
    const rig = await start({
      waystone: { builds: buildsOf(build('b1', IMPORT, 3)), measure, pin: PIN },
      pricing: () => price.asked,
    });
    await dangersOf(rig);
    expect(await dangersOf(rig)).toEqual({ status: 'measuring', done: 0, all: ALL });

    const itemText = readFixture('packages/game-data/test/fixtures/poe2/tfx/waystone-magic.txt');
    const card = rig.call('POST', '/pob/waystone', { payload: JSON.stringify({ itemText }) });
    await vi.waitFor(() => {
      expect(measure).toHaveBeenCalledTimes(1);
    });
    price.asked = false;
    expect(await dangersOf(rig)).toEqual({ status: 'measuring', done: 0, all: ALL });

    copied.resolve(lossOf(1));
    expect((await card).statusCode).toBe(200);
    expect((await settled(async () => dangersOf(rig))).status).toBe('ok');
  });

  it('says that no character is imported, and that Path of Building is off', async () => {
    const none = await start();
    const off = await start({ off: 'no checkout' });

    expect(await dangersOf(none)).toEqual({ status: 'no-build' });
    expect(await dangersOf(off)).toEqual({ status: 'failed' });
  });

  it('refuses a page and a caller with no token, and measures nothing', async () => {
    const measure = played();
    const rig = await start({
      waystone: { builds: buildsOf(build('b1', IMPORT, 3)), measure, pin: PIN },
    });
    const statuses = await Promise.all([
      rig.call('GET', '/pob/waystone/dangers', { headers: { origin: 'http://127.0.0.1:17865' } }),
      rig.call('GET', '/pob/waystone/dangers', { headers: { 'x-apt-token': 'no' } }),
    ]);

    expect(statuses.map(({ statusCode }) => statusCode)).toEqual([403, 401]);
    expect(measure).not.toHaveBeenCalled();
  });
});
