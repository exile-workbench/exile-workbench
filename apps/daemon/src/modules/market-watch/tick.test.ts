// @layer unit (fake ports and stand-in passes). S12b R1, R2, R6, R7, R17, R24, AC8, AC9, AC10, AC20, AC33, AC34.
import { describe, expect, it } from 'vitest';
import type { ListingId } from '@exile-workbench/contracts';
import { LISTING_INPUT_VERSION } from '@exile-workbench/game-data';
import type { DeferDraft, QueueView, RunLink } from '@exile-workbench/store';
import type { TickOutcome } from '@exile-workbench/workers';
import { MARKET_WATCH_INTERVAL_MS } from './job.ts';
import { missed, type PassResult } from './pass.ts';
import { id, listing, NOW, queueLeague, sourceRow } from './tick-queue.testing.ts';
import { outcomeOf, tick, tickOutcomeOf, type TickDeps } from './tick.ts';

const LEAGUE = queueLeague();

type Rig = {
  readonly deps: TickDeps;
  readonly defers: DeferDraft[];
  readonly passed: string[];
  readonly lines: string[];
};

const rig = (o: {
  readonly count: number;
  /** Listing numbers with no source: a cold start. */
  readonly cold?: readonly number[];
  readonly answer?: (n: number) => PassResult;
  readonly misses?: number;
  readonly previous?: RunLink['verdict'];
  readonly listingsFail?: boolean;
  readonly deferFails?: boolean;
  /** Listing numbers soldMap answers sold. */
  readonly sold?: readonly number[];
  readonly soldFails?: boolean;
}): Rig => {
  const defers: DeferDraft[] = [];
  const passed: string[] = [];
  const lines: string[] = [];
  const all = Array.from({ length: o.count }, (_, i) => listing(i + 1));
  const numberOf = (l: ListingId): number => Number(l.slice(4));
  const old: RunLink = {
    checkId: 1,
    ts: NOW - 300_000_000,
    kind: 'replay',
    status: 'ok',
    verdict: o.previous ?? 'ok',
  };
  const view: QueueView = {
    lastAskedAt: () => old.ts,
    newestRun: () => old,
    runs: (l) => (o.cold?.includes(numberOf(l)) === true ? [] : [{ ...old, checkId: numberOf(l) }]),
    deferral: () =>
      o.misses === undefined ? null : { misses: o.misses, deferredUntil: 0, reason: 'x' },
  };
  const answer =
    o.answer ?? ((): PassResult => ({ kind: 'wrote', pass: 'replay', verdict: 'ok', vanished: 0 }));
  const deps: TickDeps = {
    ports: {
      listings: () =>
        o.listingsFail === true
          ? { ok: false, error: { code: 'store.read', detail: 'gone' } }
          : { ok: true, value: all },
      queueView: () => ({ ok: true, value: view }),
      soldMap: () =>
        o.soldFails === true
          ? { ok: false, error: { code: 'store.read', detail: 'ledger gone' } }
          : {
              ok: true,
              value: new Map(
                (o.sold ?? []).map((n) => [
                  id(n),
                  {
                    listingId: id(n),
                    soldAt: NOW,
                    amount: 9,
                    currency: 'exalted',
                    chaosValue: null,
                  },
                ]),
              ),
            },
      sourceRows: (_v, l) => ({
        ok: true,
        value: view.runs(l).map((run) => sourceRow(run.checkId)),
      }),
      defer: async (d) => {
        defers.push(d);
        return Promise.resolve(
          o.deferFails === true
            ? { ok: false, error: { code: 'store.write', detail: 'full' } }
            : { ok: true, value: undefined },
        );
      },
    },
    league: () => LEAGUE,
    replayFits: () => true,
    coldStartFits: () => true,
    nowMs: () => NOW,
    replay: async (l) => {
      passed.push(`replay ${String(numberOf(l.listingId))}`);
      return Promise.resolve(answer(numberOf(l.listingId)));
    },
    coldStart: async (l) => {
      passed.push(`cold ${String(numberOf(l.listingId))}`);
      return Promise.resolve(answer(numberOf(l.listingId)));
    },
    log: { info: (line) => lines.push(line) },
  };
  return { deps, defers, passed, lines };
};

const wrote = (verdict: 'ok' | 'overpriced'): PassResult => ({
  kind: 'wrote',
  pass: 'replay',
  verdict,
  vanished: 0,
});

describe('the hold of a refused listing', () => {
  const refusedAt = async (rulesV: number | null): Promise<readonly string[]> => {
    const base = rig({ count: 1 });
    const link: RunLink = {
      checkId: 7,
      ts: NOW - 3_600_000,
      kind: 'cold-start',
      status: null,
      verdict: null,
    };
    await tick({
      ...base.deps,
      ports: {
        ...base.deps.ports,
        queueView: () => ({
          ok: true,
          value: {
            lastAskedAt: () => link.ts,
            newestRun: () => link,
            runs: () => [link],
            deferral: () => null,
          },
        }),
        sourceRows: () => ({
          ok: true,
          value: [
            {
              ...sourceRow(7),
              kind: 'refused',
              answer: null,
              answerV: null,
              refusal: 'not-ported',
              rulesV,
            },
          ],
        }),
      },
    });
    return base.passed;
  };

  it('R3: a refusal of this version holds its listing 48 h, one of an older version is no run and is asked again at once', async () => {
    expect(await refusedAt(LISTING_INPUT_VERSION)).toEqual([]);
    expect(await refusedAt(null)).toEqual(['cold 1']);
  });
});

describe('tick outcome', () => {
  it('a row moving the verdict ok to overpriced answers changed, the same verdict unchanged, a GGG 400 deferral unchanged and a bank refusal deferral yielded, and over three passes the tick answers the first of failed, changed, yielded, unchanged any pass answered', () => {
    expect(outcomeOf(wrote('overpriced'), 'ok')).toBe('changed');
    expect(outcomeOf(wrote('ok'), 'ok')).toBe('unchanged');
    expect(outcomeOf(missed('trade-error', 'Invalid query'), 'ok')).toBe('unchanged');
    expect(outcomeOf(missed('bank-refused', 'budget'), 'ok')).toBe('yielded');
    expect(outcomeOf({ kind: 'refused-write', detail: 'x' }, 'ok')).toBe('failed');
    const all: TickOutcome[] = ['unchanged', 'yielded', 'changed', 'failed'];
    expect(tickOutcomeOf(all)).toBe('failed');
    expect(tickOutcomeOf(['unchanged', 'yielded', 'changed'])).toBe('changed');
    expect(tickOutcomeOf(['unchanged', 'yielded'])).toBe('yielded');
    expect(tickOutcomeOf([])).toBe('unchanged');
  });
});

describe('tick', () => {
  it("M2 review A-W1: a pass gets the start of its listing's underpriced streak from the tick's view, null when the streak predates the ask's indexed time", async () => {
    const since: (number | null)[] = [];
    const indexedAt = async (indexedAtMs: number): Promise<void> => {
      const r = rig({ count: 1, previous: 'underpriced' });
      const base = listing(1);
      const ask = base.ask === null ? null : { ...base.ask, indexedAtMs };
      await tick({
        ...r.deps,
        ports: { ...r.deps.ports, listings: () => ({ ok: true, value: [{ ...base, ask }] }) },
        replay: async (_l, _s, s) => {
          since.push(s);
          return Promise.resolve(wrote('ok'));
        },
      });
    };
    await indexedAt(NOW - 400_000_000);
    await indexedAt(NOW);
    expect(since).toEqual([NOW - 300_000_000, null]);
  });

  it("with 5 listings due one tick passes the first 3 in queue order, a cold-start head is the tick's only pass, a second listing needing a cold start leaves the first as the tick's only pass, and a bank refusal on the second pass leaves the third unrun and answers yielded", async () => {
    const five = rig({ count: 5 });
    await tick(five.deps);
    expect(five.passed).toEqual(['replay 1', 'replay 2', 'replay 3']);

    const head = rig({ count: 5, cold: [1] });
    await tick(head.deps);
    expect(head.passed).toEqual(['cold 1']);

    const second = rig({ count: 5, cold: [2] });
    await tick(second.deps);
    expect(second.passed).toEqual(['replay 1']);

    const refused = rig({
      count: 5,
      answer: (n) => (n === 2 ? missed('bank-refused', 'budget') : wrote('ok')),
    });
    expect(await tick(refused.deps)).toBe('yielded');
    expect(refused.passed).toEqual(['replay 1', 'replay 2']);
  });

  it('R18: a pass with no room ends the tick yielded with nothing sent or deferred, a replay and a cold start each by its own need', async () => {
    const full = rig({ count: 2 });
    expect(await tick({ ...full.deps, replayFits: () => false })).toBe('yielded');
    expect([full.passed, full.defers]).toEqual([[], []]);
    const cold = rig({ count: 2, cold: [1] });
    await tick({ ...cold.deps, replayFits: () => false });
    expect(cold.passed).toEqual(['cold 1']);
    const waits = rig({ count: 2, cold: [1] });
    expect(await tick({ ...waits.deps, coldStartFits: () => false })).toBe('yielded');
    expect([waits.passed, waits.defers]).toEqual([[], []]);
  });

  it('a bank refusal, a GGG 400 or a throw leave misses 1 and deferred_until now plus 2 intervals, and five more misses give now plus 32 intervals', async () => {
    for (const answer of [
      () => missed('bank-refused', 'budget'),
      () => missed('trade-error', 'Invalid query'),
      (): PassResult => {
        throw new Error('boom');
      },
    ]) {
      const r = rig({ count: 1, answer });
      await tick(r.deps);
      expect(r.defers.map((d) => d.untilMs)).toEqual([NOW + 2 * MARKET_WATCH_INTERVAL_MS]);
    }
    const sixth = rig({ count: 1, misses: 5, answer: () => missed('transport', 'reset') });
    await tick(sixth.deps);
    expect(sixth.defers.map((d) => d.untilMs)).toEqual([NOW + 32 * MARKET_WATCH_INTERVAL_MS]);
  });

  it('a deferred listing whose next pass writes a row writes no deferral', async () => {
    // The reset to misses 0 and deferred_until 0 is the pass's own transaction (R7, R14, passTail).
    const r = rig({ count: 1, misses: 3 });
    expect(await tick(r.deps)).toBe('unchanged');
    expect(r.defers).toEqual([]);
  });

  it("a pass that throws leaves the tick's next pass going on", async () => {
    const r = rig({
      count: 3,
      answer: (n) => {
        if (n === 1) {
          throw new Error('boom');
        }
        return wrote('overpriced');
      },
    });
    expect(await tick(r.deps)).toBe('changed');
    expect(r.passed).toEqual(['replay 1', 'replay 2', 'replay 3']);
  });

  it('a refused pass transaction or deferral write answers failed', async () => {
    const write = rig({ count: 2, answer: () => ({ kind: 'refused-write', detail: 'full' }) });
    expect(await tick(write.deps)).toBe('failed');
    expect(write.defers).toEqual([]);
    const defer = rig({ count: 1, deferFails: true, answer: () => missed('trade-error', 'x') });
    expect(await tick(defer.deps)).toBe('failed');
  });

  it('each tick logs one line market-watch tick league, considered, kind, wrote and vanished, and a tick of three replays reads considered=3 wrote=3', async () => {
    const r = rig({ count: 3 });
    await tick(r.deps);
    expect(r.lines).toEqual([
      `market-watch tick league=${LEAGUE} considered=3 kind=replay wrote=3 vanished=0`,
    ]);
  });

  it('a peer listings Err answers failed and sends nothing', async () => {
    const r = rig({ count: 3, listingsFail: true });
    expect(await tick(r.deps)).toBe('failed');
    expect(r.passed).toEqual([]);
  });

  it('a sold listing never heads the queue and the same listing relisted after its sale at the same price returns to it', async () => {
    const sold = rig({ count: 3, sold: [1] });
    await tick(sold.deps);
    expect(sold.passed).toEqual(['replay 2', 'replay 3']);
    // Relisted after the sale: its newest ask is indexed after sold_at, so soldMap answers no entry.
    const relisted = rig({ count: 3, sold: [] });
    await tick(relisted.deps);
    expect(relisted.passed).toEqual(['replay 1', 'replay 2', 'replay 3']);
  });

  it('a soldMap Err store.read answers failed and sends nothing', async () => {
    const r = rig({ count: 3, soldFails: true });
    expect(await tick(r.deps)).toBe('failed');
    expect(r.passed).toEqual([]);
  });
});
