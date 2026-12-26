// @layer module. S3 R26 and S22 R5 (amendment of 10.12.2026): a held leagues answer with no challenge league is fresh for
// 300000 ms, one with a challenge league for 3600000 ms; a forced read skips the memory. Recorded lists, fake clock.
import { readFixture } from '@exile-workbench/config/testing';
import { describe, expect, it } from 'vitest';
import type { TransportResponse } from '../bank/types.ts';
import { createFakeClock } from '../testing/fake-clock.ts';
import { createTradeClient } from './create.ts';
import { fakeClientDeps, tapeAnswer } from './games.testing.ts';
import { leaguesPath, tradeDataPath } from './paths.ts';
import {
  createFakeBank,
  createFakeTransport,
  createMemoryArchive,
  type TransportScript,
} from './testing.ts';
import type { CallInput } from './types.ts';

/** PoE2 on 09.12.2026: Standard and Hardcore only (apps/daemon/src/modules/settings/fixtures/PROVENANCE.md). */
const ENDED = 'apps/daemon/src/modules/settings/fixtures/trade2-leagues-2026-12-09.json';
/** PoE2 on 31.10.2026: Forbidden Rites first (probe 34). */
const R1 = 'packages/contracts/fixtures/trade2/r1.json';
/** PoE1 on 28.08.2026, during Allflame (the settings fixtures' PROVENANCE.md). */
const ALLFLAME = 'apps/daemon/src/modules/settings/fixtures/poe1-leagues-2026-08-28.json';
const STATS = 'packages/contracts/fixtures/trade2/data-stats.json';
const POE1_PATH = '/api/leagues?type=main&realm=pc';
const MINUTE = 60_000;

/** A recorded body file (repo-relative) as a 200 JSON answer. */
const bodyAnswer = (file: string): TransportResponse => ({
  status: 200,
  headers: { 'content-type': 'application/json' },
  body: new TextEncoder().encode(readFixture(file)),
});

type Answers = { poe2: TransportResponse | 'network'; poe1: TransportResponse };

const rig = (answers: Answers) => {
  const clock = createFakeClock({ wallMs: 1_792_000_000_000 });
  const bank = createFakeBank();
  const script: TransportScript = async (req) => {
    if (req.path === POE1_PATH) {
      return Promise.resolve({ ok: true, value: answers.poe1 });
    }
    if (req.path === tradeDataPath('stats')) {
      return Promise.resolve({ ok: true, value: bodyAnswer(STATS) });
    }
    return Promise.resolve(
      answers.poe2 === 'network'
        ? {
            ok: false,
            error: {
              kind: 'transport',
              cause: 'network',
              status: null,
              detail: 'TypeError',
              retryAfterMs: null,
            },
          }
        : { ok: true, value: answers.poe2 },
    );
  };
  const transport = createFakeTransport(script);
  const deps = fakeClientDeps({ transport, bank, archive: createMemoryArchive(), clock });
  // S22 R1: one client per game over the same deps, as the composition root builds them.
  const clients = {
    poe2: createTradeClient(deps, { game: 'poe2' }),
    poe1: createTradeClient(deps, { game: 'poe1' }),
  };
  const paths = (): readonly string[] => transport.calls.map((c) => c.path);
  return { clock, bank, transport, clients, paths };
};

const call = (priority: CallInput['priority'] = 'agent'): CallInput => ({
  priority,
  origin: 'test',
  signal: new AbortController().signal,
});

const POE2 = leaguesPath();

describe('leagues freshness while no challenge league is listed', () => {
  it('the recorded Standard+Hardcore list is read again at 6 minutes', async () => {
    const h = rig({ poe2: bodyAnswer(ENDED), poe1: tapeAnswer(R1) });
    await h.clients.poe2.leagues(call());
    await h.clock.advanceSettled(4 * MINUTE);
    const held = await h.clients.poe2.leagues(call());
    await h.clock.advanceSettled(2 * MINUTE);
    const reread = await h.clients.poe2.leagues(call());

    expect(held).toMatchObject({ ok: true, archived: null, value: { ageMs: 4 * MINUTE } });
    expect(reread).toMatchObject({ ok: true, value: { ageMs: 0, lastError: null } });
    expect(h.paths()).toEqual([POE2, POE2]);
    expect(h.bank.requests.map((r) => r.family)).toEqual(['trade-data', 'trade-data']);
  });

  it('a list with a challenge league is served from memory at 6 minutes and read again at 61 minutes', async () => {
    const h = rig({ poe2: tapeAnswer(R1), poe1: tapeAnswer(R1) });
    await h.clients.poe2.leagues(call());
    await h.clock.advanceSettled(6 * MINUTE);
    const held = await h.clients.poe2.leagues(call());
    await h.clock.advanceSettled(55 * MINUTE);
    const reread = await h.clients.poe2.leagues(call());

    expect(held).toMatchObject({ ok: true, archived: null, value: { ageMs: 6 * MINUTE } });
    expect(reread).toMatchObject({ ok: true, value: { ageMs: 0 } });
    expect(h.paths()).toEqual([POE2, POE2]);
  });

  it('each game keeps its own freshness: PoE2 without a challenge league re-reads at 6 minutes, PoE1 with Allflame does not', async () => {
    const h = rig({ poe2: bodyAnswer(ENDED), poe1: bodyAnswer(ALLFLAME) });
    for (const game of ['poe2', 'poe1'] as const) {
      await h.clients[game].leagues(call());
    }
    await h.clock.advanceSettled(6 * MINUTE);
    const poe1 = await h.clients.poe1.leagues(call());
    await h.clients.poe2.leagues(call());

    expect(poe1).toMatchObject({ ok: true, archived: null, value: { ageMs: 6 * MINUTE } });
    expect(h.paths()).toEqual([POE2, POE1_PATH, POE2]);
  });

  it('a failed re-read keeps the held answer with its age and the failure beside it', async () => {
    const answers: Answers = { poe2: bodyAnswer(ENDED), poe1: tapeAnswer(R1) };
    const h = rig(answers);
    await h.clients.poe2.leagues(call());
    await h.clock.advanceSettled(6 * MINUTE);
    answers.poe2 = 'network';
    const failed = await h.clients.poe2.leagues(call());

    expect(failed).toMatchObject({
      ok: true,
      value: {
        ageMs: 6 * MINUTE,
        lastError: { kind: 'transport', cause: 'network' },
        answer: { result: [{ id: 'Standard' }, { id: 'Hardcore' }] },
      },
    });
    expect(h.paths()).toEqual([POE2, POE2]);
  });

  it('the stats list read beside the short-lived leagues answer stays an hour: no extra request at 6 minutes', async () => {
    const h = rig({ poe2: bodyAnswer(ENDED), poe1: tapeAnswer(R1) });
    const stats = { name: 'stats', ...call() } as const;
    await h.clients.poe2.leagues(call());
    await h.clients.poe2.tradeData(stats);
    await h.clock.advanceSettled(6 * MINUTE);
    await h.clients.poe2.leagues(call());
    const held = await h.clients.poe2.tradeData(stats);

    expect(held).toMatchObject({ ok: true, archived: null, value: { ageMs: 6 * MINUTE } });
    expect(h.paths()).toEqual([POE2, tradeDataPath('stats'), POE2]);
  });

  it('a forced read skips the memory once at the caller priority, then the memory serves again', async () => {
    const h = rig({ poe2: tapeAnswer(R1), poe1: bodyAnswer(ALLFLAME) });
    await h.clients.poe2.leagues(call());
    await h.clients.poe1.leagues(call());
    await h.clock.advanceSettled(MINUTE);
    const forced = await h.clients.poe2.leagues({ ...call('click'), reread: true });
    const forcedPoe1 = await h.clients.poe1.leagues({ ...call('click'), reread: true });
    const after = await h.clients.poe2.leagues(call());

    expect(forced).toMatchObject({ ok: true, value: { ageMs: 0 } });
    expect(forcedPoe1).toMatchObject({ ok: true, value: { ageMs: 0 } });
    expect(after).toMatchObject({ ok: true, archived: null });
    expect(h.paths()).toEqual([POE2, POE1_PATH, POE2, POE1_PATH]);
    expect(h.bank.requests.map((r) => r.priority)).toEqual(['agent', 'agent', 'click', 'click']);
  });
});
