// @layer module. The last caller's hang-up cancels its run. Its acquires still waiting at the
// bank are withdrawn unsent, a granted or in-flight request completes, the run writes no cached answer, a run another
// caller awaits goes on, and the daemon's stop still ends `stopping`. Real GameData input, the real run and trade client over a
// queueing bank and a counting transport.
import { getEventListeners } from 'node:events';
import { fileURLToPath } from 'node:url';
import { readFixture } from '@exile-workbench/config/testing';
import { LeagueIdSchema, parseJson, PriceRunSchema, type Result } from '@exile-workbench/contracts';
import type { GameData } from '@exile-workbench/game-data';
import { ensureEe2CoreBundle } from '@exile-workbench/game-data/build';
import type { PricingInput } from '@exile-workbench/pricing';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { openGameData } from '../../start/game-data.ts';
import type { PaidAsk } from './ask.ts';
import { rigOf } from './cancel-testing.ts';

const GAME_DATA_DIR = fileURLToPath(new URL('../../../../../packages/game-data/', import.meta.url));
const BELT = readFixture('packages/game-data/test/fixtures/poe2/tfx/belt-rare.txt');
const LEAGUE = LeagueIdSchema.parse('Dawn');
const RING = readFixture('packages/contracts/fixtures/price/run-ring.json');

describe('cancelled run', () => {
  let input: PricingInput | null = null;
  let rung0Hash = '';

  beforeAll(async () => {
    const bundleUrl = await ensureEe2CoreBundle();
    const gameData: Result<GameData, string> = await openGameData(
      { dir: GAME_DATA_DIR, bundleUrl },
      () => undefined,
    );
    if (!gameData.ok) {
      throw new Error(gameData.error);
    }
    const built = gameData.value.buildInput({
      itemText: BELT,
      unidUnique: null,
      league: LEAGUE,
      trade: { collapse: 'app', currency: null, listed: null },
    });
    if (!built.ok || built.value.kind !== 'input') {
      throw new Error('the rare belt builds no input');
    }
    input = built.value.input;
    rung0Hash = built.value.rung0Hash;
  }, 120_000);

  const ask = (gone: AbortSignal = new AbortController().signal): PaidAsk => {
    if (input === null) {
      throw new Error('no input');
    }
    return {
      itemText: BELT,
      league: LEAGUE,
      unit: 'exalted',
      refresh: false,
      input,
      rung0Hash,
      gone,
    };
  };

  it('a sole caller gone while its search waits at the bank: the search is withdrawn and never sent, one hung_up row client-gone with spend 0 and one log line, and a re-ask runs fresh', async () => {
    const rig = rigOf();
    const left = new AbortController();
    const asked = rig.paid(ask(left.signal));
    await vi.waitFor(() => {
      expect(rig.bank.queued()).toBe(1);
    });

    left.abort();

    expect(await asked).toEqual({ ok: false, error: 'hung-up' });
    await vi.waitFor(() => {
      expect(rig.store.rows).toHaveLength(1);
    });
    expect(rig.ggg.calls).toHaveLength(0);
    expect(rig.bank.queued()).toBe(0);
    expect(rig.store.rows[0]).toMatchObject({
      kind: 'hung_up',
      refusal: 'client-gone',
      searches: 0,
      fetches: 0,
      rulesV: null,
      ownKey: null,
    });
    expect(rig.logged.map((line) => [line.msg, line.fields])).toEqual([
      [
        'price.run-cancelled',
        expect.objectContaining({ reason: 'client-gone', spend: { searches: 0, fetches: 0 } }),
      ],
    ]);

    // No cached answer: the same item asked again runs the pricing run again and pays.
    rig.bank.open();
    const again = await rig.paid(ask());
    expect(again.ok ? again.value.cached : again).toBe(false);
    expect(rig.ggg.calls.length).toBeGreaterThan(0);
    expect(rig.store.rows.map((row) => row.kind)).toEqual(['hung_up', 'run']);
  });

  it('a shared run keeps going for the caller still waiting when the other hangs up, recorded once as run', async () => {
    const rig = rigOf();
    const left = new AbortController();
    const first = rig.paid(ask(left.signal));
    const second = rig.paid(ask());
    await vi.waitFor(() => {
      expect(rig.bank.queued()).toBe(1);
    });

    left.abort();
    expect(await first).toEqual({ ok: false, error: 'hung-up' });
    expect(rig.bank.queued()).toBe(1);
    rig.bank.open();

    const answered = await second;
    expect(answered.ok).toBe(true);
    expect(rig.ggg.calls.length).toBeGreaterThan(0);
    expect(rig.store.rows.map((row) => [row.kind, row.refusal])).toEqual([['run', null]]);
    expect(rig.logged).toEqual([]);
  });

  it('both callers of one shared run hanging up cancel it: nothing is sent and one hung_up row client-gone', async () => {
    const rig = rigOf();
    const a = new AbortController();
    const b = new AbortController();
    const first = rig.paid(ask(a.signal));
    const second = rig.paid(ask(b.signal));
    await vi.waitFor(() => {
      expect(rig.bank.queued()).toBe(1);
    });

    a.abort();
    expect(rig.bank.queued()).toBe(1);
    b.abort();

    expect(await Promise.all([first, second])).toEqual([
      { ok: false, error: 'hung-up' },
      { ok: false, error: 'hung-up' },
    ]);
    await vi.waitFor(() => {
      expect(rig.store.rows).toHaveLength(1);
    });
    expect(rig.ggg.calls).toHaveLength(0);
    expect(rig.bank.queued()).toBe(0);
    expect(rig.store.rows.map((row) => [row.kind, row.refusal])).toEqual([
      ['hung_up', 'client-gone'],
    ]);
  });

  it('a hang-up while the first search is in flight lets it complete unaborted and sends nothing more: hung_up client-gone with spend 1 search', async () => {
    const rig = rigOf();
    rig.bank.open();
    rig.ggg.hold();
    const left = new AbortController();
    const asked = rig.paid(ask(left.signal));
    await vi.waitFor(() => {
      expect(rig.ggg.calls).toHaveLength(1);
    });

    left.abort();
    expect(await asked).toEqual({ ok: false, error: 'hung-up' });
    rig.ggg.release();

    await vi.waitFor(() => {
      expect(rig.store.rows).toHaveLength(1);
    });
    expect(rig.ggg.calls).toHaveLength(1);
    expect(rig.ggg.signals[0]?.aborted).toBe(false);
    // The row and the line name the run id the pricing run drew, though the pricing run ended the run as a refusal.
    const runId = '1'.padStart(32, 'a');
    expect(rig.store.rows[0]).toMatchObject({
      kind: 'hung_up',
      runId,
      refusal: 'client-gone',
      searches: 1,
      fetches: 0,
    });
    expect(rig.logged[0]?.fields).toMatchObject({ runId, spend: { searches: 1, fetches: 0 } });
  });

  it('a cancel then a daemon stop, then S4 answering a whole ok run: no run row is written, so nothing is cached', async () => {
    const gate = { open: (): void => undefined };
    const opened = new Promise<void>((resolve) => {
      gate.open = resolve;
    });
    const started = { n: 0 };
    const ring = parseJson(RING, PriceRunSchema, 'PriceRun');
    if (!ring.ok) {
      throw new Error('run-ring.json does not parse');
    }
    const rig = rigOf({
      runPricing: async (_input, ctx) => {
        started.n += 1;
        await opened;
        return { ok: true, value: { ...ring.value, runId: ctx.rng(), league: LEAGUE } };
      },
    });
    const left = new AbortController();
    const asked = rig.paid(ask(left.signal));
    await vi.waitFor(() => {
      expect(started.n).toBe(1);
    });

    left.abort();
    expect(await asked).toEqual({ ok: false, error: 'hung-up' });
    rig.stop.abort(new Error('the daemon is stopping'));
    gate.open();

    await vi.waitFor(() => {
      expect(rig.store.rows).toHaveLength(1);
    });
    expect(rig.store.rows.map((row) => [row.kind, row.refusal])).toEqual([
      ['hung_up', 'client-gone'],
    ]);
  });

  it('a cancel then a daemon stop before the run ends: the run ends stopping, its spend without the search withdrawn unsent', async () => {
    const rig = rigOf();
    rig.bank.open();
    rig.ggg.hold();
    // The stop lands while the trade client reads the session of the run's second search, which the cancel already withdrew.
    rig.onSession.at = (n) => {
      if (n === 2) {
        rig.stop.abort(new Error('the daemon is stopping'));
      }
    };
    const left = new AbortController();
    const asked = rig.paid(ask(left.signal));
    await vi.waitFor(() => {
      expect(rig.ggg.calls).toHaveLength(1);
    });

    left.abort();
    expect(await asked).toEqual({ ok: false, error: 'hung-up' });
    rig.ggg.release();

    await vi.waitFor(() => {
      expect(rig.store.rows).toHaveLength(1);
    });
    expect(rig.ggg.calls).toHaveLength(1);
    expect(rig.store.rows[0]).toMatchObject({
      kind: 'refused',
      refusal: 'stopping',
      searches: 1,
      fetches: 0,
    });
  });

  it('a hang-up between the grant and the send: the granted search is sent once, counted once, and no further search is asked', async () => {
    const rig = rigOf();
    const left = new AbortController();
    rig.bank.onGrant(() => {
      left.abort();
    });
    const asked = rig.paid(ask(left.signal));
    await vi.waitFor(() => {
      expect(rig.bank.queued()).toBe(1);
    });

    rig.bank.open();

    expect(await asked).toEqual({ ok: false, error: 'hung-up' });
    await vi.waitFor(() => {
      expect(rig.store.rows).toHaveLength(1);
    });
    expect(rig.ggg.calls).toHaveLength(1);
    expect(rig.store.rows[0]).toMatchObject({ kind: 'hung_up', searches: 1 });
  });

  it('a hang-up after the answer is ready changes nothing: one run row, no log line, no listener left', async () => {
    const rig = rigOf();
    rig.bank.open();
    const left = new AbortController();

    const answered = await rig.paid(ask(left.signal));
    left.abort();

    expect(answered.ok).toBe(true);
    expect(rig.store.rows.map((row) => [row.kind, row.refusal])).toEqual([['run', null]]);
    expect(rig.logged).toEqual([]);
    expect(getEventListeners(left.signal, 'abort')).toHaveLength(0);
  });

  it('20 asks each hung up while queued leave the bank queue empty, nothing sent and no abort listener on any signal', async () => {
    const rig = rigOf();
    const gones: AbortSignal[] = [];
    for (let i = 0; i < 20; i += 1) {
      const left = new AbortController();
      gones.push(left.signal);
      const asked = rig.paid(ask(left.signal));
      await vi.waitFor(() => {
        expect(rig.bank.queued()).toBe(1);
      });
      left.abort();
      expect(await asked).toEqual({ ok: false, error: 'hung-up' });
    }

    await vi.waitFor(() => {
      expect(rig.store.rows).toHaveLength(20);
    });
    expect(rig.bank.queued()).toBe(0);
    expect(rig.ggg.calls).toHaveLength(0);
    expect(gones.map((signal) => getEventListeners(signal, 'abort').length)).toEqual(
      Array.from({ length: 20 }, () => 0),
    );
    expect(getEventListeners(rig.stop.signal, 'abort')).toHaveLength(0);
    expect(new Set(rig.store.rows.map((row) => row.refusal))).toEqual(new Set(['client-gone']));
  });

  it("the daemon's stop while a search waits ends the run stopping: a 503 refusal and one refused row stopping, never client-gone", async () => {
    const rig = rigOf();
    const asked = rig.paid(ask());
    await vi.waitFor(() => {
      expect(rig.bank.queued()).toBe(1);
    });

    rig.stop.abort(new Error('the daemon is stopping'));
    const answered = await asked;

    expect(answered.ok ? answered : answered.error).toMatchObject({
      status: 503,
      body: { reason: 'stopping' },
    });
    expect(rig.ggg.calls).toHaveLength(0);
    expect(rig.store.rows.map((row) => [row.kind, row.refusal])).toEqual([['refused', 'stopping']]);
    expect(rig.logged).toEqual([]);
  });
});
