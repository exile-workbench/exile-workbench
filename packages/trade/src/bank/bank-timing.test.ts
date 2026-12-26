// @layer unit. Save latency and deadlines through the bank (R6, R17, R24): AC61 a stalled save, AC62 every save stalled on the cold seed.
import { describe, expect, it } from 'vitest';
import { flush } from '@exile-workbench/config/testing';
import { createBank, type CoreBank } from './bank.ts';
import { createBankPersistence } from './bank-persistence.ts';
import type { Grant, TransportIdentity } from './types.ts';
import { createFakeClock, type FakeClock } from '../testing/fake-clock.ts';
import { createFakeLog, type FakeLog } from '../testing/fake-log.ts';
import { createFakeStore, type FakeStore } from '../testing/fake-store.ts';

const OWN: TransportIdentity = { id: 'own', account: 'acc', exit: 'direct' } as const;
const START_WALL_MS = 1_800_000_000_000;
// One request's transit each way, inside the model's 30 to 200 ms (spec, revision 4 model).
const TRANSIT_MS = 100;
const STEP_MS = 5;

// The trade2 search tier, recorded 10.10.2026 (spec Evidence, the trade2 notes).
const TIER = {
  Account: [{ max: 3, periodSec: 5, timeoutSec: 60 }],
  Ip: [
    { max: 8, periodSec: 10, timeoutSec: 60 },
    { max: 15, periodSec: 60, timeoutSec: 120 },
    { max: 60, periodSec: 300, timeoutSec: 1800 },
    { max: 600, periodSec: 10800, timeoutSec: 3600 },
  ],
} as const;

type ServerAnswer = { readonly status: number; readonly headers: Readonly<Record<string, string>> };

/** A server that counts every arriving request per published window and answers its live counts. */
const createServer = () => {
  const arrivals: number[] = [];
  const counts = { peakAccount: 0, tooMany: 0 };
  const receive = (nowMs: number): ServerAnswer => {
    arrivals.push(nowMs);
    const used = (periodSec: number): number =>
      arrivals.filter((at) => at > nowMs - periodSec * 1000).length;
    const headers: Record<string, string> = { 'X-Rate-Limit-Rules': 'Account,Ip' };
    let over = false;
    for (const [rule, windows] of Object.entries(TIER)) {
      headers[`X-Rate-Limit-${rule}`] = windows
        .map((w) => `${String(w.max)}:${String(w.periodSec)}:${String(w.timeoutSec)}`)
        .join(',');
      headers[`X-Rate-Limit-${rule}-State`] = windows
        .map((w) => `${String(used(w.periodSec))}:${String(w.periodSec)}:0`)
        .join(',');
      over ||= windows.some((w) => used(w.periodSec) > w.max);
    }
    counts.peakAccount = Math.max(counts.peakAccount, used(TIER.Account[0].periodSec));
    if (over) {
      counts.tooMany += 1;
    }
    return { status: over ? 429 : 200, headers };
  };
  return { receive, counts };
};

type Answer = {
  readonly name: string;
  readonly admittedAt: number;
  grant: Grant | null;
  at: number;
};

type Rig = {
  readonly clock: FakeClock;
  readonly store: FakeStore;
  readonly bank: CoreBank;
  readonly log: FakeLog;
  readonly answers: Answer[];
  readonly sends: string[];
};

const makeRig = async (): Promise<Rig> => {
  const clock = createFakeClock({ wallMs: START_WALL_MS });
  const store = createFakeStore({ clock });
  const log = createFakeLog();
  const persistence = createBankPersistence({
    store,
    mono: clock.mono,
    wall: clock.wall,
    log,
    identities: [OWN],
  });
  const bank = await createBank({
    identities: [OWN],
    mono: clock.mono,
    wall: clock.wall,
    log,
    persistence,
    backgroundEnabled: () => true,
  });
  return { clock, store, bank, log, answers: [], sends: [] };
};

// Moves the clock in 5 ms steps so every save and answer resolves at its own instant.
const run = async (rig: Rig, ms: number): Promise<void> => {
  await flush();
  for (let done = 0; done < ms; done += STEP_MS) {
    rig.clock.advance(Math.min(STEP_MS, ms - done));
    await flush();
  }
};

// A search click: acquire, then on a grant send it to the server after the up-leg and observe the answer after the down-leg.
const click = (rig: Rig, name: string, server?: ReturnType<typeof createServer>): void => {
  const answer: Answer = { name, admittedAt: rig.clock.mono.now(), grant: null, at: -1 };
  rig.answers.push(answer);
  rig.bank
    .acquire(
      { identity: 'own', family: 'search', priority: 'click', origin: name },
      new AbortController().signal,
    )
    .then(
      (grant) => {
        answer.grant = grant;
        answer.at = rig.clock.mono.now();
        if (grant.kind !== 'granted') {
          return;
        }
        rig.sends.push(name);
        if (server === undefined) {
          return;
        }
        rig.clock.mono.setTimer(TRANSIT_MS, () => {
          const reply = server.receive(rig.clock.mono.now());
          rig.clock.mono.setTimer(TRANSIT_MS, () => {
            rig.bank.observe({
              identity: 'own',
              family: 'search',
              spender: 'own',
              origin: 'test',
              priority: 'click',
              status: reply.status,
              headers: reply.headers,
            });
          });
        });
      },
      (error: unknown) => {
        throw new Error(`acquire rejected: ${String(error)}`, { cause: error });
      },
    );
};

const answerOf = (rig: Rig, name: string): Answer | undefined =>
  rig.answers.find((a) => a.name === name);

describe('bank timing', () => {
  it('after a learning click at t=0, 2 clicks at t=10000 with a 2000 ms save resolve 500 ms after the save started with one save failure, the Account 3:5 server count stays at or under 3 and our 429s are 0', async () => {
    const rig = await makeRig();
    const server = createServer();
    click(rig, 'learn', server);
    await run(rig, 10000);
    expect(rig.bank.status().families.search?.windows.map((w) => w.max)).toEqual([
      3, 8, 15, 60, 600,
    ]);

    // Every save stalls past the 250 ms attempt timeout (R24): a second pass for b would end at 11000.
    rig.store.scriptPutDurable(Array.from({ length: 4 }, () => ({ delayMs: 2000 })));
    click(rig, 'a', server);
    click(rig, 'b', server);
    await run(rig, 500);
    expect([answerOf(rig, 'a')?.at, answerOf(rig, 'b')?.at]).toEqual([10500, 10500]);
    expect([answerOf(rig, 'a')?.grant, answerOf(rig, 'b')?.grant]).toEqual([
      { kind: 'granted' },
      { kind: 'granted' },
    ]);
    // a and b arrived in one tick and shared one pass, so one save failed.
    expect(
      rig.log.lines
        .filter((l) => l.fields['event'] === 'bank.save.failed')
        .map((l) => l.fields['consecutiveFailures']),
    ).toEqual([1]);

    await run(rig, 5000);
    rig.store.scriptPutDurable([{ delayMs: 5 }]);
    click(rig, 'c', server);
    click(rig, 'd', server);
    await run(rig, 3000);

    expect([answerOf(rig, 'c')?.grant, answerOf(rig, 'd')?.grant]).toEqual([
      { kind: 'granted' },
      { kind: 'granted' },
    ]);
    expect(server.counts.peakAccount).toBeLessThanOrEqual(3);
    expect(server.counts.tooMany).toBe(0);
    expect(rig.bank.status().families.search?.tooManyRequests).toBe(0);
  });

  it('the cold seed with 7 queued clicks and every save at 3000 ms resolves no click more than 30000 ms after admission and refuses a job whose pass resolves past its deadline wait-bound with no send', async () => {
    const stalled = async (lateArrivalMs: number): Promise<Rig> => {
      const rig = await makeRig();
      rig.store.scriptPutDurable(Array.from({ length: 40 }, () => ({ delayMs: 3000 })));
      click(rig, 'c1');
      await run(rig, lateArrivalMs);
      for (const n of [2, 3, 4, 5, 6, 7]) {
        click(rig, `c${String(n)}`);
      }
      await run(rig, 35000 - lateArrivalMs);
      // I4: no grant later than 30000 ms after its admission.
      for (const answer of rig.answers.filter((a) => a.grant?.kind === 'granted')) {
        expect(answer.at - answer.admittedAt).toBeLessThanOrEqual(30000);
      }
      return rig;
    };

    // All 7 at t=0: the 7th is refused at admission (33000 ms projected), the 6th reaches its deadline at its pass.
    const atOnce = await stalled(0);
    expect(atOnce.answers.map((a) => [a.name, a.grant?.kind, a.at])).toEqual([
      ['c1', 'granted', 500],
      ['c2', 'granted', 6500],
      ['c3', 'granted', 12500],
      ['c4', 'granted', 18500],
      ['c5', 'granted', 24500],
      ['c6', 'refused', 30000],
      ['c7', 'refused', 0],
    ]);
    expect([answerOf(atOnce, 'c6')?.grant, answerOf(atOnce, 'c7')?.grant]).toMatchObject([
      { reason: 'wait-bound' },
      { reason: 'wait-bound' },
    ]);
    expect(atOnce.sends).toEqual(['c1', 'c2', 'c3', 'c4', 'c5']);
    expect(Math.max(...atOnce.answers.map((a) => a.at - a.admittedAt))).toBeLessThanOrEqual(30000);

    // Six arriving 400 ms later: the 6th's pass at 30000 resolves at 30500, past its 30400 deadline.
    const late = await stalled(400);
    expect(answerOf(late, 'c6')).toMatchObject({
      grant: { kind: 'refused', reason: 'wait-bound' },
      at: 30500,
    });
    // A refusal at resolution comes after the deadline by construction, at most 500 ms (R24).
    expect(late.sends).toEqual(['c1', 'c2', 'c3', 'c4', 'c5']);
  });
});
